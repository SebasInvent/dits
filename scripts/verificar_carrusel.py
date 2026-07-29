#!/usr/bin/env python3
"""Revisa un guion de carrusel ANTES de renderizar. No abre After Effects.

Comprueba lo que si se puede medir sin mirar:
  - que ninguna linea se pase del ancho util
  - que no queden viudas (una palabra corta sola en la ultima linea)
  - que el bloque no se coma la zona de la regla ni la firma
  - que el copy no lleve voseo (regla dura de la voz de Invent)

NO sustituye mirar los PNG: un texto puede caber, no tener viudas y aun asi
estar mal. Esto solo atrapa lo mecanico, para que el ojo se gaste en lo demas.

    python scripts/verificar_carrusel.py --guion assets/guiones/carruseles-bip-s01.json
"""
import argparse
import json
import os
import re
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
import tipografia  # noqa: E402
from dits_client import cargar_criterio  # noqa: E402

REPO = os.path.abspath(os.path.join(AQUI, ".."))
PRESET = os.path.join(REPO, "assets", "presets", "invent-criterio.json")

W, H = 1080, 1350
MARGEN = 96
ANCHO_UTIL = W - 2 * MARGEN
TRACKING = -28
Y_FIRMA = 1215

# Formas de voseo. Solo las acentuadas propias del voseo: un patron generico
# tipo \w+(as|es)\b marcaria palabras legitimas (mas, ademas, despues, pais).
VOSEO = re.compile(
    r"\b(vos|sos|contanos|escribinos|contactanos|entrás|ganás|tenés|querés|"
    r"podés|hacés|sabés|vendés|usás|decidís|construís|liderás|escalás|"
    r"conocés|necesitás|aplicá|sumate|registrate|probá|mirá|elegí|pedí|"
    r"mandá|dejá|creá|agendá|cotizá)\b", re.IGNORECASE)


def revisar(car, ps_display):
    slides = car["slides"]
    n = len(slides)
    problemas = []

    for i, s in enumerate(slides):
        portada, cierre = (i == 0), (i == n - 1)
        size = 104 if portada else (88 if cierre else 82)
        y = 660 if portada else 700

        envuelto = tipografia.envolver(s, ps_display, size, ANCHO_UTIL, TRACKING)
        lineas = envuelto.split("\n")
        etiqueta = f"{car['comp']}_{i+1:02d}"

        for linea in lineas:
            ancho = tipografia.ancho(linea, ps_display, size, TRACKING)
            if ancho > ANCHO_UTIL:
                problemas.append(
                    f"{etiqueta}: linea de {ancho:.0f}px sobre {ANCHO_UTIL} -> |{linea}|")

        ultima = lineas[-1].split()
        if len(lineas) >= 2 and len(ultima) == 1 and len(ultima[0]) <= 4:
            problemas.append(f"{etiqueta}: viuda '{ultima[0]}' en la ultima linea")

        # el bloque crece hacia abajo desde y_ini; que no invada la firma
        interlinea = size * 1.06
        y_ini = y - (len(lineas) - 1) * interlinea * 0.5
        y_fin = y_ini + (len(lineas) - 1) * interlinea
        margen_regla = 76 if (portada or cierre) else 0
        if y_fin + margen_regla > Y_FIRMA - 60:
            problemas.append(
                f"{etiqueta}: el bloque baja hasta y={y_fin + margen_regla:.0f} "
                f"y pisa la firma (y={Y_FIRMA})")

        if VOSEO.search(s):
            problemas.append(f"{etiqueta}: VOSEO -> |{s}|")

    return problemas


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--guion", required=True)
    ap.add_argument("--marca", default="invent")
    a = ap.parse_args()

    crit = cargar_criterio(PRESET)
    ps_display = crit["marcas"][a.marca]["tipografia"]["display"]["postscript"]

    with open(a.guion, encoding="utf-8") as f:
        g = json.load(f)

    total = 0
    todos = []
    for car in g["carruseles"]:
        problemas = revisar(car, ps_display)
        total += len(car["slides"])
        estado = f"{len(problemas)} problema(s)" if problemas else "OK"
        print(f"  {car['comp']:16s} {len(car['slides']):2d} slides  {estado}")
        todos += problemas

    print(f"\n{total} slides revisados con {ps_display}")
    if todos:
        print(f"\n{len(todos)} problema(s):")
        for p in todos:
            print(f"  - {p}")
        return 1
    print("sin problemas mecanicos. Ahora hay que MIRAR los PNG.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
