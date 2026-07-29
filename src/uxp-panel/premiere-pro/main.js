// Dits Transcript Bridge - UXP Panel for Premiere Pro 25.6+
// Handles Speech-to-Text transcript import/export, captions, text overlays

import { premierepro as premiere } from "premierepro";

const POLL_INTERVAL = 1000;
let pollTimer = null;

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
  text.textContent = connected ? "UXP Connected" : "Disconnected";
}

async function checkTranscript() {
  try {
    const seq = await getActiveSequence();
    if (!seq) throw new Error("No active sequence");

    const hasTranscript = await seq.hasTranscript();
    log("info", `Sequence "${seq.name}" has transcript: ${hasTranscript}`);
    return hasTranscript;
  } catch (e) {
    log("error", e.message);
    return false;
  }
}

async function exportTranscript() {
  try {
    const seq = await getActiveSequence();
    if (!seq) throw new Error("No active sequence");

    const transcript = await seq.transcript.exportToJSON();
    log("success", "Transcript exported");
    console.log("Transcript JSON:", transcript);
    return transcript;
  } catch (e) {
    log("error", "Export failed: " + e.message);
    return null;
  }
}

async function importTranscript() {
  try {
    const seq = await getActiveSequence();
    if (!seq) throw new Error("No active sequence");

    // In real use, read from file picker
    const transcript = {}; // placeholder
    await seq.transcript.importFromJSON(transcript);
    log("success", "Transcript imported");
  } catch (e) {
    log("error", "Import failed: " + e.message);
  }
}

async function autoTranscribe() {
  try {
    const seq = await getActiveSequence();
    if (!seq) throw new Error("No active sequence");

    const lang = document.getElementById("languageInput").value || "en-US";
    log("info", `Starting auto-transcribe (${lang})...`);

    // Premiere Pro 25.6+ has autoTranscribe
    await seq.transcript.autoTranscribe({ language: lang });
    log("success", "Auto-transcribe started");
  } catch (e) {
    log("error", "Auto-transcribe failed: " + e.message);
  }
}

async function generateSrt() {
  try {
    const seq = await getActiveSequence();
    if (!seq) throw new Error("No active sequence");

    const srt = await seq.transcript.exportToSRT();
    log("success", "SRT generated");
    console.log("SRT:", srt);
    return srt;
  } catch (e) {
    log("error", "SRT generation failed: " + e.message);
  }
}

async function renderTextPng() {
  try {
    const text = document.getElementById("overlayTextInput").value || "Sample Text";
    log("info", `Rendering text to PNG: "${text}"`);

    // Use Pillow via media-analysis server or local canvas
    // For UXP, we can create a text overlay using Premiere's essential graphics
    // or render via Canvas API in UXP
    const canvas = document.createElement("canvas");
    canvas.width = 1920;
    canvas.height = 200;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "rgba(0,0,0,0)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.font = "bold 64px Arial";
    ctx.fillStyle = "white";
    ctx.textAlign = "center";
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 20);

    const blob = await new Promise(r => canvas.toBlob(r, "image/png"));
    log("success", "Text PNG rendered (use media-analysis server to save)");

    return blob;
  } catch (e) {
    log("error", "Text PNG failed: " + e.message);
  }
}

async function getActiveSequence() {
  try {
    const project = await premiere.project;
    return await project.activeSequence;
  } catch (e) {
    return null;
  }
}

async function init() {
  log("info", "Dits Transcript Bridge UXP started");
  log("info", "Premiere Pro UXP API loaded");

  // Check connection
  try {
    const project = await premiere.project;
    updateStatus(true);
    log("success", `Connected to project: ${project.name}`);
  } catch (e) {
    updateStatus(false);
    log("error", "Connection failed: " + e.message);
  }

  // Event listeners
  document.getElementById("checkTranscriptBtn").addEventListener("click", checkTranscript);
  document.getElementById("exportTranscriptBtn").addEventListener("click", exportTranscript);
  document.getElementById("importTranscriptBtn").addEventListener("click", importTranscript);
  document.getElementById("autoTranscribeBtn").addEventListener("click", autoTranscribe);
  document.getElementById("generateSrtBtn").addEventListener("click", generateSrt);
  document.getElementById("renderTextPngBtn").addEventListener("click", renderTextPng);
}

document.addEventListener("DOMContentLoaded", init);