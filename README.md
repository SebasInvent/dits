# Dits by Invent

> **MCP Server for Adobe After Effects & Premiere Pro** — Professional video editing via LLMs (local + free with opencode + Ollama)

## 🎯 What is this?

A Model Context Protocol (MCP) server that gives AI assistants (via opencode, Claude Code, Cursor, etc.) full control over **Adobe After Effects** and **Premiere Pro** for professional video editing workflows.

- **After Effects**: Compositions, layers (text/shape/solid), effects, keyframes, expressions, render queue
- **Premiere Pro**: Project media, sequences, timeline editing, transitions, effects (via QE DOM), Lumetri color, export
- **Local LLMs**: Works with **opencode + Ollama** (Qwen 2.5 Coder 27B, Devstral 24B, etc.) — zero API costs, full privacy

## 🏗️ Architecture

```
opencode (LLM) ──stdio──▶ MCP Server (Node) ──file bridge──▶ CEP Panel ──ExtendScript/QE DOM──▶ Adobe App
                                                          │
                                              (Premiere 25.6+) UXP Panel ──UXP API──▶ Speech-to-Text, Captions
```

- **After Effects**: CEP + ExtendScript (works on AE 2020+)
- **Premiere Pro**: CEP + ExtendScript + **QE DOM** (full editing) + optional UXP sidecar (transcripts)
- **Bridge**: File-based IPC (`~/Documents/dits-mcp-bridge/`) — simple, robust, cross-platform

## 🚀 Quickstart

### Prerequisites
- **Node.js 20+**
- **Adobe After Effects 2020+** and/or **Premiere Pro 2020+**
- **opencode** (AI coding agent)
- **Ollama** (for local LLMs)

### 1. Install Local LLM (Ollama)
```bash
curl -fsSL https://ollama.com/install.sh | sh
ollama pull qwen2.5-coder:27b   # Best for coding (16GB VRAM)
ollama pull devstral-small:24b  # 256K context, code-specialized (14GB VRAM)
ollama serve
```

### 2. Configure opencode
```bash
# Install opencode
curl -fsSL https://opencode.ai/install | sh

# Add config (~/.config/opencode/opencode.jsonc)
cat > ~/.config/opencode/opencode.jsonc << 'EOF'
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
      "command": ["node", "/path/to/Dits by Invent/dist/mcp-server/index.js"],
      "enabled": true,
      "environment": { "DITS_APP": "aftereffects" }
    },
    "dits-pr": {
      "type": "local",
      "command": ["node", "/path/to/Dits by Invent/dist/mcp-server/index.js"],
      "enabled": true,
      "environment": { "DITS_APP": "premiere" }
    }
  }
}
EOF
```

### 3. Build & Install Dits
```bash
cd "Dits by Invent"
npm install
npm run build
npm run install:ae   # Installs CEP panel for After Effects
npm run install:pr   # Installs CEP panel for Premiere Pro
```

### 4. Enable CEP Debug Mode (Required)
```bash
# macOS
defaults write com.adobe.CSXS.11 PlayerDebugMode 1

# Windows (PowerShell as Admin)
reg add "HKCU\Software\Adobe\CSXS.11" /v PlayerDebugMode /t REG_SZ /d "1" /f
```

> **En Windows, esto puede no bastar.** Verificado el 2026-07-29 sobre AE 2026 /
> CEP 12: con `PlayerDebugMode=1` en CSXS.10/11/12, el manifest correcto y el
> proceso corriendo con el mismo usuario, CEP seguia rechazando el panel con
> `Signature verification failed` (en `%TEMP%\CEP12-AEFT.log`). La salida es
> firmarlo, y esta automatizado:
>
> ```powershell
> powershell -ExecutionPolicy Bypass -File parche-msi\firmar_e_instalar_panel.ps1
> ```
>
> Hay que repetirlo cada vez que cambie algo dentro de
> `src/cep-panels/after-effects`: al editar un archivo la firma deja de cuadrar
> y AE rechaza el panel en el siguiente arranque. `reload_aelib.py` ya lo hace
> solo.

### 4-bis. Windows: fuentes de marca A NIVEL MAQUINA (requiere admin)

```powershell
powershell -ExecutionPolicy Bypass -File parche-msi\instalar_fuentes_maquina.ps1
```

**After Effects NO ve las fuentes instaladas solo para el usuario actual**
(`%LOCALAPPDATA%\Microsoft\Windows\Fonts`), y no avisa: acepta el nombre
PostScript, te lo devuelve identico si se lo preguntas, y **renderiza otra
tipografia en silencio**. Solo se detecta mirando el pixel del render.

El resto del setup de Windows (ffmpeg, Python, venv, paneles) esta en
`scripts\build-all.ps1`, el equivalente de `build-all.sh`.

### 5. Start Adobe Apps & Panels
1. Open **After Effects** → `Window > Extensions > Dits MCP Bridge`
2. Open **Premiere Pro** → `Edit > Preferences > Plug-ins > Enable developer mode` → Restart → `Window > Extensions > Dits MCP Bridge`
3. Keep panels open (they auto-poll the bridge)

