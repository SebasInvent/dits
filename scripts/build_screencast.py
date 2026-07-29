#!/usr/bin/env python3
"""Compositor de screencast — el formato del plan Build in Public.

Toma una captura de pantalla (16:9) y opcionalmente una webcam, y compone
un 9:16 con la identidad de Invent: titulo arriba, pantalla al centro,
cara en circulo abajo a la IZQUIERDA (la derecha la tapan los botones de IG).

ffmpeg hace el pre-proceso (escalado); AE hace la composicion, para que la
tipografia y el color salgan del mismo sitio que todo lo demas.

Uso:
    python3 scripts/build_screencast.py --guion assets/guiones/screencast-x.json
"""
import argparse, json, os, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
from dits_client import call, jsx, hex_rgb, export_frame, cargar_criterio  # noqa: E402
import shutil

REPO = os.path.abspath(os.path.join(AQUI, ".."))
CRIT = cargar_criterio(os.path.join(REPO, "assets", "presets", "invent-criterio.json"))
FFMPEG = (shutil.which("ffmpeg") or "ffmpeg")

W, H = 1080, 1920
ANCHO_PANTALLA = 1000      # deja 40 px de aire a cada lado
CARA = 300                 # diametro del circulo de webcam
CARA_POS = [230, 1400]     # esquina inferior IZQUIERDA, fuera de los botones de IG


def ruta(p):
    return p if os.path.isabs(p) else os.path.normpath(os.path.join(REPO, p))


def find_comp(n):
    return (f'var c=null; for(var k=1;k<=app.project.numItems;k++){{'
            f'var it=app.project.item(k);'
            f'if(it instanceof CompItem && it.name=="{n}"){{c=it;break;}}}}')


def borrar_comp(n):
    jsx(f'''for(var k=app.project.numItems;k>=1;k--){{
      var it=app.project.item(k);
      if(it instanceof CompItem && it.name=="{n}"){{it.remove();}}}}
      "ok";''')


