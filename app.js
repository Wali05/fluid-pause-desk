"use strict";

const $ = id => document.getElementById(id);
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const gpus = {
  T4:   { capacity: 16, rate: 1,    cuda: 7.6 },
  L4:   { capacity: 24, rate: 1.35, cuda: 11.4 },
  L40S: { capacity: 48, rate: 3.15, cuda: 22.8 }
};
const hourly = gpu => `$${gpus[gpu].rate.toFixed(2)}/hr`;
const defaults = { mcp: "terminate", cli: "pause" };
const forkLimit = 8;
const unifiedGB = 2.1;
const phaseNames = ["Free window", "Warm hold", "Cold storage"];
const phase = minutes => minutes < 2 ? 0 : minutes < 10 ? 1 : 2;
let launcher, policy, gpu, sandbox, forks, copyTimer;

function log(message, type = "running") {
  const item = document.createElement("li");
  const now = new Date();
  const time = document.createElement("time");
  time.dateTime = now.toISOString();
  time.textContent = now.toTimeString().slice(0, 8);
  item.className = type;
  item.append(time, message);
  $("events").prepend(item);
  $("events").scrollTop = 0;
}

function startSample() {
  // The selected GPU is fixed for this sandbox. Existing copies have their own GPU.
  const initial = { id: "a1f3c9", unified: true, connected: true };
  sandbox = {
    state: "running",
    minutes: 0,
    processes: { unified: true, connected: true },
    snapshots: [initial],
    active: initial.id
  };
  log(`Started a fresh sandbox on NVIDIA ${gpu} at ${hourly(gpu)}.`);
  log("Saved initial checkpoint a1f3c9.", "saved");
  $("snapshots").scrollTop = 0;
}

function reset() {
  launcher = "mcp";
  policy = defaults[launcher];
  gpu = "L4";
  forks = [];
  $("events").replaceChildren();
  startSample();
  log("MCP default deletes state at timeout.", "paused");
  render();
}

function setPolicy(next) {
  policy = next;
  if (sandbox.state === "terminated") startSample();
  const source = launcher.toUpperCase();
  const label = policy === defaults[launcher] ? "default" : "override";
  log(`${source} ${label} · ${policy} after lifetime timeout.`, policy === "pause" ? "saved" : "paused");
  render();
}

function pause(idle) {
  if (sandbox.state !== "running") return;
  if (idle && policy === "terminate") {
    sandbox.state = "terminated";
    sandbox.processes = null;
    sandbox.snapshots = [];
    sandbox.active = null;
    log("lifetime timeout · Sandbox terminated. State and snapshots deleted.", "terminated");
  } else {
    sandbox.state = "paused";
    sandbox.minutes = 0;
    sandbox.endedOnPause = sandbox.processes.unified;
    sandbox.processes.unified = false;
    sandbox.processes.connected = false;
    log(`${idle ? "lifetime timeout" : "Manual pause"} · Saved files, processes and standard CUDA memory.`, "saved");
    if (sandbox.endedOnPause) log("Fluid ended um_preview.py on pause (CUDA unified memory).", "terminated");
  }
  render();
}

function resume() {
  if (sandbox.state !== "paused") return;
  sandbox.state = "running";
  const machine = phase(sandbox.minutes) === 2 ? "a compatible machine" : "the held machine";
  log(`Resumed on ${machine} after ${sandbox.minutes} min paused.`);
  log("wandb-sync resumed. Its outbound TLS socket needs to reconnect.", "paused");
  render();
}

function takeSnapshot() {
  if (sandbox.state !== "running") return;
  const index = sandbox.snapshots.length;
  const id = index === 1 ? "7be204" : (0x3bc571 + index * 0x19a87).toString(16).slice(-6);
  sandbox.snapshots.push({ id, ...sandbox.processes });
  sandbox.active = id;
  log(`Saved VM and GPU state as ${id}. Programs continued after a brief freeze.`, "saved");
  render();
  $("snapshots").scrollTop = $("snapshots").scrollHeight;
}

function rollback(id) {
  const saved = sandbox.snapshots.find(point => point.id === id);
  if (!saved || sandbox.state !== "running") return;
  sandbox.active = id;
  saved.unified = saved.connected = false;
  sandbox.processes = { unified: false, connected: false };
  log(`Rolled back in place to ${id}. Training state restored. um_preview.py did not come back, and wandb-sync must reconnect.`, "saved");
  render();
}

