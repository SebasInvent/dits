# Dits by Invent — Investigación Completa

> **Objetivo:** Construir un servidor MCP que conecte LLMs (via opencode) con Adobe After Effects y Premiere Pro para edición profesional de video, usando modelos locales/gratis.

---

## 1. Estado del Arte: MCP Servers Existentes

### After Effects

| Repo | Tech | Tools | Estado |
|------|------|-------|--------|
| `Dakkshin/after-effects-mcp` | Node + CEP + ExtendScript | ~15 tools | Activo, base sólida |
| `TheLlamainator/after-effects-mcp` | Node + CEP + ExtendScript | 50+ tools | Muy completo (effects, presets, audio, markers) |
| `brandkickagency/aftereffects-mcp` | Node + CEP + WebSocket | 20+ tools | WebSocket bridge |
| `sunqirui1987/ae-mcp` | Go + ExtendScript | Modular | Diferente runtime |
| `BhupendraSharma-eng/AE-MCP` | Node + CEP | Comprehensive | Fork activo |

**Arquitectura común AE:**
```
LLM ←MCP(stdio)→ Node Server ←WebSocket/File→ CEP Panel ←CSInterface→ ExtendScript → AE
```

### Premiere Pro

| Repo | Tech | Tools | Estado |
|------|------|-------|--------|
| `Maciejdziuba/premiere-pro-mcp` | Node + CEP + UXP sidecar | **319 tools** | **Más completo** (QE DOM + UXP transcripts) |
| `IsaiahDupree/premiere-pro-mcp` | Node + CEP | 269 tools | Muy completo |
| `antipaster/Adobe-Premiere-Pro-MCP` | Node + CEP | 170+ tools | Sólido |
| `nguyenph88/Premiere-Pro-MCP` | Node + **UXP** + Python | 21 tools + beat detection | Moderno, UXP-only |
| `ayushozha/AdobePremiereProMCP` | Go/Rust/Python/TS | **1,027 tools** | Arquitectura distinta |

**Arquitectura Premiere (híbrida CEP+UXP):**
```
LLM ←MCP→ Node Server
              ├─ CEP Panel ←ExtendScript+QE DOM→ Premiere (edición, efectos, timeline)
              └─ UXP Panel ←UXP API→ Premiere 25.6+ (transcripts, Speech-to-Text)
```

### Unified Adobe
- `matrayu/adobe-mcp`: Python MCP + Node proxy + UXP plugins para PS, PR, AI, ID

---

## 2. Decisiones de Arquitectura para Dits by Invent

### After Effects → **CEP + ExtendScript** (Recomendado)
- ✅ API completa y madura
- ✅ Funciona en AE 2020+
- ✅ Todos los MCP existentes usan esto
- ✅ ExtendScript ES3 = compatible universal

### Premiere Pro → **Híbrido CEP + UXP Sidecar** (Como Maciejdziuba)
- **CEP + ExtendScript + QE DOM**: Edición completa, timeline, efectos, keyframes, export (300+ tools)
- **UXP Panel (opcional)**: Solo para Speech-to-Text / Transcripts (API que CEP no tiene)
- ✅ Máxima compatibilidad (Premiere 2020-2025+)
- ✅ QE DOM = única forma de aplicar efectos por nombre, ripple delete, trim avanzado

### Bridge IPC
- **File-based** (simple, robusto, cross-platform): `~/Documents/dits-mcp-bridge/`
- **WebSocket** (más rápido, tiempo real): Puerto local 8765
- **Recomendación**: Empezar con file-based (como AE-MCP y Premiere-MCP de Maciejdziuba), migrar a WS si latencia es problema

---

## 3. Stack LLM Local/Gratis con opencode

### opencode + Ollama (Recomendado)

```bash
# 1. Instalar Ollama
curl -fsSL https://ollama.com/install.sh | sh

# 2. Pull modelo coding (mejor balance calidad/VRAM)
ollama pull qwen2.5-coder:27b   # 16GB VRAM - mejor para coding
ollama pull devstral-small:24b  # 14GB VRAM - 256K context, especializado código
ollama pull gemma4:27b          # 16GB VRAM - multimodal, Apache 2.0

# 3. Servir API OpenAI-compatible
ollama serve  # puerto 11434
```

