import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { randomUUID } from "crypto";
import { join } from "path";
import { homedir } from "os";
import { existsSync, mkdirSync, writeFileSync, readFileSync, watch } from "fs";
import { execFile } from "child_process";
import { promisify } from "util";
import { fileURLToPath } from "url";
import { dirname } from "path";

// ============================================
// Config & Bridge
// ============================================

const BRIDGE_DIR = join(homedir(), "Documents", "dits-mcp-bridge");
const COMMANDS_DIR = join(BRIDGE_DIR, "commands");
const RESULTS_DIR = join(BRIDGE_DIR, "results");
const APP = process.env.DITS_APP || "aftereffects";
const MOCK = process.env.DITS_MOCK === "true";
const BRIDGE_TIMEOUT_MS = Number(process.env.DITS_TIMEOUT_MS) || 300000;

// ---- Host-side helpers (ffmpeg / whisper) ----
// Algunas tecnicas virales (transcripcion de captions, deteccion de beats, diff
// de frames para el check de loop) NO pueden correr dentro de ExtendScript:
// necesitan ffmpeg/whisper en el host. Estos tools ejecutan un helper de Python
// en vez de escribir al bridge de AE.
const execFileP = promisify(execFile);
const SELF_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(SELF_DIR, "..", "..", ".."); // dist -> mcp-server -> src -> repo
const SCRIPTS_DIR = join(REPO_ROOT, "scripts");
// El venv cuelga de bin/ en POSIX y de Scripts/ en Windows, y el ejecutable de
// respaldo tambien cambia: en Windows no existe "python3", solo "python".
const IS_WIN = process.platform === "win32";
const VENV_PY = IS_WIN
  ? join(REPO_ROOT, ".venv-dits", "Scripts", "python.exe")
  : join(REPO_ROOT, ".venv-dits", "bin", "python");
const VENV_PY_ALT = IS_WIN
  ? join(REPO_ROOT, ".venv", "Scripts", "python.exe")
  : join(REPO_ROOT, ".venv", "bin", "python");
const HOST_PY = existsSync(VENV_PY)
  ? VENV_PY
  : existsSync(VENV_PY_ALT)
    ? VENV_PY_ALT
    : IS_WIN
      ? "python"
      : "python3";

async function runHost(script: string, args: string[], timeoutMs = 120000): Promise<unknown> {
  const { stdout } = await execFileP(HOST_PY, [join(SCRIPTS_DIR, script), ...args], {
    timeout: timeoutMs,
    maxBuffer: 48 * 1024 * 1024,
  });
  const out = stdout.trim();
  try { return JSON.parse(out); } catch { return { raw: out }; }
}

function ensureDirs() {
  for (const dir of [BRIDGE_DIR, COMMANDS_DIR, RESULTS_DIR]) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  }
}
ensureDirs();

interface BridgeResult {
  id: string;
  success: boolean;
  data?: unknown;
  error?: string;
}

async function writeCommand(tool: string, params: unknown): Promise<BridgeResult> {
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const cmd = { id, tool, params, timestamp: Date.now(), app: APP };
    const cmdPath = join(COMMANDS_DIR, `cmd_${id}.json`);
    const resPath = join(RESULTS_DIR, `res_${id}.json`);

    writeFileSync(cmdPath, JSON.stringify(cmd));

    // 30s was too tight: AE's FIRST write of a session can take ~66s while it
    // warms up (measured 2026-07-25), and render_comp takes as long as the
    // render. A premature timeout is worse than a slow one — the command still
    // runs inside AE, so a retry silently duplicates layers.
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(
        `Bridge timeout for ${tool} after ${BRIDGE_TIMEOUT_MS}ms. ` +
        `WARNING: AE may still have executed it — verify state before retrying, ` +
        `or you risk duplicating work. Raise DITS_TIMEOUT_MS for slow renders.`));
    }, BRIDGE_TIMEOUT_MS);

    function cleanup() {
      clearTimeout(timeout);
      try { watcher.close(); } catch {}
    }

    const watcher = watch(RESULTS_DIR, { persistent: true }, (_, fn) => {
      if (fn === `res_${id}.json`) {
        try {
          const raw = readFileSync(resPath, "utf-8");
          const result = JSON.parse(raw) as BridgeResult;
          cleanup();
          resolve(result);
        } catch { /* file race, keep waiting */ }
      }
    });
  });
}