### 6. Test with opencode
```bash
cd your-video-project
opencode
# In opencode TUI:
# > Create a 1920x1080 comp in After Effects called "Main" with a text layer saying "Hello Dits"
# > Import clips in Premiere, create sequence "Edit", add clips to timeline at beat markers
```

## 🛠️ Available Tools

### After Effects (`ae_*`)
| Tool | Description |
|------|-------------|
| `ae_create_composition` | New comp with custom settings |
| `ae_add_text_layer` | Add styled text layer |
| `ae_add_shape_layer` | Rect/ellipse/polygon/star shapes |
| `ae_add_solid_layer` | Solid color layer |
| `ae_set_layer_transform` | Position, scale, rotation, opacity |
| `ae_add_keyframe` / `ae_add_keyframes` | Animation keyframes |
| `ae_set_expression` | Expressions (wiggle, loop, etc.) |
| `ae_apply_effect` | Effects by matchName (Glow, Blur, etc.) |
| `ae_apply_preset` | Apply `.ffx` animation presets |
| `ae_import_footage` | Import media into project |
| `ae_add_to_render_queue` | Queue for render |
| `ae_export_frame` | Export PNG frame for verification |

### Premiere Pro (`pr_*`)
| Tool | Description |
|------|-------------|
| `pr_import_media` | Import clips to project/bin |
| `pr_create_sequence` | New sequence from preset |
| `pr_add_to_timeline` | Place clip at time/track |
| `pr_set_clip_in_out` | Trim in/out points |
| `pr_ripple_delete` | Ripple delete range (QE DOM) |
| `pr_apply_transition` | Cross dissolve, etc. |
| `pr_set_clip_speed` | Speed/duration (QE DOM) |
| `pr_apply_effect` | Effects by matchName (QE DOM) |
| `pr_apply_lumetri` | Lumetri Color grading |
| `pr_export_sequence` | Export to file (H.264, ProRes, etc.) |
| `pr_add_markers` | Batch markers for beats/cuts |

### UXP (Premiere 25.6+)
- Speech-to-Text transcript import/export
- Auto-transcribe sequences
- SRT caption generation
- Text-to-PNG overlays

## 💡 Example Workflows

### "Create a kinetic typography animation in AE"
```
opencode> Create a 10s 1920x1080 comp "Kinetic", add text "DYNAMIC" at center,
  animate position from off-screen to center with overshoot expression,
  add glow effect, render frame at 5s for preview
```

### "Edit a music video in Premiere - beat-synced cuts"
```
opencode> Import all clips from ./footage, detect beats in music.wav,
  create sequence "MV", add clips to timeline at each beat marker,
  apply cross dissolve at cuts, add Lumetri contrast +10, export H.264
```

### "Color grade all clips in timeline"
```
opencode> For each clip in sequence "Edit", apply Lumetri with
  exposure +0.2, contrast +15, temp -20, vibrance +20
```

## 📁 Project Structure

```
Dits by Invent/
├── config/opencode.jsonc          # opencode + MCP config
├── docs/
│   ├── INVESTIGACION-DITS.md      # Full research notes
│   └── ARQUITECTURA.md            # Architecture decisions
├── scripts/
│   ├── install-ae-bridge.js       # CEP installer for AE
│   └── install-pr-bridge.js       # CEP installer for PR
├── src/
│   ├── mcp-server/                # MCP Server (Node/TS)
│   │   └── src/index.ts           # Tool definitions + bridge
│   ├── cep-panels/
│   │   ├── after-effects/         # AE CEP panel + ExtendScript
│   │   └── premiere-pro/          # PR CEP panel + ExtendScript (QE DOM)
│   └── uxp-panel/
│       └── premiere-pro/          # UXP panel for transcripts
└── package.json                   # Monorepo root
```

## 🔧 Development

```bash
# Dev mode with hot reload
npm run dev

# Build all
npm run build

# Lint
npm run lint
```

## 📚 References

- **MCP Spec**: https://modelcontextprotocol.io
- **CEP Cookbook**: https://github.com/Adobe-CEP/CEP-Resources
- **Premiere Pro UXP API**: https://developer.adobe.com/premiere-pro/uxp/
- **ExtendScript Debugger**: VS Code extension
- **opencode + Ollama**: https://explainx.ai/blog/how-to-run-open-source-models-locally-opencode-2026

## 🤝 Based On

This project builds on excellent open-source MCP servers:
- [TheLlamainator/after-effects-mcp](https://github.com/TheLlamainator/after-effects-mcp) — AE ExtendScript library
- [Maciejdziuba/premiere-pro-mcp](https://github.com/Maciejdziuba/premiere-pro-mcp) — 319 tools, QE DOM, UXP sidecar
- [matrayu/adobe-mcp](https://github.com/matrayu/adobe-mcp) — Unified Adobe UXP architecture

## 📄 License

MIT — Invent Agency 2026