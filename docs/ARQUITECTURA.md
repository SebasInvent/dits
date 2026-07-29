# Dits by Invent — Arquitectura Técnica

## Resumen Ejecutivo

MCP server que expone Adobe After Effects y Premiere Pro a LLMs locales (via opencode + Ollama), usando arquitectura probada: **CEP + ExtendScript + File-bridge IPC**.

---

## Componentes

### 1. MCP Server (Node/TypeScript)
- **Protocolo**: MCP 1.0 over stdio
- **SDK**: `@modelcontextprotocol/sdk`
- **Tools**: ~50 AE + ~80 PR (core), extensibles
- **Bridge**: File-based IPC (`~/Documents/dits-mcp-bridge/`)

### 2. CEP Panels (HTML5 + JS + ExtendScript)
- **AE Panel**: `mcp-bridge-auto.jsx` — auto-poll cada 500ms
- **PR Panel**: `MCP Bridge` — mismo bridge, comandos PR
- **Instalación (macOS)**: Symlink a `~/Library/Application Support/Adobe/CEP/extensions/`
- **Instalación (Windows)**: **copia real** (no symlink) en `%APPDATA%\Adobe\CEP\extensions\`, y **firmada**. CEP 12 no sigue el symlink, `mklink /D` exige consola de administrador, y en este equipo `PlayerDebugMode` no basta para saltar la verificación de firma.

### 3. ExtendScript Libraries (ES3)

> **ES3 no trae `JSON`.** El panel envuelve cada llamada en `JSON.stringify(...)`, así que sin un polyfill `evalScript` devuelve cadena vacía y **todos** los tools fallan con un error mudo. El polyfill vive al inicio de `jsx/main.jsx`, que se evalúa en scope global.
>
> **Trampa del lenguaje:** en ExtendScript, `obj["-"]` sobre un objeto literal **no devuelve `undefined`** — devuelve algo truthy. Nunca uses `obj[caracter]` para tablas de escape o de lookup: usa comparación explícita. Una tabla de escapes indexada así corrompía toda cadena con guion (los nombres PostScript, por ejemplo).
- **AE**: Comps, layers (text/shape/solid), effects, keyframes, expressions, render queue
- **PR**: Project, sequences, timeline, clips, QE DOM (effects, transitions, trim), export

### 4. UXP Panel (Opcional, PR 25.6+)
- Solo para: Speech-to-Text transcripts import/export
- Carga manual via UXP Developer Tool

---

## Flujo de Datos

```
opencode (LLM local)
    │
    ├─ stdio ──▶ MCP Server (Node)
    │                │
    │                ├─ Tool called: add_text_layer({...})
    │                │
    │                ▼
    │         File Bridge Writer
    │                │
    │                ▼
    │         ~/Documents/dits-mcp-bridge/
    │                │  command_<uuid>.json
    │                │  { tool, params, id }
    │                ▼
    │         CEP Panel (poll 500ms)
    │                │
    │                ▼
    │         CSInterface.evalScript(extendscript)
    │                │
    │                ▼
    │         Adobe App (AE/PR)
    │                │
    │                ▼
    │         Result → result_<uuid>.json
    │                │
    │                ▼
    │         MCP Server reads result
    │                │
    │                ▼
    └── stdio ◀─── Tool Result
