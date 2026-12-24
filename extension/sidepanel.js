const statusEl = document.getElementById("status");
const selectedTabEl = document.getElementById("selectedTab");
const stepsEl = document.getElementById("steps");
const projectInput = document.getElementById("project");
const saveProjectBtn = document.getElementById("saveProject");
const startBtn = document.getElementById("start");
const stopBtn = document.getElementById("stop");
const clearAllBtn = document.getElementById("clearAll");
const openBtn = document.getElementById("openFolder");
const exportBtn = document.getElementById("export");

let lastSignature = "";
let lastStructure = "";
let lastStepCount = 0;
let lastLastPending = false;
let lastLastNumber = 0;
let initialized = false;
let updatingProject = false;
let updatingConfig = false;
let configDirty = false;

const cfgColor = document.getElementById("cfgColor");
const cfgOpacity = document.getElementById("cfgOpacity");
const cfgOpacityVal = document.getElementById("cfgOpacityVal");
const cfgDiameter = document.getElementById("cfgDiameter");
const cfgDiameterVal = document.getElementById("cfgDiameterVal");
const cfgCrop = document.getElementById("cfgCrop");
const cfgCropW = document.getElementById("cfgCropW");
const cfgCropH = document.getElementById("cfgCropH");
const saveConfigBtn = document.getElementById("saveConfig");

function setStatus(text, error = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", error);
}

function scrollToBottom() {
  const doScroll = () => {
    const last = stepsEl.lastElementChild;
    if (last) last.scrollIntoView({ behavior: "smooth", block: "end" });
    const sc = document.scrollingElement || document.documentElement;
    sc.scrollTop = sc.scrollHeight;
    document.body.scrollTop = document.body.scrollHeight;
    window.scrollTo(0, sc.scrollHeight);
  };
  requestAnimationFrame(doScroll);
  setTimeout(doScroll, 120);
}

async function loadImage(step, img) {
  try {
    const res = await chrome.runtime.sendMessage({ type: "get_image", number: step.number });
    if (res && res.ok && res.data_url) img.src = res.data_url;
  } catch (_) {}
}

function makeStepCard(step) {
  const card = document.createElement("div");
  card.className = "step";

  const heading = document.createElement("h2");
  heading.textContent = `Paso ${step.number}`;
  card.append(heading);

  if (step.pending) {
    const loading = document.createElement("div");
    loading.className = "empty";
    loading.textContent = "Procesando imagen…";
    card.append(loading);
  } else {
    const img = document.createElement("img");
    img.alt = `Captura paso ${step.number}`;
    card.append(img);
    loadImage(step, img);
  }

  const edit = document.createElement("div");
  edit.className = "edit";

  const input = document.createElement("input");
  input.type = "text";
  input.value = step.caption || "";
  input.dataset.captionFor = String(step.number);

  const save = document.createElement("button");
  save.textContent = "Guardar";
  save.addEventListener("click", () => {
    chrome.runtime.sendMessage({ type: "update_caption", number: step.number, caption: input.value });
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") save.click();
  });

  const del = document.createElement("button");
  del.textContent = "Eliminar";
  del.className = "danger";
  del.addEventListener("click", () => {
    chrome.runtime.sendMessage({ type: "delete_step", number: step.number });
  });

  edit.append(input, save, del);
  card.append(edit);
  return card;
}