const MOCK_RESPONSES: Record<string, (p: Record<string, unknown>) => unknown> = {
  ae_create_composition: (p) => ({
    compName: p.name || "New Comp",
    width: p.width || 1920,
    height: p.height || 1080,
    duration: p.duration || 10,
    frameRate: p.frameRate || 30
  }),
  ae_get_project_info: () => ({
    projectName: "mock_project.aep",
    saved: true,
    numItems: 3,
    comps: [{ name: "Main", width: 1920, height: 1080, duration: 10, frameRate: 30 }]
  }),
  ae_list_compositions: () => [
    { name: "Main", width: 1920, height: 1080, duration: 10, frameRate: 30 },
    { name: "Intro", width: 1920, height: 1080, duration: 5, frameRate: 30 },
  ],
  ae_add_text_layer: (p) => ({ layerIndex: 1, layerName: p.text || "Text Layer" }),
  ae_add_shape_layer: (p) => ({ layerIndex: 2, layerName: (p.type as string) || "Shape Layer" }),
  ae_add_solid_layer: (p) => ({ layerIndex: 1, layerName: (p.name as string) || "Solid" }),
  ae_set_layer_transform: () => ({ success: true }),
  ae_add_keyframe: (p) => ({ success: true, time: p.time, value: p.value }),
  ae_add_keyframes: (p) => ({ success: true, count: ((p.keyframes as unknown[]) || []).length }),
  ae_set_expression: () => ({ success: true }),
  ae_apply_effect: (p) => ({ effectName: (p.effectMatchName as string) || "Unknown", effectIndex: 1 }),
  ae_apply_preset: () => ({ success: true }),
  ae_import_footage: (p) => ({ itemName: (p.filePath as string)?.split("/").pop() || "footage.mov", itemType: "Footage" }),
  ae_add_to_render_queue: (p) => ({ rqIndex: 1, compName: p.comp || "Main", outputPath: p.outputPath || null }),
  ae_export_frame: (p) => ({ outputPath: (p.outputPath as string) || "/tmp/dits_frame_001.png", time: p.time || 0, bytes: 123456, verified: true }),
  ae_render_comp: (p) => ({ outputPath: p.outputPath, comp: p.comp, exists: true, bytes: 4567890 }),
  ae_add_audio_layer: (p) => ({ layerIndex: 1, layerName: (p.name as string) || "audio", duration: 30 }),
  ae_set_audio_level: (p) => ({ layer: p.layer, levelDb: p.levelDb ?? 0, fadeInSec: p.fadeInSec || 0, fadeOutSec: p.fadeOutSec || 0 }),
  ae_add_scrim: (p) => ({ name: (p.name as string) || "INVENT_SCRIM", opacity: p.opacity ?? 48, order: ["TEXT", "INVENT_SCRIM", "BROLL"] }),
  ae_set_comp_duration: (p) => ({ comp: p.comp, duration: p.duration }),
  ae_set_layer_timing: (p) => ({ layer: p.layer, startTime: 0, inPoint: p.compIn ?? 0, outPoint: p.compOut ?? 1, duration: 1 }),
  ae_add_mask: (p) => ({ layer: p.layer, mask: (p.name as string) || "Mask 1", shape: (p.shape as string) || "ellipse", sizeOnScreen: p.size || [300, 300], layerScalePct: [100, 100] }),
  ae_punch_zoom: (p) => ({ layer: p.layer, time: p.time || 0, from: p.from ?? 112, to: p.to ?? 100, dur: p.dur ?? 0.25, numKeys: 2 }),
  ae_add_captions: (p) => ({ comp: p.comp, cues: ((p.cues as unknown[]) || []).length, layers: [], mode: (p.mode as string) || "word" }),
  ae_audit_timeline: (p) => ({ comp: p.comp, duration: 30, fps: 30, numLayers: 5, numTextLayers: 2, dead_zones: [], voice_without_captions: [], checks: { sin_tramos_muertos: true, hook_con_movimiento: true, captions_presentes: true } }),
  pr_get_project_info: () => ({ name: "mock_project.prproj", activeSequence: "Main" }),
  pr_import_media: (p) => ({ imported: ((p.files as string[]) || ["clip.mp4"]).map(f => ({ name: f.split("/").pop(), type: "Video" })) }),
  pr_create_sequence: (p) => ({ name: p.name || "Sequence 1", id: "seq_001" }),
  pr_list_sequences: () => ({ sequences: [{ name: "Sequence 1", duration: 120 }] }),
  pr_add_to_timeline: (p) => ({ clipName: (p.clip as string) || "clip", track: p.track || 1, startTime: p.startTime || 0 }),
  pr_set_clip_in_out: (p) => ({ clipName: p.clip, inPoint: p.inPoint, outPoint: p.outPoint }),
  pr_ripple_delete: (p) => ({ success: true, track: p.track, start: p.startTime, end: p.endTime }),
  pr_apply_transition: (p) => ({ success: true, transition: p.transition, cutPoint: p.cutPoint }),
  pr_set_clip_speed: (p) => ({ clipName: p.clip, speed: p.speedPercent }),
  pr_add_keyframe: (p) => ({ success: true, time: p.time, value: p.value }),
  pr_apply_effect: (p) => ({ effectName: (p.effectMatchName as string) || "Effect", clip: p.clip }),
  pr_apply_lumetri: (p) => ({ effectName: "Lumetri Color", clip: p.clip }),
  pr_export_sequence: (p) => ({ sequence: p.sequence, outputPath: p.outputPath, status: "queued" }),
  pr_get_sequence_clips: (p) => ({ clips: [{ name: "Clip 1", track: 1, start: 0, end: 5, duration: 5 }] }),
  pr_add_markers: (p) => ({ added: (p.markers as unknown[])?.map(m => ({ time: (m as Record<string,unknown>).time, comment: (m as Record<string,unknown>).comment })) || [] }),
  dits_bridge_status: () => ({ status: "connected", app: APP, mock: MOCK }),
  dits_run_extendscript: (p) => ({ result: `Mock executed: ${(p.script as string)?.slice(0, 50)}...` }),
};