def preparar(src, ancho, zoom, out, crop_y=None):
    """Escala la captura y aplica zoom al area activa.

    El error nº1 del contenido tecnico es la pantalla ilegible en movil:
    por eso el zoom no es opcional, es parte del formato.
    """
    src, out = ruta(src), ruta(out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    alto = int(ancho * 9 / 16)
    y = f"(ih-{alto})/2" if crop_y is None else str(int(crop_y))
    vf = f"scale=iw*{zoom}:-2,crop={ancho}:{alto}:(iw-{ancho})/2:{y}"
    cmd = [FFMPEG, "-y", "-v", "error", "-i", src, "-vf", vf]
    if out.lower().endswith(".png"):
        cmd += ["-frames:v", "1"]
    else:
        cmd += ["-an", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p"]
    subprocess.run(cmd + [out], check=True)
    return out


def importar(path):
    base = os.path.basename(path)
    hay = jsx(f'''var f=null;
      for(var k=1;k<=app.project.numItems;k++){{
        var it=app.project.item(k);
        if(it.name=="{base}" && !(it instanceof CompItem) && !(it instanceof FolderItem)){{f=it.name;break;}}
      }} f?f:"NO";''')
    return hay if hay != "NO" else call("ae_import_footage", {"filePath": path})["itemName"]


def construir(g, comp):
    M = CRIT["marcas"][g.get("marca", "invent")]
    TP, PAL = M["tipografia"], M["paleta"]
    dur = g.get("dur", 8)

    print(f"SCREENCAST {comp} · {dur}s")
    borrar_comp(comp)
    call("ae_create_composition", {"name": comp, "width": W, "height": H,
                                   "duration": dur, "frameRate": 30})
    call("ae_add_solid_layer", {"comp": comp, "name": "BG",
                                "color": hex_rgb(PAL["fondo"])})

    # 1) pantalla
    print("  pantalla")
    prep = preparar(g["pantalla"], ANCHO_PANTALLA * 2, g.get("zoom", 1.6),
                    g.get("_tmp", f"media/render/_tmp_{comp}.png"), g.get("crop_y"))
    item = importar(prep)
    print("   ", jsx(find_comp(comp) + f'''
      var src=null;
      for(var k=1;k<=app.project.numItems;k++){{
        var it=app.project.item(k);
        if(it.name=="{os.path.basename(prep)}" && !(it instanceof CompItem)){{src=it;break;}}
      }}
      if(!src) throw new Error("pantalla no importada");
      var L=c.layers.add(src); L.name="PANTALLA";
      var s={ANCHO_PANTALLA}/src.width*100;
      L.property("Transform").property("Scale").setValue([s,s]);
      L.property("Transform").property("Position").setValue([{W/2},{g.get("y_pantalla",880)}]);
      "PANTALLA "+src.width+"x"+src.height;'''))

    # 2) webcam en circulo (mascara eliptica por ExtendScript)
    if g.get("webcam"):
        print("  webcam")
        wc = importar(ruta(g["webcam"]))
        print("   ", jsx(find_comp(comp) + f'''
          var src=null;
          for(var k=1;k<=app.project.numItems;k++){{
            var it=app.project.item(k);
            if(it.name=="{os.path.basename(ruta(g["webcam"]))}" && !(it instanceof CompItem)){{src=it;break;}}
          }}
          if(!src) throw new Error("webcam no importada");
          var L=c.layers.add(src); L.name="CARA";
          var s=Math.max({CARA}/src.width, {CARA}/src.height)*100;
          L.property("Transform").property("Scale").setValue([s,s]);
          L.property("Transform").property("Position").setValue([{CARA_POS[0]},{CARA_POS[1]}]);
          var m=L.Masks.addProperty("Mask");
          // La mascara vive en el espacio SIN escalar de la capa: si la capa
          // esta al 28%, un radio de 150 se ve como 42px. Hay que compensar.
          var r={CARA/2}/(s/100);
          var k2=r*0.5523;
          var cx=src.width/2, cy=src.height/2;
          var sh=new Shape();
          sh.vertices=[[cx,cy-r],[cx+r,cy],[cx,cy+r],[cx-r,cy]];
          sh.inTangents=[[-k2,0],[0,-k2],[k2,0],[0,k2]];
          sh.outTangents=[[k2,0],[0,k2],[-k2,0],[0,-k2]];
          sh.closed=true;
          m.property("maskShape").setValue(sh);
          "CARA en circulo de {CARA}px";'''))

    # 3) titulo + lockup, con la tipografia de marca
    print("  texto")
    if g.get("titulo"):
        call("ae_add_text_layer", {
            "comp": comp, "name": "TITULO", "text": g["titulo"],
            "fontSize": g.get("size_titulo", 78),
            "fontFamily": TP["display"]["postscript"],
            "fillColor": hex_rgb(PAL["texto"]), "position": [540, g.get("y_titulo", 340)],
            "justification": "center", "tracking": -26, "leadingRatio": 1.06})
    if g.get("pie"):
        call("ae_add_text_layer", {
            "comp": comp, "name": "PIE", "text": g["pie"], "fontSize": 30,
            "fontFamily": TP["datos"]["postscript"],
            "fillColor": hex_rgb(PAL["acento"]), "position": [420, 1415],
            "justification": "left", "tracking": 140, "leadingRatio": 1.2})

    out = ruta(g.get("outdir", "media/render/screencast"))
    os.makedirs(out, exist_ok=True)
    f = os.path.join(out, f"{comp}_preview.png")
    print("  export:", export_frame(comp, min(1.0, dur / 2), f), "bytes")
    return f


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--guion", required=True)
    a = ap.parse_args()
    # encoding explicito: en Windows el default de open() es cp1252.
    g = json.load(open(a.guion, encoding="utf-8"))
    construir(g, g.get("comp", "SCREENCAST"))
