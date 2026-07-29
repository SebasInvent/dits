#!/usr/bin/env python3
"""FONT-MAP definitivo para DITS: familia+estilo -> nombre PostScript, segun macOS.

Es la verdad de terreno: lo que AE/Premiere resuelven en textDoc.font.
"""
import json, os, subprocess, collections, sys

if sys.platform == "win32":
    sys.exit("Este script lee `system_profiler`, que solo existe en macOS.\n"
             "En Windows usa:  python scripts\\generar_font_map_windows.py")

# Antes esto era una ruta absoluta del Mac de Sebastian y no servia en otra
# maquina, ni siquiera en otro Mac.
ARSENAL = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets", "fonts")
OUT = os.path.join(ARSENAL, "FONT-MAP.json")

# categoria por familia, desde la estructura del arsenal en disco
cat_by_file = {}
for root, _d, files in os.walk(ARSENAL):
    rel = os.path.relpath(root, ARSENAL).split(os.sep)[0]
    for fn in files:
        if fn.endswith(".ttf"):
            cat_by_file[fn] = rel

raw = subprocess.run(["system_profiler", "-json", "SPFontsDataType"],
                     capture_output=True, text=True).stdout
items = json.loads(raw).get("SPFontsDataType", [])

fams = {}
ps_seen = collections.defaultdict(list)
installed_arsenal = 0

for it in items:
    path = it.get("path", "")
    fn = os.path.basename(path)
    in_user = "/Library/Fonts" in path and path.startswith(os.path.expanduser("~"))
    is_arsenal = fn in cat_by_file
    if not (in_user and is_arsenal):
        continue
    installed_arsenal += 1
    for tf in it.get("typefaces", []):
        ps = tf.get("_name")
        fam = tf.get("family")
        style = tf.get("style", "Regular")
        if not ps or not fam:
            continue
        e = fams.setdefault(fam, {
            "categoria": cat_by_file.get(fn, "?"),
            "archivo": fn,
            "estilos": {},
            "instancias_variables_descartadas": {},
        })
        # Una instancia de fuente variable se expone como "<PSMaster>_<Estilo>".
        # AE la acepta pero renderiza el master -> preferir SIEMPRE la estatica.
        es_instancia_var = "_" in ps
        previo = e["estilos"].get(style)
        if previo is None:
            e["estilos"][style] = ps
        elif es_instancia_var and "_" not in previo:
            e["instancias_variables_descartadas"][style] = ps      # la estatica gana
        elif not es_instancia_var and "_" in previo:
            e["instancias_variables_descartadas"][style] = previo  # sustituir por la estatica
            e["estilos"][style] = ps
        e["archivo"] = fn
        ps_seen[ps].append(fam)

# colisiones: mismo PostScript name declarado por mas de un archivo
colisiones = {ps: sorted(set(f)) for ps, f in ps_seen.items() if len(set(f)) > 1}

doc = {
    "_nota": "familia -> estilo -> nombre PostScript. AE textDoc.font EXIGE el PostScript name.",
    "_TRAMPA_VARIABLES": "Un PS name con guion bajo (ej. SpaceGrotesk-Light_Bold) es una INSTANCIA de fuente variable: AE la acepta sin error pero renderiza el master. Aqui se prefiere siempre la ESTATICA; lo descartado queda en instancias_variables_descartadas. Si una familia SOLO tiene nombres con guion bajo, sus pesos NO son fiables en AE: bajar estaticas del upstream.",
    "_uso_dits": "ae_add_text_layer({font: FONT_MAP[familia].estilos[estilo]})",
    "_generado_desde": "system_profiler SPFontsDataType (verdad de terreno de macOS)",
    "_licencia": "SIL OFL 1.1 / Apache 2.0 - uso comercial libre, ver OFL.txt por familia",
    "familias": fams,
}
with open(OUT, "w") as f:
    json.dump(doc, f, indent=2, ensure_ascii=False, sort_keys=True)

tot = sum(len(v["estilos"]) for v in fams.values())
print(f"Archivos del arsenal reconocidos por macOS: {installed_arsenal}")
print(f"Familias: {len(fams)}   Estilos PostScript: {tot}")
print(f"Colisiones de PostScript name: {len(colisiones)}")
for ps, f in list(colisiones.items())[:5]:
    print("   !", ps, "->", f)

print("\n--- LO QUE DITS PASARA A AE ---")
for fam in ["Bebas Neue", "Anton", "Inter", "Archivo", "Instrument Serif", "Unbounded"]:
    if fam in fams:
        v = fams[fam]
        st = list(v["estilos"].items())
        print(f"\n{fam}  [{v['categoria']}]  ({len(st)} estilos)")
        for k, ps in st[:5]:
            print(f"    {k:20s} -> {ps}")
        if len(st) > 5:
            print(f"    ... +{len(st)-5}")
    else:
        print(f"\n{fam}: NO RECONOCIDA POR EL SISTEMA")

faltan = [f for f in ["Bebas Neue", "Anton", "Inter", "Archivo"] if f not in fams]
print("\nFamilias clave ausentes:", faltan or "ninguna")
print("Escrito:", OUT)