function fork() {
  if (sandbox.state !== "running" || forks.length >= forkLimit) return;
  const id = "f" + (0x13ce + forks.length * 0x1ba3).toString(16);
  forks.push({ id, gpu, state: "Running", processes: { ...sandbox.processes } });
  log(`Forked ${id} at ${hourly(gpu)}. Original continued after a brief freeze.`, "saved");
  render();
  $("copies").scrollTop = $("copies").scrollHeight;
}

function renderConfig() {
  $("gpu").value = gpu;
  $("gpu-name").textContent = `NVIDIA ${gpu}`;
  $("gpu-summary").textContent = `${hourly(gpu)} · ${gpus[gpu].capacity} GB VRAM`;
  for (const id of ["mcp", "cli", "terminate", "pause"]) {
    $(id).setAttribute("aria-pressed", id === launcher || id === policy);
  }
  const safe = policy === "pause";
  const color = safe ? "" : "danger";
  $("command").innerHTML = launcher === "mcp"
    ? `<b>sandbox_create</b>(gpu=<em>"${gpu}"</em>, on_timeout=<em class="${color}">"${policy}"</em>)`
    : `<b>fluid sandbox create</b> --gpu <em>${gpu}</em> --on-timeout <em class="${color}">${policy}</em>`;
  $("policy-note").classList.toggle("safe", safe);
  $("policy-note").innerHTML = safe
    ? icon("check") + "Pauses after lifetime timeout"
    : icon("warn") + "Deletes state at timeout";
  $("hash").textContent = sandbox.active || "—";
  $("status").className = "pill " + sandbox.state;
  $("status").textContent = sandbox.state === "running" ? "Running" : "Terminated";
}

function renderMachine() {
  const { capacity, cuda } = gpus[gpu];
  const { state, processes } = sandbox;
  const paused = state === "paused";
  const stopped = state === "terminated";
  const used = stopped ? 0 : cuda + (processes.unified ? unifiedGB : 0);
  $("model").textContent = `NVIDIA ${gpu}`;
  $("rate").textContent = stopped ? "Terminated" : hourly(gpu);
  $("usage-label").textContent = paused ? "Saved VRAM" : "VRAM usage";
  $("vram").textContent = stopped ? "—" : `${used.toFixed(1)} / ${capacity} GB`;
  const board = document.querySelector(".board");
  board.style.setProperty("--standard", (stopped ? 0 : cuda / capacity * 100) + "%");
  board.style.setProperty("--used", used / capacity * 100 + "%");
  document.querySelector(".art").style.filter = stopped ? "grayscale(1)" : "";
  const rows = [
    ["code", "train_lora.py", "Standard CUDA VRAM", cuda + " GB", paused ? "Saved" : "Running", state],
    ["memory", "um_preview.py", "CUDA unified memory", processes?.unified ? "2.1 GB" : "—",
      processes?.unified ? "Running" : "Ended", processes?.unified ? state : "terminated"],
    ["net", "wandb-sync", processes?.connected || stopped ? "Open outbound TLS connection" : "Outbound TLS socket reset", "",
      paused ? "Saved" : "Running", state]
  ];
  $("processes").innerHTML = rows.map(([glyph, name, desc, memory, status, type]) => `
    <li>
      <span class="tile">${icon(glyph)}</span>
      <div><code>${name}</code><p>${stopped ? "State deleted" : desc}</p></div>
      <span class="memory">${stopped ? "" : memory}</span>
      <span class="state ${stopped ? "terminated" : type}">${stopped ? "Ended" : status}</span>
    </li>`).join("");
  for (const id of ["idle", "pause-now", "snapshot", "fork"]) $(id).disabled = state !== "running";
  $("fork").disabled ||= forks.length === forkLimit;
  $("resume").disabled = !paused;
  $("resume").classList.toggle("primary", paused);
  $("idle").classList.toggle("primary", !paused);
  $("timeline").hidden = !paused;
  if (paused) renderTimeline();
  const report = $("report");
  report.classList.toggle("error", stopped);
  report.hidden = false;
  if (stopped) {
    report.innerHTML = `<div><strong>Terminated after lifetime timeout</strong>
      <p>State and snapshots were deleted. Set <code>on_timeout</code> to <code>pause</code> and replay the timeout on a fresh sandbox.</p></div>
      <button id="retry" class="primary">Set to pause &amp; retry</button>`;
  } else if (paused) {
    const ended = sandbox.endedOnPause ? "Fluid ended <code>um_preview.py</code> because it uses CUDA unified memory." : "The preview process was already stopped.";
    report.innerHTML = `<div><strong>Pause report</strong><p>${ended} Training state is saved. <code>wandb-sync</code> will need to reconnect on resume.</p></div>`;
  } else if (!processes.connected) {
    report.innerHTML = `<div><strong>Training resumed with GPU state intact</strong><p><code>wandb-sync</code> is running, but its external socket reset.</p></div>
      <button id="reconnect">Reconnect TLS</button>`;
  } else {
    report.hidden = true;
    report.replaceChildren();
  }
}

