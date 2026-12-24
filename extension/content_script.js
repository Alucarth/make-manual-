(() => {
  const VERSION = 7;
  if (window.__manualMakerVersion === VERSION && window.__manualMakerActive) return;
  if (typeof window.__manualMakerStop === "function") window.__manualMakerStop();

  window.__manualMakerVersion = VERSION;
  window.__manualMakerActive = true;

  function describe(el) {
    if (!el || el.nodeType !== 1) return "";
    const tag = el.tagName.toLowerCase();
    const id = el.id ? "#" + el.id : "";
    const cls = typeof el.className === "string" && el.className.trim()
      ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".")
      : "";
    const text = (el.innerText || el.getAttribute("aria-label") || "").trim().slice(0, 40);
    return tag + id + cls + (text ? ` "${text}"` : "");
  }

  function absolutePoint(x, y) {
    let ax = x;
    let ay = y;
    let frame = window;
    while (frame && frame !== frame.parent) {
      try {
        const el = frame.frameElement;
        if (!el) break;
        const r = el.getBoundingClientRect();
        ax += r.left;
        ay += r.top;
        frame = frame.parent;
      } catch (_) {
        break;
      }
    }
    return { x: Math.round(ax), y: Math.round(ay) };
  }

  function onDown(e) {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const point = absolutePoint(e.clientX, e.clientY);
    try {
      const result = chrome.runtime.sendMessage({
        type: "click_captured",
        x: point.x,
        y: point.y,
        dpr: window.devicePixelRatio || 1,
        vw: window.innerWidth,
        vh: window.innerHeight,
        isTop: window.top === window,
        target: describe(e.target)
      });
      if (result && typeof result.catch === "function") {
        result.catch(() => { if (!chrome.runtime?.id) window.__manualMakerStop?.(); });
      }
    } catch (_) {
      if (!chrome.runtime?.id) window.__manualMakerStop?.();
    }
  }

  function onMessage(msg) {
    if (msg && msg.type === "stop_listener") window.__manualMakerStop?.();
  }

  document.addEventListener("click", onDown, true);
  chrome.runtime.onMessage.addListener(onMessage);

  window.__manualMakerStop = () => {
    document.removeEventListener("click", onDown, true);
    chrome.runtime.onMessage.removeListener(onMessage);
    window.__manualMakerActive = false;
    delete window.__manualMakerStop;
  };
})();
