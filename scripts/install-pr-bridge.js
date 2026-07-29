#!/usr/bin/env node
/**
 * Install CEP Panel for Premiere Pro
 * Symlinks panel to Adobe CEP extensions directory
 */

const { join } = require("path");
const { homedir } = require("os");
const { existsSync, mkdirSync, symlinkSync, lstatSync, unlinkSync } = require("fs");

const panelName = "DitsMCPBridgePR";
const sourcePath = join(__dirname, "..", "src", "cep-panels", "premiere-pro");

function getCEPDir() {
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "Adobe", "CEP", "extensions");
  } else {
    return join(process.env.APPDATA, "Adobe", "CEP", "extensions");
  }
}

function install() {
  const targetDir = join(getCEPDir(), panelName);

  console.log("Installing Dits MCP Bridge for Premiere Pro...");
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
      if (stat.isSymbolicLink()) unlinkSync(targetDir);
    } catch (e) {}
  }

  // Create symlink
  symlinkSync(sourcePath, targetDir, "dir");
  console.log("✅ Symlink created:", targetDir);

  // Enable CEP debug mode
  if (process.platform === "darwin") {
    const { execSync } = require("child_process");
    try {
      execSync('defaults write com.adobe.CSXS.11 PlayerDebugMode 1');
      console.log("✅ CEP debug mode enabled (macOS)");
    } catch (e) {
      console.warn("⚠️ Could not enable CEP debug mode:", e.message);
    }
  } else {
    const { execSync } = require("child_process");
    try {
      execSync('reg add "HKCU\\Software\\Adobe\\CSXS.11" /v PlayerDebugMode /t REG_SZ /d "1" /f');
      console.log("✅ CEP debug mode enabled (Windows)");
    } catch (e) {
      console.warn("⚠️ Could not enable CEP debug mode:", e.message);
    }
  }

  // Enable Premiere Pro developer mode
  if (process.platform === "darwin") {
    const { execSync } = require("child_process");
    try {
      execSync('defaults write com.adobe.Premiere\ Pro "Developer Mode" -bool true');
      console.log("✅ Premiere Pro developer mode enabled (macOS)");
    } catch (e) {
      console.warn("⚠️ Could not enable Premiere developer mode:", e.message);
    }
  } else {
    const { execSync } = require("child_process");
    try {
      execSync('reg add "HKCU\\Software\\Adobe\\Premiere Pro" /v "Developer Mode" /t REG_DWORD /d 1 /f');
      console.log("✅ Premiere Pro developer mode enabled (Windows)");
    } catch (e) {
      console.warn("⚠️ Could not enable Premiere developer mode:", e.message);
    }
  }

  console.log("\n📋 Next steps:");
  console.log("1. Restart Premiere Pro");
  console.log("2. Open: Window > Extensions > Dits MCP Bridge");
  console.log("3. Panel should show 'Connected (QE DOM ready)'");
  console.log("\n💡 For UXP panel (transcripts):");
  console.log("   - Install Adobe UXP Developer Tools from Creative Cloud");
  console.log("   - Open UDT > Add Plugin > select src/uxp-panel/premiere-pro/manifest.json");
  console.log("   - Click Load & Watch");
}

install();