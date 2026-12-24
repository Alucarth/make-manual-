let tabs = [];
let selectedId = null;
let state = { selectedTabId: null, project: "", listening: false };

const projectInput = document.getElementById("project");
const tabList = document.getElementById("tabList");
const statusEl = document.getElementById("status");
const detectBtn = document.getElementById("detect");

function isCapturable(tab) {
  const url = tab?.url || "";
  return /^https?:\/\//i.test(url) || /^file:\/\//i.test(url);
}

function setStatus(text, error = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", error);
}

function render() {
  tabList.replaceChildren();
  for (const tab of tabs) {
    const ok = isCapturable(tab);
    const row = document.createElement("div");
    row.className = "tab" + (tab.id === selectedId ? " selected" : "") + (ok ? "" : " disabled");
    if (tab.id === selectedId) row.setAttribute("role", "radio");
    row.setAttribute("aria-checked", String(tab.id === selectedId));

    if (tab.favIconUrl && /^https?:/.test(tab.favIconUrl)) {
      const icon = document.createElement("img");
      icon.src = tab.favIconUrl;
      row.append(icon);
    }

    const title = document.createElement("span");
    title.className = "title";
    title.textContent = tab.title || "(sin título)";
    row.append(title);

    const host = document.createElement("span");
    host.className = "host";
    let label = "";
    try { label = new URL(tab.url).hostname; } catch (_) {}
    if (!ok) label = "no capturable";
    host.textContent = label;
    row.append(host);

    if (ok) {
      row.addEventListener("click", () => chooseTab(tab));
    }
    tabList.append(row);
  }
}

async function chooseTab(tab) {
  selectedId = tab.id;
  render();
  setStatus("Abriendo panel de capturas…");
  const project = projectInput.value.trim() || "mi-manual";
  const response = await chrome.runtime.sendMessage({
    type: "select_tab",
    tabId: tab.id,
    project
  });
  if (response && response.ok) {
    try {
      await chrome.sidePanel.open({ tabId: tab.id });
      window.close();
    } catch (err) {
      setStatus("Recarga la extensión en chrome://extensions (↻): " + err.message, true);
    }
  } else {
    setStatus(response?.error || "No se pudo seleccionar la pestaña", true);
  }
}

async function detect() {
  try {
    tabs = await chrome.tabs.query({});
    const saved = state.selectedTabId ?? selectedId;
    if (tabs.some(t => t.id === saved && isCapturable(t))) {
      selectedId = saved;
    } else {
      const active = tabs.find(t => t.active && isCapturable(t));
      selectedId = active ? active.id : (tabs.find(t => isCapturable(t)) || {}).id ?? null;
    }
    render();
    if (!tabs.some(t => isCapturable(t))) {
      setStatus("No hay pestañas web capturables abiertas.", true);
    } else {
      setStatus("Haz clic en la pestaña que quieres capturar.");
    }
  } catch (err) {
    setStatus("Error al listar pestañas: " + err.message, true);
  }
}

projectInput.addEventListener("change", () => {
  chrome.runtime.sendMessage({ type: "set_project", project: projectInput.value.trim() || "mi-manual" });
});

detectBtn.addEventListener("click", detect);

(async function init() {
  const response = await chrome.runtime.sendMessage({ type: "get_state" });
  if (response) {
    state = response;
    projectInput.value = response.project || "mi-manual";
  }
  await detect();
})();
