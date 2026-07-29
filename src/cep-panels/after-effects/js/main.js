// Dits MCP Bridge - CEP Panel Main Script (After Effects)
// Runs in the CEP panel context (CEF/Chromium + Node.js via --enable-nodejs).
// Polls the bridge directory for commands, executes them in After Effects via
// ExtendScript (csInterface.evalScript, ASYNC callback form), writes results back.
//
// IMPORTANT context note: file I/O here uses Node.js `fs` (NOT the ExtendScript
// File/Folder objects, which do not exist in this browser/Node context). The
// ExtendScript objects (app, CompItem, File, Folder) only exist on the other
// side of evalScript, inside jsx/main.jsx.

// --- Node.js access (works whether require is global or under cep_node) ---
var nodeRequire = (typeof require !== "undefined")
  ? require
  : (typeof window !== "undefined" && window.cep_node ? window.cep_node.require : null);

if (!nodeRequire) {
  // --enable-nodejs missing or CEP too old: surface it loudly instead of failing silently.
  document.addEventListener("DOMContentLoaded", function () {
    var el = document.getElementById("logEl");
    if (el) el.innerHTML = '<div class="log-entry"><span class="log-type error">ERROR</span><span class="log-msg">Node.js no disponible en el panel. Revisa --enable-nodejs en el manifest.</span></div>';
  });
}

var fs = nodeRequire ? nodeRequire("fs") : null;
var pathMod = nodeRequire ? nodeRequire("path") : null;
var os = nodeRequire ? nodeRequire("os") : null;

var BRIDGE_DIR = os ? pathMod.join(os.homedir(), "Documents", "dits-mcp-bridge") : null;
var COMMANDS_DIR = BRIDGE_DIR ? pathMod.join(BRIDGE_DIR, "commands") : null;
var RESULTS_DIR = BRIDGE_DIR ? pathMod.join(BRIDGE_DIR, "results") : null;
var POLL_INTERVAL = 500;

var csInterface = new CSInterface();
var libraryLoaded = false;
var commandCount = 0;
var inFlight = {}; // filename -> true, guards against re-processing while a callback is pending

// ============================================
// UI helpers
// ============================================

function log(type, msg) {
  var el = document.getElementById("logEl");
  if (!el) return;
  var time = new Date().toLocaleTimeString();
  var entry = document.createElement("div");
  entry.className = "log-entry";
  entry.innerHTML =
    '<span class="log-time">' + time + '</span>' +
    '<span class="log-type ' + type + '">' + type.toUpperCase() + "</span>" +
    '<span class="log-msg">' + msg + "</span>";
  el.insertBefore(entry, el.firstChild);
  while (el.children.length > 50) el.removeChild(el.lastChild);
}

function updateStatus(connected) {
  var el = document.getElementById("statusEl");
  var text = document.getElementById("statusText");
  if (!el || !text) return;
  el.className = "status " + (connected ? "connected" : "disconnected");
  text.textContent = connected ? "Connected" : "Disconnected";
}

function updateStats() {
  var c = document.getElementById("cmdCount");
  var a = document.getElementById("lastActivity");
  if (c) c.textContent = commandCount;
  if (a) a.textContent = new Date().toLocaleTimeString();
}

// ============================================
// Filesystem (Node.js fs)
// ============================================