```

---

## Bridge IPC: File-Based (Simple, Robusto)

### Directorio
```
~/Documents/dits-mcp-bridge/
├── commands/     # MCP → CEP
│   └── cmd_<uuid>.json
├── results/      # CEP → MCP
│   └── res_<uuid>.json
└── status.json   # Heartbeat panel
```

### Command Schema
```json
{
  "id": "uuid",
  "tool": "ae_add_text_layer",
  "params": { "compName": "Main", "text": "Hola", "fontSize": 100 },
  "timestamp": 1700000000000
}
```

### Result Schema
```json
{
  "id": "uuid",
  "success": true,
  "data": { "layerIndex": 3 },
  "error": null
}
```

---

## MCP Tools Design

### After Effects (Prefijo: `ae_`)

| Tool | Params | Descripción |
|------|--------|-------------|
| `ae_create_composition` | name, width, height, duration, frameRate | Nueva comp |
| `ae_get_project_info` | — | Info proyecto actual |
| `ae_list_compositions` | — | Lista comps |
| `ae_add_text_layer` | comp, text, fontSize, position, color | Texto |
| `ae_add_shape_layer` | comp, type (rect/ellipse/poly/star), props | Formas |
| `ae_add_solid_layer` | comp, color, name | Sólido |
| `ae_set_layer_transform` | comp, layer, position, scale, rotation, opacity | Transform |
| `ae_add_keyframe` | comp, layer, property, time, value | Keyframe simple |
| `ae_add_keyframes` | comp, layer, property, keyframes[] | Batch keyframes |
| `ae_set_expression` | comp, layer, property, expression | Expresiones |
| `ae_apply_effect` | comp, layer, effectMatchName, params | Efectos |
| `ae_apply_preset` | comp, layer, presetPath | Presets .ffx |
| `ae_import_footage` | filePath, comp? | Import media |
| `ae_add_to_render_queue` | comp, outputPath, template? | Render queue |
| `ae_export_frame` | comp, time, outputPath | Frame PNG para verificación |

### Premiere Pro (Prefijo: `pr_`)

| Tool | Params | Descripción |
|------|--------|-------------|
| `pr_get_project_info` | — | Proyecto actual |
| `pr_import_media` | files[], bin? | Importar media |
| `pr_create_sequence` | name, preset? | Nueva secuencia |
| `pr_list_sequences` | — | Listar secuencias |
| `pr_add_to_timeline` | sequence, clip, track, startTime | Colocar clip |
| `pr_set_clip_in_out` | sequence, clip, inPoint, outPoint | In/Out points |
| `pr_ripple_delete` | sequence, track, start, end | Ripple delete |
| `pr_apply_transition` | sequence, transitionName, cutPoint | Transiciones |
| `pr_set_clip_speed` | sequence, clip, speedPercent | Speed/duration |
| `pr_add_keyframe` | sequence, clip, property, time, value | Keyframes |
| `pr_apply_effect` | sequence, clip, effectMatchName, params | Efectos (QE DOM) |
| `pr_apply_lumetri` | sequence, clip, settings | Color (Lumetri) |
| `pr_export_sequence` | sequence, outputPath, preset? | Export |
| `pr_get_sequence_clips` | sequence | Clips en timeline |
| `pr_add_markers` | sequence, markers[] | Marcadores batch |

### Shared (Prefijo: `dits_`)

| Tool | Descripción |
|------|-------------|
| `dits_bridge_status` | Estado del bridge (panel vivo?) |
| `dits_export_frame_ae` / `dits_export_frame_pr` | Verificación visual |
| `dits_run_extendscript` | Arbitrario (escape hatch) |

---

## ExtendScript Generators

### Principios
- **ES3 only**: `var`, `for` loops, no arrow functions, no `let/const`
- **Helper library prepended** a cada script
- **Error handling**: try/catch → return JSON `{success, data, error}`
- **Sync execution**: ExtendScript es single-threaded

### AE Helpers (`ae-lib.jsx`)
```javascript
// Incluido en cada script generado
var AELib = {
  getComp: function(name) { ... },
  getLayer: function(comp, nameOrIndex) { ... },
  setProp: function(layer, propPath, value) { ... },
  addKeyframe: function(layer, propPath, time, value) { ... },
  applyEffect: function(layer, matchName, params) { ... },
  toJSON: function(obj) { ... }
};
```

### PR Helpers (`pr-lib.jsx` + QE DOM)
```javascript
var PRLib = {
  getProject: function() { ... },
  getSequence: function(name) { ... },
  enableQE: function() { app.enableQE(); },
  qe: {
    applyEffect: function(clip, matchName, params) { ... },
    rippleDelete: function(sequence, track, start, end) { ... },
    setClipSpeed: function(clip, percent) { ... }
  }
};
```

---

## Configuración opencode

```jsonc
// ~/.config/opencode/opencode.jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "ollama": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Ollama (local)",
      "options": { "baseURL": "http://localhost:11434/v1" },
      "models": {
        "qwen2.5-coder:27b": { "name": "Qwen2.5 Coder 27B" },
        "devstral-small:24b": { "name": "Devstral Small 24B" }
      }
    }
  },
  "model": "ollama/qwen2.5-coder:27b",
  "mcp": {
    "dits-ae": {
      "type": "local",
      "command": ["node", "/path/to/dits-mcp-server/build/index.js"],
      "enabled": true
    },
    "dits-pr": {
      "type": "local",
      "command": ["node", "/path/to/dits-mcp-server/build/index.js"],
      "enabled": true,
      "environment": { "DITS_APP": "premiere" }
    }
  }
}
```

---

## Compatibilidad Adobe

| App | Versión Mín | CEP | UXP | QE DOM | Notes |
|-----|-------------|-----|-----|--------|-------|
| After Effects | 2020 (17.x) | ✅ | ❌ | N/A | ExtendScript completo |
| Premiere Pro | 2020 (14.x) | ✅ | 25.6+ | ✅ (undocumented) | QE = efectos/trim avanzado |

### CEP Debug Mode (Requerido)
```bash
# macOS
defaults write com.adobe.CSXS.11 PlayerDebugMode 1

# Windows
reg add "HKCU\Software\Adobe\CSXS.11" /v PlayerDebugMode /t REG_SZ /d "1"
```

---

## Seguridad y Sandbox

- **File bridge**: Solo `~/Documents/dits-mcp-bridge/` (usuario actual)
- **ExtendScript**: `app.preferences.setPrefAsLong("Allow Scripts to Write Files And Access Network", 1)`
- **No network access** desde ExtendScript (todo via bridge)
- **Command validation**: Schema Zod en MCP server antes de escribir

---

## Métricas de Éxito

- **Latencia tool call**: < 2s (file bridge poll 500ms + ExtendScript exec)
- **Tool success rate**: > 95% en comandos estándar
- **Modelo local**: Qwen 2.5 Coder 27B ejecuta workflows 10+ steps sin alucinar tools
- **Instalación**: < 5 min (script único + opencode config)

---

*Arquitectura v1.0 — 2026-07-11*