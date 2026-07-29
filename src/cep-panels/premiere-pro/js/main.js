// Dits MCP Bridge - Premiere Pro CEP Panel Main Script
// Polls bridge directory, executes commands via ExtendScript + QE DOM

const BRIDGE_DIR = new File(Folder.myDocuments + "/dits-mcp-bridge");
const COMMANDS_DIR = new File(BRIDGE_DIR + "/commands");
const RESULTS_DIR = new File(BRIDGE_DIR + "/results");
const POLL_INTERVAL = 500;

let pollTimer = null;
let commandCount = 0;
let isProcessing = false;

function log(type, msg) {
  const el = document.getElementById("logEl");
  const time = new Date().toLocaleTimeString();
  const entry = document.createElement("div");
  entry.className = "log-entry";
  entry.innerHTML = `<span class="log-time">${time}</span><span class="log-type ${type}">${type.toUpperCase()}</span><span class="log-msg">${msg}</span>`;
  el.insertBefore(entry, el.firstChild);
  while (el.children.length > 50) el.removeChild(el.lastChild);
}

function updateStatus(connected) {
  const el = document.getElementById("statusEl");
  const text = document.getElementById("statusText");
  el.className = "status " + (connected ? "connected" : "disconnected");
  text.textContent = connected ? "Connected (QE DOM ready)" : "Disconnected";
}

function updateStats() {
  document.getElementById("cmdCount").textContent = commandCount;
  document.getElementById("lastActivity").textContent = new Date().toLocaleTimeString();
}

function ensureDirs() {
  if (!BRIDGE_DIR.exists) BRIDGE_DIR.create();
  if (!COMMANDS_DIR.exists) COMMANDS_DIR.create();
  if (!RESULTS_DIR.exists) RESULTS_DIR.create();
}

function readJson(file) {
  file.open("r");
  const content = file.read();
  file.close();
  return JSON.parse(content);
}

function writeJson(file, data) {
  file.open("w");
  file.write(JSON.stringify(data, null, 2));
  file.close();
}

function processCommand(cmdFile) {
  if (isProcessing) return;
  isProcessing = true;

  try {
    const cmd = readJson(cmdFile);
    log("info", `Processing: ${cmd.tool} (${cmd.id.slice(0,8)})`);

    const script = buildScript(cmd);
    const result = csInterface.evalScript(script);

    let parsed;
    try {
      parsed = JSON.parse(result);
    } catch (e) {
      parsed = { success: false, error: "Invalid JSON from ExtendScript: " + result };
    }

    const resFile = new File(RESULTS_DIR + "/res_" + cmd.id + ".json");
    writeJson(resFile, {
      id: cmd.id,
      success: parsed.success ?? false,
      data: parsed.data ?? null,
      error: parsed.error ?? null
    });

    cmdFile.remove();
    commandCount++;
    updateStats();
    log(parsed.success ? "success" : "error", `${cmd.tool}: ${parsed.error || "OK"}`);
  } catch (e) {
    log("error", "Command processing failed: " + e.message);
    const resFile = new File(RESULTS_DIR + "/res_" + cmd.id + ".json");
    writeJson(resFile, { id: cmd.id, success: false, error: e.message });
    cmdFile.remove();
  } finally {
    isProcessing = false;
  }
}

function buildScript(cmd) {
  // Include PR library + execute tool
  return `
    #include "${getPRLibPath()}"
    (function() {
      try {
        var result = PRLib.${cmd.tool}(${JSON.stringify(cmd.params).replace(/"/g, '\\"')});
        return JSON.stringify({ success: true, data: result });
      } catch(e) {
        return JSON.stringify({ success: false, error: e.toString() });
      }
    })();
  `;
}

function getPRLibPath() {
  const extPath = csInterface.getSystemPath(SystemPath.EXTENSION);
  return extPath + "/jsx/main.jsx";
}

function pollCommands() {
  if (!COMMANDS_DIR.exists) return;
  const files = COMMANDS_DIR.getFiles("cmd_*.json");
  if (files && files.length > 0) {
    files.sort((a, b) => a.modified - b.modified).forEach(processCommand);
  }
}

function checkConnection() {
  const script = `
    #include "${getPRLibPath()}"
    (function() {
      try {
        app.enableQE();
        return JSON.stringify({ success: true, data: "Premiere + QE DOM connected" });
      } catch(e) {
        return JSON.stringify({ success: false, error: e.toString() });
      }
    })();
  `;
  csInterface.evalScript(script, function(result) {
    try {
      const parsed = JSON.parse(result);
      updateStatus(parsed.success);
    } catch (e) {
      updateStatus(false);
    }
  });
}

function init() {
  ensureDirs();
  log("info", "Dits MCP Bridge PR started");
  log("info", "Bridge: " + BRIDGE_DIR.fsName);
  log("info", "QE DOM enabled: " + (app.enableQE ? "yes" : "no"));

  checkConnection();
  pollTimer = setInterval(pollCommands, POLL_INTERVAL);
  setInterval(checkConnection, 5000);

  document.getElementById("refreshBtn").addEventListener("click", checkConnection);
  document.getElementById("clearLogBtn").addEventListener("click", () => {
    document.getElementById("logEl").innerHTML = "";
  });
}

const csInterface = new CSInterface();
csInterface.addEventListener("com.adobe.csxs.events.PanelLoaded", init);
if (csInterface.getExtensionInfo) init();