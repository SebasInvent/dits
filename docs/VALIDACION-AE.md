# Validación del MCP de Dits — After Effects

> Estado a 2026-07-11. Foco: AE (decisión de producto — mayor control que Premiere hoy).

## ✅ Verificado en esta sesión (sin AE)

- **Servidor MCP (Node) — sólido.** Compila (`tsc` limpio), arranca, expone **17 tools de AE**, responde JSON-RPC correctamente. Probado con cliente stdio real en modo mock (`DITS_MOCK=true`).
- **ExtendScript (`jsx/main.jsx`) — sintaxis válida** (ES3), cubre: comps, texto, shapes, solids, transform, keyframes (single + batch), expresiones, efectos por matchName, presets .ffx, import de footage, render queue, export de frame.
- **Modo mock** permite iterar el servidor sin abrir AE.

## 🔧 Bugs bloqueantes encontrados y corregidos

El panel CEP (lo que habla con AE) **nunca había corrido dentro de AE** — tenía 3 bugs que lo impedían:

1. **`js/main.js` usaba APIs de ExtendScript (`File`, `Folder`, `.getFiles`) en el contexto del panel (CEF/Node)**, donde esos objetos no existen → `ReferenceError` al arrancar. **Corregido**: reescrito con Node.js `fs`/`path`/`os` (el manifest ya trae `--enable-nodejs`).
2. **`csInterface.evalScript(script)` se llamaba en forma síncrona**; esa API es **solo asíncrona** (el resultado llega por callback), así que todo comando devolvía `undefined` → fallo. **Corregido**: forma callback, resultado escrito dentro del callback.
3. **`index.html` no cargaba `CSInterface.js`** (ni estaba en el repo) → `new CSInterface()` truena. **Corregido**: descargado el oficial de Adobe (`lib/CSInterface.js`) e incluido antes de `main.js`.

Mejoras adicionales aplicadas:

- **Librería AE se carga una sola vez** (`$.evalFile` al init) en vez de re-incluirla en cada comando (era frágil con rutas con espacios).
- **`export_frame` con poll de existencia** (bounded 5s) — `saveFrameToPng` en AE moderno puede devolver antes de escribir el PNG. Crea también el folder destino. *(Ver caveat abajo — validar en vivo.)*
- **Escritura de resultados atómica** (`.tmp` + rename) para que el watcher del servidor nunca lea un archivo a medio escribir.
- **Installer habilita debug mode para CEP 10/11/12** (antes solo 11 → AE 2024-2026 con CEP 12 no cargaría el panel).

## 🧪 Validación en vivo (requiere AE abierto — correr en la máquina del usuario)

```bash
# 1. Build
cd "~/Desktop/Invent Development/Dits by Invent"
bash scripts/build-all.sh

# 2. Instalar panel CEP de AE (symlink + debug mode)
node scripts/install-ae-bridge.js

# 3. Reiniciar After Effects. Abrir: Ventana > Extensiones > Dits MCP Bridge
#    El panel debe mostrar "Connected" y loguear "AELib cargada en el motor de AE".
#    Si dice "Node.js no disponible" → revisar --enable-nodejs / versión de CEP.

# 4. Con un proyecto AE abierto y una comp llamada "Main", probar el bridge a mano:
#    escribir un comando y ver si aparece el resultado.
mkdir -p ~/Documents/dits-mcp-bridge/commands ~/Documents/dits-mcp-bridge/results
echo '{"id":"test1","tool":"get_project_info","params":{},"app":"aftereffects"}' \
  > ~/Documents/dits-mcp-bridge/commands/cmd_test1.json
# esperar ~1s y leer:
cat ~/Documents/dits-mcp-bridge/results/res_test1.json   # debe traer success:true + data del proyecto

# 5. Prueba end-to-end vía MCP (opencode/Claude Desktop conectado al servidor, SIN mock):
#    "Crea una comp 1080x1920 de 15s llamada Test, agrega un texto 'HOLA' cent罗ado,
#     anímalo con un fade in, y exporta el frame del segundo 1 para verificar."
#    → verificar que las capas aparecen en AE y que el PNG existe.
```

### Checklist de aceptación

- [ ] Panel abre y dice "Connected"
- [ ] `get_project_info` devuelve datos reales del proyecto (paso 4)
- [ ] `ae_create_composition` crea la comp visible en AE
- [ ] `ae_add_text_layer` + `ae_add_keyframes` producen animación real
- [ ] `ae_export_frame` deja un PNG legible (**caveat**: si `saveFrameToPng` da timeout, pasar a export por render queue de 1 frame)
- [ ] `ae_apply_effect` con un matchName real (ej. `ADBE Gaussian Blur 2`) aplica el efecto

## ⚠️ Caveats a validar (no bloquean, pero confirmar en la versión de AE del usuario)

- **`saveFrameToPng` + `$.sleep`**: si AE escribe el PNG en el mismo hilo que bloquea `$.sleep`, el poll dará timeout. Plan B ya identificado: export de 1 frame por render queue con output module PNG. Es el ojo del agente (loop de percepción) — tiene que ser 100% confiable.
- **`textDoc.font` = nombre PostScript**, no el nombre de familia. Para fuentes custom, mapear familia→PostScript.
- **Versión de CEP real de la AE instalada** (11 vs 12) — confirmar que el panel carga tras el `install`.
- **Concurrencia**: el bridge procesa comandos en paralelo (varios callbacks a la vez). Para ediciones largas conviene serializar o marcar comandos que deban ir en orden.

## 🎯 Siguiente nivel ("videos de otro nivel")

La fontanería (MCP + bridge) ya no es el diferenciador — los repos OSS también la tienen. El salto está en la **capa de criterio**, que es donde Dits gana:

- Codificar la [[Metodologia-Edicion-Video]] de Invent como **skills/presets** (estructura de hook, ritmo de cortes, paletas por fase, tipografía) que el agente aplica.
- **Loop de percepción robusto**: export de frame → Claude lo ve → corrige. Esto es lo que separa "un script que mueve capas" de "un editor que juzga su propio resultado".
- Plantillas `.aep` parametrizadas + `apply_preset` para calidad predecible de motion graphics, dejando ExtendScript libre para lo fino.
