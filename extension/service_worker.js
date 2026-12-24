const HOST = "com.mimanual.bridge";
let listening = false;
let tabId = null;
let selectedTabId = null;
let project = "";
let lastError = "";
let seq = 0;
let config = null;
let lastViewport = null;

function nativeRequest(message) {
  return new Promise((resolve, reject) => {
    const port = chrome.runtime.connectNative(HOST);
    let done = false;
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      port.disconnect();
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, new Error("Timeout al conectar con la app nativa")), 15000);
    port.onMessage.addListener((res) => {
      if (res.type === "error") finish(reject, new Error(res.message));
      else finish(resolve, res);
    });
    port.onDisconnect.addListener(() => {
      finish(reject, new Error(chrome.runtime.lastError?.message || "Bridge nativo desconectado"));
    });
    port.postMessage({ ...message, req_id: ++seq });
  });
}

async function notify(message) {
  try { await nativeRequest({ type: "notify", message }); } catch (_) {}
}

async function syncFromDaemon(sender) {
  try {
    const res = await nativeRequest({ type: "get_state" });
    listening = Boolean(res.state?.listening);
    project = res.state?.project || project;
    if (res.config) config = res.config;
    const daemonTab = res.state?.tabId ?? null;
    if (listening && daemonTab !== null && sender?.tab?.id && daemonTab !== sender.tab.id) {
      let alive = false;
      try { await chrome.tabs.get(daemonTab); alive = true; } catch (_) {}
      if (!alive) {
        await nativeRequest({
          type: "start",
          tabId: sender.tab.id,
          tabTitle: sender.tab.title || "",
          url: sender.tab.url || "",
          project
        });
        tabId = sender.tab.id;
        await inject(sender.tab);
        await debug(`rebinding daemon from ${daemonTab} to ${tabId}`);
      } else {
        tabId = daemonTab;
      }
    } else {
      tabId = daemonTab;
    }
  } catch (err) {
    lastError = err.message;
  }
}

async function pushConfig(tabId) {
  if (!config || tabId === undefined || tabId === null) return;
  try { await chrome.tabs.sendMessage(tabId, { type: "config", config }); } catch (_) {}
}

async function inject(tab) {
  await chrome.scripting.executeScript({
    target: { tabId: tab.id, allFrames: true },
    files: ["content_script.js"]
  });
  await pushConfig(tab.id);
}

function debug(text) {
  try { nativeRequest({ type: "debug", text }).catch(() => {}); } catch (_) {}
}

const captureJobs = [];
let captureBusy = false;

function queueCapture(msg, sender) {
  captureJobs.push({ msg, sender });
  if (captureBusy) return;
  captureBusy = true;
  (async () => {
    while (captureJobs.length) {
      const job = captureJobs.shift();
      try {
        await performCapture(job.msg, job.sender);
      } catch (err) {
        lastError = err.message;
        notify(lastError);
      }
    }
    captureBusy = false;
  })();
}

