const statusEl = document.getElementById("status");
const selectedTabEl = document.getElementById("selectedTab");
const stepsEl = document.getElementById("steps");
const projectInput = document.getElementById("project");
const saveProjectBtn = document.getElementById("saveProject");
const startBtn = document.getElementById("start");
const stopBtn = document.getElementById("stop");
const openBtn = document.getElementById("openFolder");
const exportBtn = document.getElementById("export");

const imageCache = new Map();
const pendingImages = new Set();
let lastSignature = "";
let lastStructure = "";
let updatingProject = false;

function setStatus(text, error = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", error);
}

async function loadImage(step, img) {
  if (imageCache.has(step.file)) {
    img.src = imageCache.get(step.file);
    return;
  }
  if (pendingImages.has(step.file)) return;
  pendingImages.add(step.file);
  try {
    const res = await chrome.runtime.sendMessage({ type: "get_image", number: step.number });
    if (res && res.ok && res.data_url) {
      imageCache.set(step.file, res.data_url);
      img.src = res.data_url;
    }
  } catch (_) {}
  finally {
    pendingImages.delete(step.file);
  }
}

function makeStepCard(step) {
  const card = document.createElement("div");
  card.className = "step";

  const heading = document.createElement("h2");
  heading.textContent = `Paso ${step.number}`;
  card.append(heading);

  const img = document.createElement("img");
  img.alt = `Captura paso ${step.number}`;
  card.append(img);
  loadImage(step, img);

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

  startBtn.disabled = listening || !selected;
  stopBtn.disabled = !listening;

  const signature = steps.map(s => `${s.number}:${s.file}:${s.caption}`).join("|");
  const structure = steps.map(s => `${s.number}:${s.file}`).join("|");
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
      for (const step of steps) stepsEl.append(makeStepCard(step));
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