async function callBridge(tool: string, params: Record<string, unknown> = {}) {
  if (MOCK) {
    const handler = MOCK_RESPONSES[tool];
    if (handler) return handler(params);
    throw new Error(`Mock: unknown tool ${tool}`);
  }
  const result = await writeCommand(tool, params);
  if (!result.success) throw new Error(result.error || "Bridge command failed");
  return result.data;
}

// Helper to return text + data
function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }] };
}
function err(e: unknown) {
  return { content: [{ type: "text" as const, text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true };
}

// ============================================
// MCP Server
// ============================================

const server = new McpServer({ name: "dits-by-invent", version: "0.1.0" });

// ---- After Effects Tools ----

if (APP === "aftereffects") {

  server.tool("ae_create_composition", "Create a new composition in After Effects",
    { name: z.string(), width: z.number().default(1920), height: z.number().default(1080), duration: z.number().default(10), frameRate: z.number().default(30) },
    async (p) => { try { return ok(await callBridge("ae_create_composition", p)); } catch (e) { return err(e); } });

  server.tool("ae_get_project_info", "Get current After Effects project info", {},
    async () => { try { return ok(await callBridge("ae_get_project_info")); } catch (e) { return err(e); } });

  server.tool("ae_list_compositions", "List all compositions in the project", {},
    async () => { try { return ok(await callBridge("ae_list_compositions")); } catch (e) { return err(e); } });

  server.tool("ae_add_text_layer",
    "Add a styled text layer. fontFamily MUST be the PostScript name (see assets/fonts/FONT-MAP.json) — " +
    "and beware variable-font instances (names with '_'): AE accepts them but renders the master weight. " +
    "Colors are 0..1 floats (0..255 is auto-normalized).",
    {
      comp: z.string(),
      name: z.string().optional().describe("Layer name — needed to address it later (timing, edits)"),
      text: z.string().default("Text"),
      fontSize: z.number().default(100),
      position: z.array(z.number()).length(2).optional(),
      fontFamily: z.string().optional().describe("PostScript name, e.g. 'SpaceGrotesk-Bold'"),
      fillColor: z.array(z.number()).length(3).default([1, 1, 1]),
      justification: z.enum(["left", "center", "right"]).default("center"),
      tracking: z.number().optional().describe("Letter spacing, AE units (e.g. -32 tight, 420 wide kicker)"),
      leading: z.number().optional().describe("Line height in px; overrides leadingRatio"),
      leadingRatio: z.number().optional().describe("Line height as a ratio of fontSize (e.g. 0.9)"),
      strokeWidth: z.number().optional().describe("Stroke px. REQUIRED over footage (hook 3, big number 4)"),
      strokeColor: z.array(z.number()).length(3).optional(),
      strokeOverFill: z.boolean().optional()
    },
    async (p) => { try { return ok(await callBridge("ae_add_text_layer", p)); } catch (e) { return err(e); } });

  server.tool("ae_add_shape_layer", "Add a shape layer (rectangle, ellipse, polygon, star)",
    {
      comp: z.string(),
      type: z.enum(["rectangle", "ellipse", "polygon", "star"]).default("rectangle"),
      position: z.array(z.number()).length(2).optional().describe("Layer position; the shape is centered on it"),
      size: z.array(z.number()).length(2).default([200, 200]),
      fillColor: z.array(z.number()).length(3).default([1, 0, 0]).describe("0..1 floats (0..255 auto-normalized)"),
      opacity: z.number().optional(),
      strokeColor: z.array(z.number()).length(3).optional(),
      strokeWidth: z.number().optional(),
      roundness: z.number().optional(),
      name: z.string().optional()
    },
    async (p) => { try { return ok(await callBridge("ae_add_shape_layer", p)); } catch (e) { return err(e); } });

  server.tool("ae_add_solid_layer", "Add a solid color layer",
    { comp: z.string(), name: z.string().default("Solid"), color: z.array(z.number()).length(3).default([0, 0, 0]) },
    async (p) => { try { return ok(await callBridge("ae_add_solid_layer", p)); } catch (e) { return err(e); } });

  server.tool("ae_set_layer_transform", "Set layer transform (position, scale, rotation, opacity)",
    { comp: z.string(), layer: z.union([z.string(), z.number()]), position: z.array(z.number()).length(2).optional(), scale: z.array(z.number()).length(2).optional(), rotation: z.number().optional(), opacity: z.number().min(0).max(100).optional(), anchorPoint: z.array(z.number()).length(2).optional() },
    async (p) => { try { return ok(await callBridge("ae_set_layer_transform", p)); } catch (e) { return err(e); } });

  server.tool("ae_add_keyframe", "Add a single keyframe to a layer property",
    { comp: z.string(), layer: z.union([z.string(), z.number()]), property: z.string(), time: z.number(), value: z.unknown() },
    async (p) => { try { return ok(await callBridge("ae_add_keyframe", p)); } catch (e) { return err(e); } });

  server.tool("ae_add_keyframes", "Add multiple keyframes (batch)",
    { comp: z.string(), layer: z.union([z.string(), z.number()]), property: z.string(), keyframes: z.array(z.object({ time: z.number(), value: z.unknown() })) },
    async (p) => { try { return ok(await callBridge("ae_add_keyframes", p)); } catch (e) { return err(e); } });

  server.tool("ae_set_expression", "Set an expression on a property",
    { comp: z.string(), layer: z.union([z.string(), z.number()]), property: z.string(), expression: z.string() },
    async (p) => { try { return ok(await callBridge("ae_set_expression", p)); } catch (e) { return err(e); } });

  server.tool("ae_apply_effect", "Apply an effect to a layer by matchName",
    { comp: z.string(), layer: z.union([z.string(), z.number()]), effectMatchName: z.string(), parameters: z.record(z.unknown()).optional() },
    async (p) => { try { return ok(await callBridge("ae_apply_effect", p)); } catch (e) { return err(e); } });

  server.tool("ae_apply_preset", "Apply an animation preset (.ffx) to a layer",
    { comp: z.string(), layer: z.union([z.string(), z.number()]), presetPath: z.string() },
    async (p) => { try { return ok(await callBridge("ae_apply_preset", p)); } catch (e) { return err(e); } });

  server.tool("ae_import_footage",
    "Import footage and optionally drop it into a comp. Use fillFrame to scale-to-cover (the 16:9 -> 9:16 case). " +
    "If a file changed on disk but kept its name, pass reload:true to bust AE's stale cache — otherwise AE keeps " +
    "showing the OLD content and your change looks like it did nothing (alternative: use unique filenames).",
    {
      filePath: z.string(),
      comp: z.string().optional().describe("If given, the footage is also added as a layer"),
      layerName: z.string().optional(),
      startTime: z.number().optional(),
      fillFrame: z.boolean().optional().describe("Scale to COVER the comp, cropping overflow"),
      scale: z.number().optional().describe("Explicit scale %, ignored when fillFrame is true"),
      reload: z.boolean().optional().describe("If the item already exists (same path), reload it from disk instead of re-importing — cache invalidation")
    },
    async (p) => { try { return ok(await callBridge("ae_import_footage", p)); } catch (e) { return err(e); } });

  server.tool("ae_add_to_render_queue", "Add composition to render queue",
    { comp: z.string(), outputPath: z.string().optional(), template: z.string().optional() },
    async (p) => { try { return ok(await callBridge("ae_add_to_render_queue", p)); } catch (e) { return err(e); } });

  server.tool("ae_export_frame",
    "Export a frame as PNG for visual verification. Waits until the file size stops changing AND the " +
    "PNG ends in IEND, so the returned path is always a complete image. This is the perception loop: " +
    "render -> look -> judge -> fix.",
    { comp: z.string(), time: z.number().default(0), outputPath: z.string().optional() },
    async (p) => { try { return ok(await callBridge("ae_export_frame", p)); } catch (e) { return err(e); } });

  // ---- Delivery: without these two, DITS could compose but never ship ----

  server.tool("ae_render_comp",
    "Render a comp to a real video file (runs the render queue). This is the deliverable step. " +
    "For IG/Reels use template 'H.264 - Match Render Settings - 15/40 Mbps' and an .mp4 path. " +
    "Renders take time — raise DITS_TIMEOUT_MS for long comps.",
    {
      comp: z.string(),
      outputPath: z.string().describe("Absolute output path, e.g. /Users/me/out/reel.mp4"),
      template: z.string().optional().describe("Output Module template, e.g. 'H.264 - Match Render Settings - 15/40 Mbps'")
    },
    async (p) => { try { return ok(await callBridge("ae_render_comp", p)); } catch (e) { return err(e); } });

  server.tool("ae_add_audio_layer",
    "Import an audio file (music/SFX) and add it to a comp. Pair with ae_set_audio_level: " +
    "imported audio sits at 0 dB and buries the voice.",
    {
      comp: z.string(),
      filePath: z.string(),
      startTime: z.number().optional(),
      name: z.string().optional()
    },
    async (p) => { try { return ok(await callBridge("ae_add_audio_layer", p)); } catch (e) { return err(e); } });

  server.tool("ae_set_audio_level",
    "Set a layer's audio level in dB, with optional fades. Invent reference: voice -6 dB, " +
    "music ducked to -20 dB under voice (-24 for the Signature lane).",
    {
      comp: z.string(),
      layer: z.union([z.string(), z.number()]),
      levelDb: z.number().default(0).describe("0 = unchanged, negative = quieter (music under voice: -20)"),
      fadeInSec: z.number().optional(),
      fadeOutSec: z.number().optional()
    },
    async (p) => { try { return ok(await callBridge("ae_set_audio_level", p)); } catch (e) { return err(e); } });

  server.tool("ae_add_scrim",
    "Insert a full-frame dark solid between the footage and the text. MANDATORY whenever text sits " +
    "over footage — without it captions disappear against bright areas. Invent defaults: 48 (Performance), " +
    "35 (Signature); raise toward 60 on bright or busy plates.",
    {
      comp: z.string(),
      belowLayer: z.string().default("BROLL").describe("The footage layer the scrim goes on top of"),
      opacity: z.number().min(0).max(100).default(48),
      color: z.array(z.number()).length(3).optional(),
      name: z.string().optional()
    },
    async (p) => { try { return ok(await callBridge("ae_add_scrim", p)); } catch (e) { return err(e); } });

  server.tool("ae_set_layer_timing",
    "Control when a layer plays and which slice of the source it shows — the core of cutting a reel. " +
    "Pass compIn/compOut for the slot in the comp and sourceStart for the in-point inside the clip.",
    {
      comp: z.string(),
      layer: z.union([z.string(), z.number()]),
      compIn: z.number().optional().describe("When the layer becomes visible in the comp (s)"),
      compOut: z.number().optional().describe("When it stops being visible (s)"),
      sourceStart: z.number().optional().describe("Offset inside the source clip (s), paired with compIn"),
      startTime: z.number().optional().describe("Raw layer startTime; ignored when sourceStart+compIn are given")
    },
    async (p) => { try { return ok(await callBridge("ae_set_layer_timing", p)); } catch (e) { return err(e); } });

  server.tool("ae_set_comp_duration", "Set a composition's duration in seconds",
    { comp: z.string(), duration: z.number() },
    async (p) => { try { return ok(await callBridge("ae_set_comp_duration", p)); } catch (e) { return err(e); } });

  // ---- Metodología viral: máscaras, punch-zoom, captions, auditoría temporal ----

  server.tool("ae_add_mask",
    "Add a vector mask (ellipse/rect) to a layer — spotlight a face, reveal, vignette. TWO verified traps are handled " +
    "for you: (a) the mask lives in the layer's UNSCALED space, so on a layer scaled to 28% a 150px radius would render " +
    "at 42px — size is compensated by the layer scale so it appears at the size you asked; (b) vertices are centered on " +
    "the layer ANCHOR (src/2), not [0,0], so it doesn't stick to the top-left corner.",
    {
      comp: z.string(),
      layer: z.union([z.string(), z.number()]),
      shape: z.enum(["ellipse", "rect"]).default("ellipse"),
      size: z.array(z.number()).length(2).default([300, 300]).describe("Desired ON-SCREEN size [w,h] in px; auto-compensated for layer scale"),
      feather: z.number().optional().describe("Feather px (on-screen; compensated for scale)"),
      opacity: z.number().min(0).max(100).optional(),
      inverted: z.boolean().optional(),
      name: z.string().optional()
    },
    async (p) => { try { return ok(await callBridge("ae_add_mask", p)); } catch (e) { return err(e); } });

  server.tool("ae_punch_zoom",
    "Fast scale punch on a keyword/beat — the emphasis move that raises watch time without a cut. Adds two Scale " +
    "keyframes (from -> to over dur) with easy-ease out for the snap-and-settle; existing Scale keyframes are left intact.",
    {
      comp: z.string(),
      layer: z.union([z.string(), z.number()]),
      time: z.number().describe("When the punch happens (s)"),
      from: z.number().default(112).describe("Start scale % (e.g. 112)"),
      to: z.number().default(100).describe("End scale % (e.g. 100)"),
      dur: z.number().default(0.25).describe("Duration of the punch (s)")
    },
    async (p) => { try { return ok(await callBridge("ae_punch_zoom", p)); } catch (e) { return err(e); } });

  server.tool("ae_add_captions",
    "Word-by-word captions with the active word highlighted — the SINGLE highest-retention technique (85% of shorts " +
    "start muted, so captions ARE the hook). Pass audioPath to transcribe with whisper (host-side, word timestamps) OR " +
    "pass cues[] directly. IDENTITY IS NOT INVENTED: fontFamily/textColor/accentColor MUST come from marcas[<marca>] in " +
    "invent-criterio.json. Black stroke + safe zone (nothing in the bottom 400px / right 130px) are enforced. " +
    "mode 'phrase' shows 1-3 words with the active one in the brand accent (Range Selector karaoke); 'word' shows one accent word at a time.",
    {
      comp: z.string(),
      audioPath: z.string().optional().describe("Audio/video with voice to transcribe. Omit if you pass cues."),
      cues: z.array(z.object({
        text: z.string(), start: z.number(), end: z.number(),
        words: z.array(z.object({ s: z.number() })).optional()
      })).optional().describe("Pre-transcribed cues (1-3 words each). words[].s = each word's start time for karaoke."),
      fontFamily: z.string().optional().describe("PostScript name from marcas[<marca>]. NEVER invent."),
      fontSize: z.number().optional().describe("Default 76"),
      textColor: z.array(z.number()).length(3).optional().describe("Plain word color = marca.paleta.texto (0..1 or 0..255)"),
      accentColor: z.array(z.number()).length(3).optional().describe("Active word color = marca.paleta.acento"),
      strokeWidth: z.number().optional().describe("Black stroke px (default 8). MANDATORY over footage."),
      position: z.array(z.number()).length(2).optional().describe("Default centered lower-third inside the safe zone"),
      tracking: z.number().optional(),
      mode: z.enum(["word", "phrase"]).optional(),
      pop: z.boolean().optional().describe("Scale pop-in per cue (default true)"),
      maxWords: z.number().optional().describe("Words per cue when transcribing (default 3)"),
      model: z.string().optional().describe("whisper model tiny/base/small (default base)"),
      lang: z.string().optional().describe("force language e.g. 'es' (default auto)")
    },
    async (p) => {
      try {
        let cues = p.cues as unknown[] | undefined;
        if ((!cues || !cues.length) && p.audioPath) {
          const args = [p.audioPath, "--max-words", String(p.maxWords ?? 3), "--model", String(p.model ?? "base")];
          if (p.lang) args.push("--lang", String(p.lang));
          const t = await runHost("transcribe.py", args, 300000) as { cues?: unknown[] };
          cues = t.cues;
        }
        if (!cues || !cues.length) throw new Error("ae_add_captions: pass audioPath (to transcribe) or cues[]");
        const bridgeParams = {
          comp: p.comp, cues,
          fontFamily: p.fontFamily, fontSize: p.fontSize,
          textColor: p.textColor, accentColor: p.accentColor,
          strokeWidth: p.strokeWidth, position: p.position, tracking: p.tracking,
          mode: p.mode, pop: p.pop
        };
        return ok(await callBridge("ae_add_captions", bridgeParams));
      } catch (e) { return err(e); }
    });

  server.tool("dits_audit_retention",
    "Temporal retention audit of an assembled comp — does NOT edit, it REPORTS (the temporal twin of the frame rubric). " +
    "Flags: stretches longer than maxGap seconds with no visual change (dead zones), whether anything moves before " +
    "frame 3 (dead hook), caption coverage vs voice, and whether the last shot loops back to the first (frame SSIM). " +
    "Returns problem timestamps.",
    {
      comp: z.string(),
      maxGap: z.number().optional().describe("Max seconds without a visual change before it's a dead zone (default 4)"),
      hookFrames: z.number().optional().describe("Movement must exist before this frame (default 3)"),
      voiceRegions: z.array(z.object({ start: z.number(), end: z.number() })).optional().describe("Voiced spans; if given, reports voice without captions"),
      checkLoop: z.boolean().optional().describe("Export first & last frame and compare (default true)"),
      loopThreshold: z.number().optional().describe("SSIM >= this counts as a visual loop (default 0.4)")
    },
    async (p) => {
      try {
        const report = await callBridge("ae_audit_timeline", {
          comp: p.comp, maxGap: p.maxGap, hookFrames: p.hookFrames, voiceRegions: p.voiceRegions
        }) as Record<string, unknown>;
        if (p.checkLoop !== false && !MOCK) {
          try {
            const dur = Number(report.duration) || 0;
            const fps = Number(report.fps) || 30;
            const tmpA = join(BRIDGE_DIR, "_loop_first.png");
            const tmpB = join(BRIDGE_DIR, "_loop_last.png");
            await callBridge("ae_export_frame", { comp: p.comp, time: 0, outputPath: tmpA });
            await callBridge("ae_export_frame", { comp: p.comp, time: Math.max(0, dur - 1 / fps), outputPath: tmpB });
            const ssim = await runHost("frame_ssim.py", [tmpA, tmpB], 60000) as { ssim?: number };
            const thr = p.loopThreshold ?? 0.4;
            report.loop_similarity = ssim.ssim ?? null;
            report.checks = { ...(report.checks as object), loop_cierra: (ssim.ssim ?? 0) >= thr };
          } catch (le) {
            report.loop_note = "loop check skipped: " + (le instanceof Error ? le.message : String(le));
          }
        }
        return ok(report);
      } catch (e) { return err(e); }
    });
}

// ---- Premiere Pro Tools ----

if (APP === "premiere") {

  server.tool("pr_get_project_info", "Get current Premiere project info", {},
    async () => { try { return ok(await callBridge("pr_get_project_info")); } catch (e) { return err(e); } });

  server.tool("pr_import_media", "Import media files into project",
    { files: z.array(z.string()), bin: z.string().optional() },
    async (p) => { try { return ok(await callBridge("pr_import_media", p)); } catch (e) { return err(e); } });

  server.tool("pr_create_sequence", "Create a new sequence",
    { name: z.string().optional(), preset: z.string().optional() },
    async (p) => { try { return ok(await callBridge("pr_create_sequence", p)); } catch (e) { return err(e); } });

  server.tool("pr_list_sequences", "List all sequences", {},
    async () => { try { return ok(await callBridge("pr_list_sequences")); } catch (e) { return err(e); } });

  server.tool("pr_add_to_timeline", "Add a clip to timeline at position",
    { sequence: z.string(), clip: z.string(), track: z.number().default(1), startTime: z.number().default(0), inPoint: z.number().optional(), outPoint: z.number().optional() },
    async (p) => { try { return ok(await callBridge("pr_add_to_timeline", p)); } catch (e) { return err(e); } });

  server.tool("pr_set_clip_in_out", "Set in/out points for a clip",
    { sequence: z.string(), clip: z.string(), inPoint: z.number(), outPoint: z.number() },
    async (p) => { try { return ok(await callBridge("pr_set_clip_in_out", p)); } catch (e) { return err(e); } });

  server.tool("pr_ripple_delete", "Ripple delete range on track (QE DOM)",
    { sequence: z.string(), track: z.number(), startTime: z.number(), endTime: z.number() },
    async (p) => { try { return ok(await callBridge("pr_ripple_delete", p)); } catch (e) { return err(e); } });

  server.tool("pr_apply_transition", "Apply a transition at a cut point",
    { sequence: z.string(), transition: z.string(), cutPoint: z.number(), duration: z.number().optional() },
    async (p) => { try { return ok(await callBridge("pr_apply_transition", p)); } catch (e) { return err(e); } });

  server.tool("pr_set_clip_speed", "Set clip speed/duration (QE DOM)",
    { sequence: z.string(), clip: z.string(), speedPercent: z.number() },
    async (p) => { try { return ok(await callBridge("pr_set_clip_speed", p)); } catch (e) { return err(e); } });

  server.tool("pr_add_keyframe", "Add keyframe to clip effect property",
    { sequence: z.string(), clip: z.string(), effect: z.string(), property: z.string(), time: z.number(), value: z.unknown() },
    async (p) => { try { return ok(await callBridge("pr_add_keyframe", p)); } catch (e) { return err(e); } });

  server.tool("pr_apply_effect", "Apply an effect to a clip by matchName (QE DOM)",
    { sequence: z.string(), clip: z.string(), effectMatchName: z.string(), parameters: z.record(z.unknown()).optional() },
    async (p) => { try { return ok(await callBridge("pr_apply_effect", p)); } catch (e) { return err(e); } });

  server.tool("pr_apply_lumetri", "Apply Lumetri Color settings",
    { sequence: z.string(), clip: z.string(), settings: z.record(z.unknown()).optional() },
    async (p) => { try { return ok(await callBridge("pr_apply_lumetri", p)); } catch (e) { return err(e); } });

  server.tool("pr_export_sequence", "Export sequence to file",
    { sequence: z.string(), outputPath: z.string(), preset: z.string().optional() },
    async (p) => { try { return ok(await callBridge("pr_export_sequence", p)); } catch (e) { return err(e); } });

  server.tool("pr_get_sequence_clips", "Get all clips in a sequence",
    { sequence: z.string() },
    async (p) => { try { return ok(await callBridge("pr_get_sequence_clips", p)); } catch (e) { return err(e); } });

  server.tool("pr_add_markers", "Add markers to sequence (batch)",
    { sequence: z.string(), markers: z.array(z.object({ time: z.number(), comment: z.string(), color: z.string().optional() })) },
    async (p) => { try { return ok(await callBridge("pr_add_markers", p)); } catch (e) { return err(e); } });
}

// ---- Shared Tools ----

server.tool("dits_bridge_status", "Check if CEP bridge panel is alive", {},
  async () => { try { return ok(await callBridge("dits_bridge_status")); } catch (e) { return err(e); } });

server.tool("ae_detect_beats",
  "Detect musical onsets/beats in an audio track (ffmpeg energy-flux, host-side — no AE needed). Returns a list of " +
  "seconds so the edit can cut ON the beat instead of by eye. Feeds the reel builder / pr_add_markers.",
  {
    audioPath: z.string(),
    bpmMin: z.number().optional().describe("Reject onsets closer than 60/bpmMax; guides spacing (default 90)"),
    bpmMax: z.number().optional().describe("Upper BPM bound for min spacing (default 180)"),
    sensitivity: z.number().optional().describe("0..1, higher = more onsets (default 0.5)")
  },
  async (p) => {
    try {
      const args = [p.audioPath];
      if (p.bpmMin) args.push("--bpm-min", String(p.bpmMin));
      if (p.bpmMax) args.push("--bpm-max", String(p.bpmMax));
      if (p.sensitivity !== undefined) args.push("--sensitivity", String(p.sensitivity));
      return ok(await runHost("detect_beats.py", args, 120000));
    } catch (e) { return err(e); }
  });

server.tool("dits_run_extendscript", "Run arbitrary ExtendScript (escape hatch)",
  { app: z.enum(["aftereffects", "premiere"]), script: z.string() },
  async (p) => { try { return ok(await callBridge("dits_run_extendscript", p)); } catch (e) { return err(e); } });

// ============================================
// Start
// ============================================

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[Dits MCP] Running for ${APP} — bridge: ${BRIDGE_DIR}`);
}

main().catch((e) => {
  console.error("[Dits MCP] Fatal:", e);
  process.exit(1);
});