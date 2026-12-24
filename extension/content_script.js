(() => {
  const VERSION = 3;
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

  function onClick(e) {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    try {
      const result = chrome.runtime.sendMessage({
        type: "click_captured",
        x: Math.round(e.clientX),
        y: Math.round(e.clientY),
        dpr: window.devicePixelRatio || 1,
        vw: window.innerWidth,
        vh: window.innerHeight,
        target: describe(e.target)
      });
      if (result && typeof result.catch === "function") result.catch(() => window.__manualMakerStop?.());
    } catch (_) {
      window.__manualMakerStop?.();
    }
  }

  document.addEventListener("click", onClick, true);

  window.__manualMakerStop = () => {
    document.removeEventListener("click", onClick, true);
    window.__manualMakerActive = false;
    delete window.__manualMakerStop;
  };
})();