### Config opencode (`~/.config/opencode/opencode.jsonc`)

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "ollama": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Ollama (local)",
      "options": { "baseURL": "http://localhost:11434/v1" },
      "models": {
        "qwen2.5-coder:27b": { "name": "Qwen2.5 Coder 27B (local)" },
        "devstral-small:24b": { "name": "Devstral Small 24B (local)" }
      }
    }
  },
  "model": "ollama/qwen2.5-coder:27b"
}
```

### Modelos Recomendados (Julio 2026)

| Modelo | VRAM | Calidad Coding | Contexto | Notas |
|--------|------|----------------|----------|-------|
| **Qwen 2.5 Coder 27B** | 16GB | ⭐⭐⭐⭐⭐ | 32K | Mejor instrucción + tool-use |
| **Devstral Small 24B** | 14GB | ⭐⭐⭐⭐⭐ | 256K | Especializado agente, contexto masivo |
| **Gemma 4 27B** | 16GB | ⭐⭐⭐⭐ | 8K | Multimodal, Apache 2.0 |
| **DeepSeek Coder V2 16B** | 10GB | ⭐⭐⭐⭐ | 128K | Buen balance |
| Qwen 2.5 Coder 9B | 5GB | ⭐⭐⭐ | 32K | Low VRAM |

> **Regla**: Evitar <14B para agentic loops (fallan tool-use JSON). Mínimo 24B para workflows complejos.

---

## 4. Estructura del Proyecto Dits by Invent

```
Dits by Invent/
├── config/
│   ├── opencode.jsonc          # Config opencode + MCP servers
│   ├── ollama-models.md        # Modelos recomendados
│   └── adobe-versions.md       # Compatibilidad AE/PR
├── docs/
│   ├── INVESTIGACION-DITS.md   # Este archivo
│   ├── ARQUITECTURA.md         # Decisiones técnicas
│   ├── CEP-GUIDE.md            # Desarrollo CEP panels
│   ├── EXTENDSCRIPT-API.md     # APIs AE/PR referencia
│   └── UXP-GUIDE.md            # Panel UXP para transcripts
├── src/
│   ├── mcp-server/             # Servidor MCP principal (Node/TypeScript)
│   │   ├── src/
│   │   │   ├── index.ts        # Entry point MCP
│   │   │   ├── tools/          # Definiciones de tools MCP
│   │   │   │   ├── ae-tools.ts
│   │   │   │   ├── pr-tools.ts
│   │   │   │   └── shared-tools.ts
│   │   │   ├── bridge/         # IPC bridge (file/WS)
│   │   │   │   ├── file-bridge.ts
│   │   │   │   └── ws-bridge.ts
│   │   │   ├── extendscript/   # Generadores ExtendScript
│   │   │   │   ├── ae-script-generator.ts
│   │   │   │   └── pr-script-generator.ts
│   │   │   └── types.ts
│   │   ├── package.json
│   │   └── tsconfig.json
│   ├── cep-panels/
│   │   ├── after-effects/      # Panel CEP AE (mcp-bridge-auto.jsx)
│   │   │   ├── CSXS/manifest.xml
│   │   │   ├── index.html
│   │   │   ├── js/main.js
│   │   │   └── jsx/
│   │   │       ├── main.jsx
│   │   │       └── modules/
│   │   └── premiere-pro/       # Panel CEP PR (MCP Bridge)
│   │       ├── CSXS/manifest.xml
│   │       ├── index.html
│   │       ├── js/main.js
│   │       └── jsx/
│   │           ├── main.jsx
│   │           └── modules/
│   ├── uxp-panel/
│   │   └── premiere-pro/       # Panel UXP PR 25.6+ (transcripts)
│   │       ├── manifest.json
│   │       ├── index.html
│   │       ├── main.js
│   │       └── src/
│   └── extendscript/
│       ├── after-effects/      # Librería ExtendScript AE
│       │   ├── lib/
│       │   └── commands/
│       └── premiere-pro/       # Librería ExtendScript PR + QE DOM
│           ├── lib/
│           └── commands/
├── scripts/
│   ├── install-cep.sh          # Instalador paneles CEP
│   ├── install-uxp.sh          # Instalador panel UXP
│   ├── build-all.sh            # Build completo
│   └── dev-server.sh           # Servidor dev con hot-reload
└── package.json                # Workspace root
```

---

## 5. Plan de Implementación por Fases

### Fase 0: Foundation (Semana 1)
- [ ] Setup workspace monorepo (npm workspaces o pnpm)
- [ ] Configurar opencode + Ollama + modelo base
- [ ] Scaffold MCP server con `@modelcontextprotocol/sdk`
- [ ] File-bridge IPC básico (read/write JSON commands)
- [ ] CEP panel skeleton para AE y PR

### Fase 1: After Effects MVP (Semana 2-3)
- [ ] ExtendScript library AE: comps, layers, text, solids, shapes
- [ ] Tools MCP: `create_composition`, `add_text_layer`, `set_layer_props`, `apply_effect`, `add_keyframe`, `export_frame`
- [ ] CEP panel AE: auto-poll bridge, status UI
- [ ] Test: opencode + AE "crea un lower third animado"

### Fase 2: Premiere Pro Core (Semana 4-5)
- [ ] ExtendScript library PR + QE DOM: project, sequences, timeline, clips
- [ ] Tools MCP: `import_media`, `create_sequence`, `add_to_timeline`, `ripple_delete`, `apply_transition`, `set_clip_speed`, `export_sequence`
- [ ] CEP panel PR: mismo bridge que AE
- [ ] Test: opencode + PR "edita un corte a ritmo de música"

### Fase 3: Advanced Features (Semana 6-7)
- [ ] UXP panel PR 25.6+: transcripts, Speech-to-Text import/export
- [ ] Audio analysis tools: beat detection, silence mapping, waveform
- [ ] Batch operations: `apply_preset_to_all`, `render_queue`
- [ ] Visual verification: `export_frame` para confirmar edits

### Fase 4: Polish & Distribution (Semana 8)
- [ ] Installers one-click (scripts `install-cep.sh`, `install-uxp.sh`)
- [ ] Configuración opencode.jsonc incluida
- [ ] Documentación usuario final
- [ ] Tests de regresión con modelos locales

---

## 6. Referencias Clave

### MCP Servers de Referencia (Clonar y Estudiar)
```bash
# After Effects - mejor base
git clone https://github.com/TheLlamainator/after-effects-mcp.git
git clone https://github.com/Dakkshin/after-effects-mcp.git

