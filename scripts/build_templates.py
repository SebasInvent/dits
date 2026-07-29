#!/usr/bin/env python3
"""Builder de las plantillas de Invent — reproducible e idempotente.

Construye INVENT_TPL_A_PERFORMANCE e INVENT_TPL_B_SIGNATURE en el proyecto de AE
abierto, leyendo TODO de assets/presets/invent-criterio.json.

Por que un builder y no un .aep:
  - la identidad vive en un solo sitio (el preset). Cambia el token -> cambian
    las plantillas. Un .aep congela la identidad en un binario que nadie audita.
  - versionable en git y diffeable.
  - reconstruible en cualquier proyecto, sin arrastrar el trabajo de otro cliente.

ORDEN DE IDENTIDAD: la tipografia y el color salen SIEMPRE de marcas[<marca>].
Este script no decide identidad. Ver _ORDEN_IDENTIDAD en el preset.

Uso:
    python3 scripts/build_templates.py [--marca invent] [--solo A|B]
"""
import argparse, json, os, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
from dits_client import call, jsx, hex_rgb, export_frame, cargar_criterio  # noqa: E402

PRESET = os.path.join(AQUI, "..", "assets", "presets", "invent-criterio.json")
CRIT = cargar_criterio(PRESET)


def find_comp(nombre):
    return (f'var c=null; for(var k=1;k<=app.project.numItems;k++){{'
            f'var it=app.project.item(k);'
            f'if(it instanceof CompItem && it.name=="{nombre}"){{c=it;break;}}}}')


def rgb(h):
    r = hex_rgb(h)
    return f"[{r[0]},{r[1]},{r[2]}]"


def borrar_comp(nombre):
    jsx(f'''for(var k=app.project.numItems;k>=1;k--){{
      var it=app.project.item(k);
      if(it instanceof CompItem && it.name=="{nombre}"){{it.remove();}}}}
      "ok";''')


def texto(comp, nombre, txt, ps, size, color, y, tracking, leading_ratio,
          justif="center", stroke_px=0):
    """Crea una capa de texto con tipografia fina (el tool no expone tracking/leading)."""
    r = call("ae_add_text_layer", {
        "comp": comp, "text": txt, "fontSize": size, "fontFamily": ps,
        "fillColor": hex_rgb(color), "position": [540, y], "justification": justif})
    idx = r["layerIndex"]
    extra = ""
    if stroke_px:
        extra = (f'td.applyStroke=true; td.strokeColor=[0,0,0];'
                 f'td.strokeWidth={stroke_px}; td.strokeOverFill=false;')
    jsx(find_comp(comp) + f'''
      var L=c.layer({idx}); L.name="{nombre}";
      var tp=L.property("Source Text"); var td=tp.value;
      td.tracking={tracking}; td.leading={round(size*leading_ratio,1)}; {extra}
      tp.setValue(td); "ok";''')
    return idx


def poner_broll(comp, nombre_item, escala=177.8, start=0.0):
    """Coloca footage ya importado y lo escala para llenar 9:16.

    OJO: ae_import_footage devuelve el item equivocado (ver operacion_dits en el
    preset). Importar con jsx y usar el retorno de importFile().
    """
    return jsx(find_comp(comp) + f'''
      var src=null;
      for(var k=1;k<=app.project.numItems;k++){{
        var it=app.project.item(k);
        if(it.name=="{nombre_item}" && !(it instanceof CompItem)){{src=it;break;}}
      }}
      if(!src) throw new Error("footage no encontrado: {nombre_item}");
      var L=c.layers.add(src); L.name="BROLL";
      L.property("Transform").property("Scale").setValue([{escala},{escala}]);
      L.property("Transform").property("Position").setValue([540,960]);
      L.startTime={start};
      "BROLL "+src.width+"x"+src.height;''')


def scrim(comp, opacidad):
    """Solid negro entre el footage y el texto. OBLIGATORIO con footage.

    TRAMPA: los indices de capa se corren al insertar (addSolid entra en el
    indice 1). Hay que guardar la REFERENCIA al objeto, nunca el indice; si no,
    el scrim acaba encima del titular y lo deja gris.
    """
    return jsx(find_comp(comp) + f'''
      var broll=null;
      for(var i=1;i<=c.numLayers;i++){{ if(c.layer(i).name=="BROLL"){{ broll=c.layer(i); }} }}
      if(!broll) throw new Error("no hay BROLL: el scrim solo aplica sobre footage");
      for(var i=c.numLayers;i>=1;i--){{ if(c.layer(i).name=="INVENT_SCRIM"){{ c.layer(i).remove(); }} }}
      var s=c.layers.addSolid([0,0,0], "INVENT_SCRIM", c.width, c.height, 1);
      s.property("Transform").property("Opacity").setValue({opacidad});
      s.moveBefore(broll);
      var o=[]; for(var i=1;i<=c.numLayers;i++){{o.push(c.layer(i).name);}}
      o.join(" > ");''')


