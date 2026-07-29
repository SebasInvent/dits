#!/usr/bin/env python3
"""FONT-MAP para Windows: familia+estilo -> nombre PostScript.

Contraparte de generar_font_map.py, que solo corre en macOS porque lee
`system_profiler`. Aqui la verdad de terreno se saca de los propios archivos
con fontTools, que es lo unico portable.

Los nombres NO coinciden entre sistemas. Medido el 2026-07-29:

    macOS   SpaceGrotesk-Light_Regular      Windows   SpaceGrotesk-Regular
    macOS   SpaceGrotesk-Light_Bold         Windows   SpaceGrotesk-Bold

El guion bajo de macOS delataba una instancia de fuente variable, que AE acepta
y luego renderiza con el peso equivocado sin avisar. Por eso el mapa marca
`variable`: si sale True, esa fuente no sirve para AE.

    python scripts\\generar_font_map_windows.py
"""
import json
import os
import sys

from fontTools.ttLib import TTFont

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ARSENAL = os.path.join(REPO, "assets", "fonts")
OUT = os.path.join(ARSENAL, "FONT-MAP.windows.json")

NAME_FAMILY = 1
NAME_SUBFAMILY = 2
NAME_FULL = 4
NAME_POSTSCRIPT = 6


def leer_nombre(font, name_id):
    for record in font["name"].names:
        if record.nameID == name_id:
            try:
                return record.toUnicode()
            except UnicodeDecodeError:
                continue
    return None


def main():
    if not os.path.isdir(ARSENAL):
        print(f"no existe {ARSENAL}")
        return 1

    mapa = {}
    variables = []
    for root, _dirs, files in os.walk(ARSENAL):
        for fn in sorted(files):
            if not fn.lower().endswith((".ttf", ".otf")):
                continue
            ruta = os.path.join(root, fn)
            font = TTFont(ruta, lazy=True)
            familia = leer_nombre(font, NAME_FAMILY)
            estilo = leer_nombre(font, NAME_SUBFAMILY)
            es_variable = "fvar" in font
            mapa[f"{familia} {estilo}"] = {
                "postscript": leer_nombre(font, NAME_POSTSCRIPT),
                "familia": familia,
                "estilo": estilo,
                "nombre_completo": leer_nombre(font, NAME_FULL),
                "archivo": os.path.relpath(ruta, ARSENAL).replace("\\", "/"),
                "variable": es_variable,
            }
            if es_variable:
                variables.append(fn)
            font.close()

    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(mapa, f, indent=2, ensure_ascii=False)
        f.write("\n")

    print(f"{len(mapa)} fuentes -> {OUT}")
    if variables:
        print("\nVARIABLES (no usar en After Effects, renderizan el master):")
        for v in variables:
            print(f"  {v}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