async function performCapture(msg, sender) {
  if (tabId === null || sender.tab?.id !== tabId) {
    debug(`ignored click sender=${sender.tab?.id} tabId=${tabId}`);
    return;
  }
  const windowId = sender.tab.windowId;
  if (windowId === undefined) {
    debug("ignored click: sin windowId");
    return;
  }

  const [active] = await chrome.tabs.query({ windowId, active: true });
  debug(`click x=${msg.x} y=${msg.y} sender=${sender.tab.id} target=${tabId} active=${active?.id}`);
  if (!active || active.id !== tabId) {
    lastError = "La pestaña seleccionada no está activa; vuelve a ella para capturar.";
    debug(`ignored click: pestaña inactiva ${active?.id}`);
    await notify(lastError);
    return;
  }

  let dataUrl;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
  } catch (err) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    try {
      dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
    } catch (err2) {
      lastError = "captureVisibleTab: " + err2.message;
      await notify(lastError);
      throw err2;
    }
  }
  debug("captureVisibleTab ok " + dataUrl.length + " chars");
  const png_base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  // No bloquear el siguiente screenshot: Python procesa/anota en segundo plano.
  nativeRequest({
    type: "capture",
    tabId,
    x: msg.x,
    y: msg.y,
    dpr: msg.dpr,
    vw: msg.vw,
    vh: msg.vh,
    target: msg.target,
    png_base64,
    title: active.title || "",
    url: active.url || ""
  }).catch((err) => {
    lastError = err.message;
    notify(lastError);
  });
  lastError = "";
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === "get_state") {
        const res = await nativeRequest({ type: "get_state" });
        listening = Boolean(res.state?.listening);
        tabId = res.state?.tabId ?? null;
        project = res.state?.project || project;
        let selectedTab = null;
        if (selectedTabId !== null) {
          try {
            const t = await chrome.tabs.get(selectedTabId);
            selectedTab = { id: t.id, title: t.title || "", url: t.url || "", windowId: t.windowId };
          } catch (_) {
            selectedTabId = null;
          }
        }
        sendResponse({
          ok: true,
          listening,
          tabId,
          selectedTabId,
          selectedTab,
          project,
          lastError,
          config: res.config,
          state: res.state,
          steps: res.steps
        });
        return;
      }

      if (msg.type === "select_tab") {
        const tab = await chrome.tabs.get(msg.tabId);
        if (!/^https?:\/\//i.test(tab.url || "") && !/^file:\/\//i.test(tab.url || "")) {
          throw new Error("Esa pestaña no es capturable (usa http, https o file)");
        }
        selectedTabId = tab.id;
        if (msg.project !== undefined) project = String(msg.project).trim();
        try { await nativeRequest({ type: "set_project", project }); } catch (_) {}
        lastError = "";
        sendResponse({ ok: true, selectedTabId });
        return;
      }

      if (msg.type === "set_project") {
        project = (msg.project || project || "mi-manual").trim();
        await nativeRequest({ type: "set_project", project });
        sendResponse({ ok: true, project });
        return;
      }

      if (msg.type === "set_config") {
        const res = await nativeRequest({ type: "set_config", config: msg.config });
        config = res.config;
        if (tabId !== null) await pushConfig(tabId);
        else {
          const tabs = await chrome.tabs.query({});
          for (const t of tabs) await pushConfig(t.id);
        }
        sendResponse({ ok: true, config });
        return;
      }

      if (["get_image", "update_caption", "delete_step", "clear_steps", "export_markdown", "open_folder"].includes(msg.type)) {
        const res = await nativeRequest(msg);
        sendResponse({ ok: true, ...res });
        return;
      }

      if (msg.type === "start_listener") {
        const targetId = msg.tabId ?? selectedTabId;
        if (targetId === null) throw new Error("Selecciona una pestaña primero");
        const tab = await chrome.tabs.get(targetId);
        if (!/^https?:\/\//i.test(tab.url || "") && !/^file:\/\//i.test(tab.url || "")) {
          throw new Error("Esa pestaña no es capturable (usa http, https o file)");
        }
        lastError = "";
        project = (msg.project || project || "mi-manual").trim();
        selectedTabId = tab.id;
        await chrome.windows.update(tab.windowId, { focused: true });
        await chrome.tabs.update(tab.id, { active: true });
        await nativeRequest({
          type: "start",
          tabId: tab.id,
          tabTitle: tab.title || "",
          url: tab.url || "",
          project
        });
        await inject(tab);
        listening = true;
        tabId = tab.id;
        sendResponse({ ok: true, tabId, project });
        return;
      }

      if (msg.type === "stop_listener") {
        if (tabId !== null) {
          try { await chrome.tabs.sendMessage(tabId, { type: "stop_listener" }); } catch (_) {}
        }
        await nativeRequest({ type: "stop" });
        listening = false;
        tabId = null;
        lastError = "";
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "click_captured") {
        const wasListening = listening;
        await debug(`click_captured from=${sender.tab?.id} x=${msg.x} y=${msg.y} wasListening=${wasListening} tabId=${tabId}`);
        if (msg.isTop && msg.vw > 0 && msg.vh > 0) {
          lastViewport = { vw: msg.vw, vh: msg.vh, dpr: msg.dpr };
        }
        if (!lastViewport && msg.vw > 0 && msg.vh > 0) {
          lastViewport = { vw: msg.vw, vh: msg.vh, dpr: msg.dpr };
        }
        const payload = { ...msg, ...(lastViewport || {}) };
        await syncFromDaemon(sender);
        if (!listening) {
          await debug("ignored click: daemon no está escuchando");
          try { await chrome.tabs.sendMessage(sender.tab.id, { type: "stop_listener" }); } catch (_) {}
          return;
        }
        if (tabId !== null && sender.tab?.id !== tabId) {
          await debug(`ignored click: sender=${sender.tab?.id} != tabId=${tabId}`);
          return;
        }
        if (!wasListening) {
          try { await inject(sender.tab); } catch (_) {}
        }
        queueCapture(payload, sender);
        return;
      }

      sendResponse({ ok: false, error: "Mensaje desconocido" });
    } catch (err) {
      lastError = err.message;
      sendResponse({ ok: false, error: err.message });
    }
  })();
  return true;
});

chrome.tabs.onUpdated.addListener(async (updatedId, changeInfo, tab) => {
  if (!listening || updatedId !== tabId || changeInfo.status !== "complete") return;
  try { await inject(tab); } catch (_) {}
});

chrome.tabs.onRemoved.addListener(async (removedId) => {
  if (removedId === selectedTabId) selectedTabId = null;
  if (!listening || removedId !== tabId) return;
  listening = false;
  tabId = null;
  lastError = "La pestaña seleccionada se cerró.";
  await notify(lastError);
  try { await nativeRequest({ type: "stop" }); } catch (_) {}
});