function ensureDirs() {
  [BRIDGE_DIR, COMMANDS_DIR, RESULTS_DIR].forEach(function (d) {
    if (d && !fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  });
}

// Atomic write: write to .tmp then rename, so the Node watcher never reads a
// half-written result file.
function writeResultAtomic(id, payload) {
  var resPath = pathMod.join(RESULTS_DIR, "res_" + id + ".json");
  var tmpPath = resPath + ".tmp";
  fs.writeFileSync(tmpPath, JSON.stringify(payload));
  fs.renameSync(tmpPath, resPath);
}

// ============================================
// ExtendScript library (loaded ONCE into the persistent engine scope)
// ============================================

function jsxLibPath() {
  var ext = csInterface.getSystemPath(SystemPath.EXTENSION);
  return (ext + "/jsx/main.jsx").replace(/\\/g, "/");
}

function loadLibrary(cb) {
  var jsxPath = jsxLibPath();
  var src;
  try {
    src = fs.readFileSync(jsxPath, "utf8");
  } catch (e) {
    log("error", "No pude leer la librería jsx: " + e.message);
    updateStatus(false);
    if (cb) cb(false);
    return;
  }
  // Evaluate the library SOURCE at the engine's GLOBAL scope so `AELib` persists
  // across subsequent evalScript calls. ($.evalFile wrapped in an IIFE scoped
  // AELib locally and it vanished after the call — that was the bug.)
  var script = src + '\n;(typeof AELib !== "undefined") ? "OK" : "NO_AELIB";';
  csInterface.evalScript(script, function (r) {
    libraryLoaded = r === "OK";
    if (!libraryLoaded) log("error", "No se pudo cargar AELib: " + r);
    else log("success", "AELib cargada en el motor de AE");
    updateStatus(libraryLoaded);
    if (cb) cb(libraryLoaded);
  });
}

// Light periodic check — only reloads the library if the engine dropped it.
// Avoids re-evaluating the whole library (and spamming the log) every tick.
function healthCheck() {
  csInterface.evalScript('(typeof AELib !== "undefined") ? "OK" : "GONE";', function (r) {
    if (r === "OK") {
      libraryLoaded = true;
      updateStatus(true);
    } else {
      libraryLoaded = false;
      updateStatus(false);
      loadLibrary();
    }
  });
}

// ============================================
// Command processing (ASYNC — evalScript returns via callback)
// ============================================

function processCommand(fileName) {
  if (inFlight[fileName]) return;
  var cmdPath = pathMod.join(COMMANDS_DIR, fileName);

  var cmd;
  try {
    cmd = JSON.parse(fs.readFileSync(cmdPath, "utf8"));
  } catch (e) {
    // Likely a partial write from the MCP server; leave it and retry next poll.
    return;
  }

  inFlight[fileName] = true;
  var tool = cmd.tool;
  var params = cmd.params || {};
  log("info", "Procesando: " + tool + " (" + String(cmd.id).slice(0, 8) + ")");

  // Shared liveness tool — does NOT go through AELib.
  if (tool === "dits_bridge_status") {
    finish(cmd, fileName, {
      success: true,
      data: { connected: true, app: "aftereffects", libraryLoaded: libraryLoaded }
    });
    return;
  }

  if (!libraryLoaded) {
    finish(cmd, fileName, { success: false, error: "AELib no cargada" });
    return;
  }

  var call;
  if (tool === "dits_run_extendscript") {
    // Escape hatch: run arbitrary ExtendScript, return the last expression value.
    call =
      'JSON.stringify((function(){ try { return { success:true, data: eval(' +
      JSON.stringify(params.script || "") +
      ') }; } catch(e){ return { success:false, error: e.toString() }; } })());';
  } else {
    // MCP tools are prefixed (ae_/pr_); AELib functions are not. Strip the prefix.
    var fn = tool.replace(/^ae_/, "").replace(/^pr_/, "");
    call =
      'JSON.stringify((function(){ try { return { success:true, data: AELib.' +
      fn +
      "(" +
      JSON.stringify(params) +
      ") }; } catch(e){ return { success:false, error: e.toString() }; } })());";
  }

  csInterface.evalScript(call, function (result) {
    var parsed;
    try {
      parsed = JSON.parse(result);
    } catch (e) {
      parsed = { success: false, error: "JSON inválido desde AE: " + result };
    }
    finish(cmd, fileName, parsed);
  });
}

function finish(cmd, fileName, parsed) {
  try {
    writeResultAtomic(cmd.id, {
      id: cmd.id,
      success: parsed.success === true,
      data: parsed.success === true ? (parsed.data != null ? parsed.data : null) : null,
      error: parsed.success === true ? null : (parsed.error || "Error desconocido")
    });
  } catch (e) {
    log("error", "No se pudo escribir resultado: " + e.message);
  }
  try {
    fs.unlinkSync(pathMod.join(COMMANDS_DIR, fileName));
  } catch (e) {}
  delete inFlight[fileName];
  commandCount++;
  updateStats();
  log(parsed.success === true ? "success" : "error", cmd.tool + ": " + (parsed.error || "OK"));
}

function pollCommands() {
  if (!fs || !fs.existsSync(COMMANDS_DIR)) return;
  var files;
  try {
    files = fs.readdirSync(COMMANDS_DIR);
  } catch (e) {
    return;
  }
  files
    .filter(function (f) {
      return f.indexOf("cmd_") === 0 && f.slice(-5) === ".json";
    })
    .forEach(processCommand);
}

// ============================================
// Init
// ============================================

function init() {
  if (!fs) return; // Node unavailable — already surfaced above.
  ensureDirs();
  log("info", "Dits MCP Bridge AE iniciado");
  log("info", "Bridge: " + BRIDGE_DIR);

  loadLibrary(function () {
    setInterval(pollCommands, POLL_INTERVAL);
    setInterval(healthCheck, 5000); // light check; reloads only if the engine dropped AELib
  });

  var refresh = document.getElementById("refreshBtn");
  if (refresh) refresh.addEventListener("click", function () { loadLibrary(); });
  var clear = document.getElementById("clearLogBtn");
  if (clear) clear.addEventListener("click", function () {
    var el = document.getElementById("logEl");
    if (el) el.innerHTML = "";
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