function renderTimeline() {
  const minutes = sandbox.minutes;
  const stage = phase(minutes);
  const rate = ["$0.00/hr", hourly(gpu), "$0.00/mo"][stage];
  const details = [
    "No machine charge. Resume on the held machine.",
    "The GPU rate applies while Fluid holds the machine. Resume on that machine.",
    "Machine released. Resume on a compatible machine. Assumes 20 GB stored, within the first 50 GB free. Storage above that costs $0.10/GB/mo."
  ];
  $("minutes").value = minutes;
  $("minutes").setAttribute("aria-valuetext", `${minutes} min · ${phaseNames[stage]}`);
  $("elapsed").textContent = `${minutes} min paused`;
  $("status").textContent = `Paused — ${phaseNames[stage]}`;
  $("rate").textContent = rate;
  $("billing").innerHTML = `<strong>${phaseNames[stage]} · ${rate}</strong> — ${details[stage]}`;
  document.querySelectorAll("[data-minute]").forEach((button, i) => {
    button.setAttribute("aria-pressed", i === stage);
  });
}

function renderHistory() {
  const { active, snapshots, processes, state } = sandbox;
  $("snapshots").innerHTML = snapshots.map((point, i) => {
    const selected = point.id === active;
    const changed = point.unified !== processes.unified || point.connected !== processes.connected;
    const action = !selected || (changed && state === "running")
      ? `<button data-snapshot="${point.id}" ${state === "paused" ? "disabled" : ""}>${icon("reset")}Roll back</button>`
      : '<span class="tag">Active</span>';
    return `<li class="${selected ? "active" : ""}">
      <span class="node"></span><code>${point.id}</code>
      <small>${i === 0 ? "Initial checkpoint" : "Snapshot " + i}</small>${action}</li>`;
  }).join("");
  $("fork-count").textContent = `${forks.length} / ${forkLimit}`;
  document.querySelector(".slots").innerHTML = Array.from({ length: forkLimit },
    (_, i) => `<span class="${i < forks.length ? "filled" : ""}"></span>`).join("");
  $("empty-forks").hidden = forks.length > 0;
  $("copies").innerHTML = forks.map(copy => `<li>
    ${icon("fork")}<code>${copy.id}</code><span>${copy.gpu}</span>
    <span class="state">${copy.state}</span><code>${hourly(copy.gpu)}</code></li>`).join("");
}

function render() {
  renderConfig();
  renderMachine();
  renderHistory();
}

$("reset").onclick = reset;
$("gpu").onchange = event => {
  gpu = event.target.value;
  startSample();
  render();
};
for (const mode of Object.keys(defaults)) {
  $(mode).onclick = () => {
    if (launcher === mode) return;
    launcher = mode;
    setPolicy(defaults[mode]);
  };
}
for (const setting of ["terminate", "pause"]) {
  $(setting).onclick = () => {
    if (policy !== setting) setPolicy(setting);
  };
}
$("idle").onclick = () => pause(true);
$("pause-now").onclick = () => pause(false);
$("resume").onclick = resume;
$("snapshot").onclick = takeSnapshot;
$("snapshots").onclick = event => {
  const button = event.target.closest("[data-snapshot]");
  if (button) rollback(button.dataset.snapshot);
};
$("fork").onclick = fork;
$("clear").onclick = () => $("events").replaceChildren();
$("report").onclick = event => {
  if (event.target.id === "retry") {
    setPolicy("pause");
    pause(true);
    $("minutes").focus({ preventScroll: true });
  } else if (event.target.id === "reconnect") {
    sandbox.processes.connected = true;
    log("wandb-sync opened a new outbound TLS connection.");
    render();
  }
};
$("minutes").oninput = event => {
  sandbox.minutes = Number(event.target.value);
  renderTimeline();
};
document.querySelectorAll("[data-minute]").forEach(button => {
  button.onclick = () => {
    sandbox.minutes = Number(button.dataset.minute);
    renderTimeline();
  };
});
$("copy").onclick = async () => {
  const command = $("command");
  try {
    await navigator.clipboard.writeText(command.textContent);
    $("feedback").textContent = "Command copied";
    $("copy").innerHTML = icon("check");
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { $("copy").innerHTML = icon("copy"); }, 1500);
  } catch {
    const selection = window.getSelection();
    selection.selectAllChildren(command);
    $("feedback").textContent = "Command selected. Use your device’s copy command.";
  }
};
reset();
