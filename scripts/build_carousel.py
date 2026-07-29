#!/usr/bin/env python3
"""Builder de carruseles de Invent — 4:5 (1080x1350), un PNG por slide.

Cada slide vive en un segundo distinto de una sola comp, asi se reutiliza toda
la maquinaria del reel (set_layer_timing + export_frame) en vez de crear N comps.

La identidad sale SIEMPRE de marcas[<marca>] del preset. Ver _ORDEN_IDENTIDAD.

Uso:
    python3 scripts/build_carousel.py --guion assets/guiones/carruseles-s01.json
"""
import argparse, json, os, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
from dits_client import call, jsx, hex_rgb, export_frame, cargar_criterio  # noqa: E402
import tipografia  # noqa: E402

REPO = os.path.abspath(os.path.join(AQUI, ".."))
PRESET = os.path.join(REPO, "assets", "presets", "invent-criterio.json")
CRIT = cargar_criterio(PRESET)


def ruta(p):
    """Rutas relativas contra la raiz del repo (ver build_reel.ruta)."""
    return p if os.path.isabs(p) else os.path.normpath(os.path.join(REPO, p))

W, H = 1080, 1350
MARGEN = 96
# El texto arranca en MARGEN y tiene que morir antes del margen opuesto.
ANCHO_UTIL = W - 2 * MARGEN
# Tracking del display, en milesimas de em (como lo cuenta AE). Se declara
# aqui porque el wrap tiene que medir con el MISMO valor con el que se compone:
# si no coinciden, la medicion miente.
TRACKING_DISPLAY = -28


def find_comp(n):
    return (f'var c=null; for(var k=1;k<=app.project.numItems;k++){{'
            f'var it=app.project.item(k);'
            f'if(it instanceof CompItem && it.name=="{n}"){{c=it;break;}}}}')


def borrar_comp(n):
    jsx(f'''for(var k=app.project.numItems;k>=1;k--){{
      var it=app.project.item(k);
      if(it instanceof CompItem && it.name=="{n}"){{it.remove();}}}}
      "ok";''')


def envolver(texto, ps_name, size, tracking):
    """Wrap por ANCHO REAL. AE no ajusta solo: si no se parte, se sale.

    Antes se cortaba contando caracteres, y como no todos miden igual salian
    lineas pegadas al borde y viudas (una palabra sola en la ultima linea).
    Ahora se mide con las metricas de la fuente. El salto es un "\\n" real:
    escapado imprimiria los dos caracteres literales dentro de AE.
    """
    return tipografia.envolver(texto, ps_name, size, ANCHO_UTIL, tracking)


def texto(comp, nombre, txt, ps, size, color, y, tracking, leading, t0, t1):
    r = call("ae_add_text_layer", {
        "comp": comp, "name": nombre, "text": txt, "fontSize": size,
        "fontFamily": ps, "fillColor": hex_rgb(color),
        "position": [MARGEN, y], "justification": "left",
        "tracking": tracking, "leadingRatio": leading})
    call("ae_set_layer_timing", {"comp": comp, "layer": nombre,
                                 "compIn": t0, "compOut": t1})
    return r


def regla(comp, nombre, y, color, w, t0, t1, h=3):
    rr = hex_rgb(color)
    jsx(find_comp(comp) + f'''
      var sh=c.layers.addShape(); sh.name="{nombre}";
      var g=sh.property("Contents").addProperty("ADBE Vector Group");
      var ct=g.property("Contents");
      var rect=ct.addProperty("ADBE Vector Shape - Rect");
      rect.property("ADBE Vector Rect Size").setValue([{w},{h}]);
      var fl=ct.addProperty("ADBE Vector Graphic - Fill");
      fl.property("ADBE Vector Fill Color").setValue([{rr[0]},{rr[1]},{rr[2]},1]);
      sh.property("Transform").property("Position").setValue([{MARGEN + w/2},{y}]);
      "ok";''')
    call("ae_set_layer_timing", {"comp": comp, "layer": nombre,
                                 "compIn": t0, "compOut": t1})


def construir(car, marca_id, comp_name, outdir):
    M = CRIT["marcas"][marca_id]
    TP, PAL = M["tipografia"], M["paleta"]
    slides = car["slides"]
    n = len(slides)

    print(f"\n=== {comp_name} · {n} slides ===")
    print(f"  {car['titulo']}")
    borrar_comp(comp_name)
    call("ae_create_composition", {"name": comp_name, "width": W, "height": H,
                                   "duration": n, "frameRate": 1})
    call("ae_add_solid_layer", {"comp": comp_name, "name": "BG",
                                "color": hex_rgb(PAL["fondo"])})

    for i, s in enumerate(slides):
        t0, t1 = float(i), float(i + 1)
        portada = (i == 0)
        cierre = (i == n - 1)

        # contador: dice donde estas en la serie. Informacion, no adorno.
        texto(comp_name, f"N{i}", f"{i+1:02d} / {n:02d}", TP["datos"]["postscript"],
              26, PAL["acento"] if portada else PAL["texto_dim"], 190, 200, 1.2, t0, t1)

        if portada:
            size, y = 104, 660
        elif cierre:
            size, y = 88, 700
        else:
            size, y = 82, 700

        cuerpo = envolver(s, TP["display"]["postscript"], size, TRACKING_DISPLAY)
        lineas = cuerpo.count("\n") + 1
        interlinea = size * 1.06
        # el ancla es la BASELINE de la primera linea y el bloque crece hacia
        # abajo: se sube medio bloque para que quede centrado de verdad
        y_ini = y - (lineas - 1) * interlinea * 0.5

        texto(comp_name, f"T{i}", cuerpo, TP["display"]["postscript"],
              size, PAL["texto"], y_ini, TRACKING_DISPLAY, 1.06, t0, t1)

        # la regla marca el cambio de registro: solo portada y cierre.
        # se coloca DEBAJO del bloque real, no a una distancia fija del ancla
        if portada or cierre:
            y_regla = y_ini + (lineas - 1) * interlinea + 76
            regla(comp_name, f"R{i}", y_regla, PAL["acento"], 120, t0, t1)

        texto(comp_name, f"M{i}", "@inventagencyco" if cierre else "INVENT",
              TP["datos"]["postscript"], 24,
              PAL["acento"] if cierre else PAL["texto_dim"], 1215, 160, 1.2, t0, t1)

    os.makedirs(outdir, exist_ok=True)
    salidas = []
    for i in range(n):
        f = os.path.join(outdir, f"{comp_name}_{i+1:02d}.png")
        export_frame(comp_name, i + 0.5, f)
        salidas.append(f)
        print(f"    slide {i+1:02d}  {slides[i][:52]}")
    return salidas


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--guion", required=True)
    ap.add_argument("--marca", default="invent")
    ap.add_argument("--solo", type=int, help="indice del carrusel (1..N)")
    a = ap.parse_args()
    # encoding explicito: en Windows el default de open() es cp1252 y los
    # acentos del guion se leerian mal ("Como" -> "CÃ³mo") hasta el render.
    g = json.load(open(a.guion, encoding="utf-8"))
    outdir = ruta(g["outdir"])
    cars = g["carruseles"]
    if a.solo:
        cars = [cars[a.solo - 1]]
    for c in cars:
        construir(c, a.marca, c["comp"], outdir)
    print("\nlisto")
