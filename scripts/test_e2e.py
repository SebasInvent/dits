#!/usr/bin/env python3
"""Prueba end-to-end de DITS reparado: de comp vacia a MP4 entregable.

Ejercita los 6 bugs arreglados + los 5 tools nuevos.
"""
import glob, os, sys, time

SCRIPTS = "/Users/Apple/Desktop/Invent Development/Dits by Invent/scripts"
sys.path.insert(0, SCRIPTS)
from dits_client import call, jsx, hex_rgb, export_frame  # noqa
from build_templates import find_comp, borrar_comp, CRIT  # noqa

COMP = "INVENT_E2E"
M = CRIT["marcas"]["invent"]
TP, PAL = M["tipografia"], M["paleta"]
CLIP = "/private/tmp/claude-501/-Users-Apple-Desktop-Invent-Development-Invent/d6c7649a-287c-4099-99a9-c493562622fb/scratchpad/broll/mk_1606.mp4"
SFX = sorted(glob.glob("/Users/Apple/Desktop/Invent Development/Dits by Invent/assets/sfx/07-riser-tension/*.wav"))
OUTDIR = "/private/tmp/claude-501/-Users-Apple-Desktop-Invent-Development-Invent/d6c7649a-287c-4099-99a9-c493562622fb/scratchpad/out"
os.makedirs(OUTDIR, exist_ok=True)

resultados = []


def paso(n, desc, fn):
    t0 = time.time()
    try:
        r = fn()
        print(f"  [{n}] {desc:44s} OK   ({time.time()-t0:5.1f}s)")
        resultados.append((desc, True, r))
        return r
    except Exception as e:
        print(f"  [{n}] {desc:44s} FALLO ({time.time()-t0:5.1f}s)  {e}")
        resultados.append((desc, False, str(e)))
        return None


print("=== DITS reparado — prueba end-to-end ===\n")

borrar_comp(COMP)
paso(1, "crear comp 1080x1920 6s", lambda: call("ae_create_composition", {
    "comp": COMP, "name": COMP, "width": 1080, "height": 1920, "duration": 6, "frameRate": 30}))

# FIX: import_footage devolvia el item equivocado + ahora coloca y escala solo
paso(2, "import_footage + fillFrame (FIX)", lambda: call("ae_import_footage", {
    "filePath": CLIP, "comp": COMP, "layerName": "BROLL", "fillFrame": True, "startTime": -3}))

# NUEVO: scrim con el orden de capas correcto
paso(3, "add_scrim 48% (NUEVO)", lambda: call("ae_add_scrim", {
    "comp": COMP, "belowLayer": "BROLL", "opacity": 48}))

# FIX: tracking/leading/stroke ahora son nativos, sin escape hatch
paso(4, "add_text_layer con tracking+stroke (FIX)", lambda: call("ae_add_text_layer", {
    "comp": COMP, "text": "TU CONTENIDO\nNO VENDE", "fontSize": 130,
    "fontFamily": TP["display"]["postscript"], "fillColor": hex_rgb(PAL["texto"]),
    "position": [540, 620], "justification": "center",
    "tracking": -20, "leadingRatio": 0.90, "strokeWidth": 3}))

paso(5, "dato en Menlo + stroke", lambda: call("ae_add_text_layer", {
    "comp": COMP, "text": "+300%", "fontSize": 190,
    "fontFamily": TP["datos_bold"]["postscript"], "fillColor": hex_rgb(PAL["acento"]),
    "position": [540, 980], "tracking": -15, "strokeWidth": 4}))

# FIX: add_shape_layer estaba roto (TypeError: null is not an object)
paso(6, "add_shape_layer (FIX del TypeError)", lambda: call("ae_add_shape_layer", {
    "comp": COMP, "type": "rectangle", "position": [540, 1120],
    "size": [180, 3], "fillColor": hex_rgb(PAL["acento"]), "name": "REGLA"}))

# NUEVO: audio, que antes no existia en absoluto
if SFX:
    paso(7, f"add_audio_layer (NUEVO) {os.path.basename(SFX[0])[:22]}", lambda: call(
        "ae_add_audio_layer", {"comp": COMP, "filePath": SFX[0], "name": "MUSICA", "startTime": 0}))
    paso(8, "set_audio_level -20dB + fades (NUEVO)", lambda: call("ae_set_audio_level", {
        "comp": COMP, "layer": "MUSICA", "levelDb": -20, "fadeInSec": 0.4, "fadeOutSec": 0.6}))

# FIX: export_frame ahora verifica que el PNG este completo
png = os.path.join(OUTDIR, "e2e_frame.png")
paso(9, "export_frame verificado (FIX)", lambda: export_frame(COMP, 2.0, png))

# NUEVO: LO QUE ANTES ERA IMPOSIBLE — un archivo de video real
mp4 = os.path.join(OUTDIR, "invent_e2e.mp4")
paso(10, "render_comp -> MP4 (NUEVO, el entregable)", lambda: call(
    "ae_render_comp",
    {"comp": COMP, "outputPath": mp4,
     "template": "H.264 - Match Render Settings - 15/40 Mbps"},
    timeout=600))

print("\n=== RESUMEN ===")
ok = sum(1 for _, s, _ in resultados if s)
print(f"{ok}/{len(resultados)} pasos OK")
for d, s, r in resultados:
    if not s:
        print(f"  FALLO: {d} -> {r}")
if os.path.exists(mp4):
    print(f"\nMP4: {os.path.getsize(mp4)/1024/1024:.2f} MB -> {mp4}")
else:
    print("\nMP4 NO generado")