# Premiere Pro - más completo
git clone https://github.com/Maciejdziuba/premiere-pro-mcp.git

# Unified Adobe - arquitectura UXP
git clone https://github.com/matrayu/adobe-mcp.git
```

### Documentación Oficial
- [MCP Spec](https://modelcontextprotocol.io)
- [CEP Cookbook](https://github.com/Adobe-CEP/CEP-Resources)
- [Premiere Pro UXP API](https://developer.adobe.com/premiere-pro/uxp/)
- [ExtendScript Debugger VS Code](https://marketplace.visualstudio.com/items?itemName=Adobe.extendscript-debug)
- [opencode Config](https://opencode.ai/docs/config)

### opencode + Local LLM Guides
- https://explainx.ai/blog/how-to-run-open-source-models-locally-opencode-2026
- https://www.infralovers.com/blog/2026-02-27-opencode-free-local-llms/
- https://opencodeguide.com/en/opencode-with-ollama/

---

## 7. Próximos Pasos Inmediatos

1. **Clonar repos de referencia** y estudiar su estructura
2. **Crear `package.json` root** con workspaces
3. **Scaffold MCP server** con TypeScript + `@modelcontextprotocol/sdk`
4. **Implementar file-bridge** (simplest IPC)
5. **Crear CEP panel mínimo** que haga poll al bridge
6. **Probar end-to-end**: opencode → MCP → CEP → ExtendScript → AE

---

*Investigación completada: 2026-07-11*
*Fuente: Web search deep + análisis de 10+ repos MCP Adobe*