def regla(comp, nombre, y, color, w=96, h=2):
    """Shape via escape hatch: ae_add_shape_layer esta roto (ver operacion_dits)."""
    r = hex_rgb(color)
    jsx(find_comp(comp) + f'''
      var sh=c.layers.addShape(); sh.name="{nombre}";
      var grp=sh.property("Contents").addProperty("ADBE Vector Group");
      var cont=grp.property("Contents");
      var rect=cont.addProperty("ADBE Vector Shape - Rect");
      rect.property("ADBE Vector Rect Size").setValue([{w},{h}]);
      var fill=cont.addProperty("ADBE Vector Graphic - Fill");
      fill.property("ADBE Vector Fill Color").setValue([{r[0]},{r[1]},{r[2]},1]);
      sh.property("Transform").property("Position").setValue([540,{y}]);
      "ok";''')


def construir(carril, marca_id):
    marca = CRIT["marcas"][marca_id]
    C = CRIT["carriles"][carril]
    TP, PAL = marca["tipografia"], marca["paleta"]
    T = C["tipografia"]
    ESC, TRK, LEAD = T["escala_px_1080x1920"], T["tracking"], T["leading_ratio"]
    stroke = T.get("stroke_px", 0)

    nombre = "INVENT_TPL_A_PERFORMANCE" if carril.startswith("A") else "INVENT_TPL_B_SIGNATURE"
    print(f"\n=== {nombre}  (marca: {marca_id}) ===")
    print(f"  display {TP['display']['postscript']} · cuerpo {TP['cuerpo']['postscript']} · datos {TP['datos']['postscript']}")

    borrar_comp(nombre)
    call("ae_create_composition", {"name": nombre, "width": 1080, "height": 1920,
                                   "duration": 10, "frameRate": 30})
    call("ae_add_solid_layer", {"comp": nombre, "name": "BG", "color": hex_rgb(PAL["fondo"])})

    if carril.startswith("A"):
        # PERFORMANCE: densidad alta, escala agresiva, un dato que grita. 7 palabras max.
        texto(nombre, "HOOK", "TU CONTENIDO\nNO VENDE", TP["display"]["postscript"],
              130, PAL["texto"], 620, TRK["hook"], LEAD["hook"], stroke_px=stroke)
        texto(nombre, "DATO", "+300%", TP["datos_bold"]["postscript"],
              190, PAL["acento"], 980, TRK["titulo"], 1.0)
        texto(nombre, "SUB", "30 DIAS", TP["cuerpo"]["postscript"],
              44, PAL["texto_dim"], 1140, 200, LEAD["cuerpo"])
    else:
        # SIGNATURE: contencion, aire, un acento. 5 palabras max.
        texto(nombre, "KICKER", "ESTUDIO DE PRODUCTO", TP["cuerpo"]["postscript"],
              24, PAL["texto_dim"], 690, TRK.get("kicker", 420), LEAD["cuerpo"])
        regla(nombre, "REGLA", 745, PAL["acento"])
        texto(nombre, "TITULO", "INVENT", TP["display"]["postscript"],
              ESC["hook"], PAL["texto"], 850, TRK["hook"], LEAD["hook"])
        texto(nombre, "META", "BOGOTA", TP["datos"]["postscript"],
              22, PAL["acento"], 1400, 200, 1.2)

    out = os.path.join(AQUI, "..", "assets", "presets", f"preview_{nombre}.png")
    out = os.path.abspath(out)
    print(f"  export -> {export_frame(nombre, 2.0, out)} bytes")
    print(f"  {out}")
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--marca", default="invent", choices=list(CRIT["marcas"].keys()))
    ap.add_argument("--solo", choices=["A", "B"])
    a = ap.parse_args()

    print("ORDEN DE IDENTIDAD activa — tokens de marcas." + a.marca)
    if a.solo != "B":
        construir("A-performance", a.marca)
    if a.solo != "A":
        construir("B-signature", a.marca)