function render(res) {
  if (!res || !res.ok) {
    setStatus(res?.error || "No se pudo conectar con la app nativa", true);
    startBtn.disabled = true;
    stopBtn.disabled = true;
    clearAllBtn.disabled = true;
    return;
  }

  const steps = res.steps || [];
  const listening = Boolean(res.listening);
  const selected = res.selectedTab;
  const project = res.project || "";
  const activeTitle = res.state?.tabTitle || selected?.title || "";

  if (res.lastError) {
    setStatus(res.lastError, true);
  } else if (listening) {
    setStatus(`Capturando: ${activeTitle} · proyecto: ${project}`);
  } else {
    setStatus(`Detenido · proyecto: ${project}`);
  }

  selectedTabEl.textContent = selected
    ? `Pestaña seleccionada: ${selected.title}`
    : "Selecciona una pestaña desde el icono de Manual Maker";

  if (!updatingProject && projectInput.value !== project) {
    updatingProject = true;
    projectInput.value = project;
    updatingProject = false;
  }

  const cfg = res.config;
  const focused = [cfgColor, cfgOpacity, cfgDiameter, cfgCrop, cfgCropW, cfgCropH].includes(document.activeElement);
  if (cfg && !updatingConfig && !configDirty && !focused) {
    updatingConfig = true;
    if (cfg.color) cfgColor.value = cfg.color;
    if (cfg.opacity !== undefined) cfgOpacity.value = String(cfg.opacity);
    if (cfg.diameter !== undefined) cfgDiameter.value = String(cfg.diameter);
    if (cfg.crop !== undefined) cfgCrop.checked = Boolean(cfg.crop);
    if (cfg.cropWidth !== undefined) cfgCropW.value = String(cfg.cropWidth);
    if (cfg.cropHeight !== undefined) cfgCropH.value = String(cfg.cropHeight);
    updatingConfig = false;
    cfgOpacityVal.textContent = cfgOpacity.value + "%";
    cfgDiameterVal.textContent = cfgDiameter.value + " px";
  }

  startBtn.disabled = listening || !selected;
  stopBtn.disabled = !listening;

  const signature = steps.map(s => `${s.number}:${s.file}:${s.caption}`).join("|");
  const structure = steps.map(s => `${s.number}:${s.file}:${s.size || 0}:${s.mtime || 0}:${s.pending ? 1 : 0}`).join("|");
  clearAllBtn.disabled = !steps.length;
  if (structure !== lastStructure || stepsEl.childElementCount !== steps.length) {
    stepsEl.replaceChildren();
    if (!steps.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = listening
        ? "Esperando clics en la pestaña seleccionada…"
        : "Pulsa Iniciar captura y haz clic en la pestaña.";
      stepsEl.append(empty);
    } else {
      for (let i = 0; i < steps.length; i++) stepsEl.append(makeStepCard(steps[i]));
      const lastPending = steps.length > 0 && Boolean(steps[steps.length - 1].pending);
      const lastNumber = steps.length > 0 ? Number(steps[steps.length - 1].number || 0) : 0;
      const becameReady = lastLastPending && !lastPending && steps.length === lastStepCount;
      const added = steps.length > lastStepCount || lastNumber > lastLastNumber;
      if (initialized && (added || becameReady)) scrollToBottom();
      lastLastPending = lastPending;
      lastLastNumber = lastNumber;
    }
  } else if (signature !== lastSignature) {
    for (const step of steps) {
      const input = stepsEl.querySelector(`input[data-caption-for="${step.number}"]`);
      if (input && document.activeElement !== input && input.value !== step.caption) {
        input.value = step.caption || "";
      }
    }
  }
  lastSignature = signature;
  lastStructure = structure;
  lastStepCount = steps.length;
  lastLastPending = steps.length > 0 && Boolean(steps[steps.length - 1].pending);
  lastLastNumber = steps.length > 0 ? Number(steps[steps.length - 1].number || 0) : 0;
  initialized = true;
}

async function refresh() {
  try {
    const res = await chrome.runtime.sendMessage({ type: "get_state" });
    render(res);
  } catch (err) {
    setStatus("Error: " + err.message, true);
  }
}

startBtn.addEventListener("click", async () => {
  startBtn.disabled = true;
  const res = await chrome.runtime.sendMessage({
    type: "start_listener",
    project: projectInput.value.trim()
  });
  if (!res || !res.ok) setStatus(res?.error || "No se pudo iniciar la captura", true);
  await refresh();
});

stopBtn.addEventListener("click", async () => {
  stopBtn.disabled = true;
  const res = await chrome.runtime.sendMessage({ type: "stop_listener" });
  if (!res || !res.ok) setStatus(res?.error || "No se pudo detener", true);
  await refresh();
});

function saveProject() {
  chrome.runtime.sendMessage({ type: "set_project", project: projectInput.value.trim() || "mi-manual" });
}
saveProjectBtn.addEventListener("click", saveProject);
projectInput.addEventListener("keydown", (e) => { if (e.key === "Enter") saveProject(); });

cfgColor.addEventListener("input", () => { configDirty = true; });
cfgOpacity.addEventListener("input", () => { configDirty = true; cfgOpacityVal.textContent = cfgOpacity.value + "%"; });
cfgDiameter.addEventListener("input", () => { configDirty = true; cfgDiameterVal.textContent = cfgDiameter.value + " px"; });
cfgCrop.addEventListener("change", () => { configDirty = true; });
cfgCropW.addEventListener("input", () => { configDirty = true; });
cfgCropH.addEventListener("input", () => { configDirty = true; });

saveConfigBtn.addEventListener("click", async () => {
  const cfg = {
    color: cfgColor.value,
    opacity: Number(cfgOpacity.value),
    diameter: Number(cfgDiameter.value),
    crop: cfgCrop.checked,
    cropWidth: Number(cfgCropW.value),
    cropHeight: Number(cfgCropH.value)
  };
  const res = await chrome.runtime.sendMessage({ type: "set_config", config: cfg });
  if (res && res.ok) {
    configDirty = false;
    setStatus(`Configuración guardada${cfg.crop ? " (recorte activo)" : ""}`);
  } else setStatus(res?.error || "No se pudo guardar la configuración", true);
  await refresh();
});

clearAllBtn.addEventListener("click", async () => {
  if (!confirm("¿Eliminar todas las capturas de este proyecto?")) return;
  clearAllBtn.disabled = true;
  const res = await chrome.runtime.sendMessage({ type: "clear_steps" });
  if (!res || !res.ok) setStatus(res?.error || "No se pudieron eliminar las capturas", true);
  lastStructure = "";
  lastSignature = "";
  await refresh();
});

openBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "open_folder" });
});

exportBtn.addEventListener("click", async () => {
  const res = await chrome.runtime.sendMessage({ type: "export_markdown" });
  if (res && res.ok) setStatus("Exportado: " + res.file);
  else setStatus(res?.error || "No se pudo exportar", true);
});

refresh();
setInterval(refresh, 1000);
