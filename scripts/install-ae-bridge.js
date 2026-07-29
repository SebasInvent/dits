#!/usr/bin/env node
/**
 * Install CEP Panel for After Effects
 * Symlinks panel to Adobe CEP extensions directory
 */

const { join } = require("path");
const { homedir } = require("os");
const { existsSync, mkdirSync, symlinkSync, cpSync, lstatSync, unlinkSync } = require("fs");

const panelName = "DitsMCPBridgeAE";
const sourcePath = join(__dirname, "..", "src", "cep-panels", "after-effects");

function getCEPDir() {
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "Adobe", "CEP", "extensions");
  } else {
    // Windows
    return join(process.env.APPDATA, "Adobe", "CEP", "extensions");
  }
}

function install() {
  const targetDir = join(getCEPDir(), panelName);

  console.log("Installing Dits MCP Bridge for After Effects...");
  console.log("Source:", sourcePath);
  console.log("Target:", targetDir);

  if (!existsSync(sourcePath)) {
    console.error("Source panel not found:", sourcePath);
    process.exit(1);
  }

  if (!existsSync(getCEPDir())) {
    mkdirSync(getCEPDir(), { recursive: true });
  }

  // Remove existing
  if (existsSync(targetDir)) {
    try {
      const stat = lstatSync(targetDir);
      if (stat.isSymbolicLink() || stat.isDirectory()) {
        if (stat.isSymbolicLink()) unlinkSync(targetDir);
        else cpSync(targetDir, targetDir + ".bak", { recursive: true }); // backup
      }
    } catch (e) {
      // ignore
    }
  }

  // En Windows va COPIA REAL, no symlink: CEP 12 no sigue el enlace y el panel
  // no carga (silenciosamente), y ademas mklink /D exige consola de admin.
  // En macOS el symlink si funciona y evita tener dos copias del jsx.
  if (process.platform === "darwin") {
    symlinkSync(sourcePath, targetDir, "dir");
    console.log("✅ Symlink created:", targetDir);
  } else {
    cpSync(sourcePath, targetDir, { recursive: true });
    console.log("✅ Carpeta copiada:", targetDir);
    console.log("   OJO: es una COPIA. Tras editar el jsx, corre reload_aelib.py");
  }

  // Enable CEP debug mode across the CEP runtime versions modern AE ships with.
  // AE 2020-2026 can run CEP 10, 11 or 12; the PlayerDebugMode key must match the
  // installed runtime or the unsigned panel silently refuses to load.
  const { execSync } = require("child_process");
  const cepVersions = ["10", "11", "12"];
  if (process.platform === "darwin") {
    for (const v of cepVersions) {
      try {
        execSync(`defaults write com.adobe.CSXS.${v} PlayerDebugMode 1`);
      } catch (e) {
        console.warn(`⚠️ CSXS.${v} debug mode:`, e.message);
      }
    }
    console.log("✅ CEP debug mode enabled for CSXS 10/11/12 (macOS)");
  } else {
    for (const v of cepVersions) {
      try {
        execSync(`reg add "HKCU\\Software\\Adobe\\CSXS.${v}" /v PlayerDebugMode /t REG_SZ /d "1" /f`);
      } catch (e) {
        console.warn(`⚠️ CSXS.${v} debug mode:`, e.message);
      }
    }
    console.log("✅ CEP debug mode enabled for CSXS 10/11/12 (Windows)");
  }

  console.log("\n📋 Next steps:");
  console.log("1. Restart After Effects");
  console.log("2. Open: Window > Extensions > Dits MCP Bridge");
  console.log("3. Panel should show 'Connected'");
}

install();