#!/usr/bin/env python3
"""Ensamblador de reels de Invent — de un guion declarativo a un MP4.

Un GUION es una lista de planos: clip + tramo de origen + duracion + texto.
El script corta al ritmo del carril, aplica scrim, tipografia de MARCA,
musica con ducking, exporta un frame POR CORTE para juzgarlos, y renderiza.

La identidad NUNCA se decide aqui: sale de marcas[<marca>] en el preset.
Ver _ORDEN_IDENTIDAD.

Uso:
    python3 scripts/build_reel.py --guion mi_guion.json [--marca invent] [--no-render]
"""
import argparse, json, os, shutil, subprocess, sys, time

FFPROBE = (shutil.which("ffprobe") or "ffprobe")
FFMPEG = (shutil.which("ffmpeg") or "ffmpeg")


def dur_clip(path):
    r = subprocess.run([FFPROBE, "-v", "error", "-show_entries", "format=duration",
                        "-of", "csv=p=0", path], capture_output=True, text=True)
    try:
        return float(r.stdout.strip())
    except ValueError:
        return 0.0


def brillo_medio(path, t):
    """Brillo 0..255 del frame en t. Es lo que decide cuanto scrim hace falta."""
    r = subprocess.run(
        [FFMPEG, "-v", "error", "-ss", str(t), "-i", path, "-frames:v", "1",
         "-vf", "scale=64:36,format=gray", "-f", "rawvideo", "-"],
        capture_output=True)
    d = r.stdout
    return sum(d) / len(d) if d else 128.0


def scrim_para(brillo):
    """Opacidad de scrim segun el brillo REAL del plano.

    Un scrim fijo no puede servir a un nocturno (brillo 16) y a una calle a
    mediodia (brillo 107): en el oscuro mata la imagen, en el claro no basta.
    """
    return max(10, min(58, round(8 + brillo * 0.32)))

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
from dits_client import call, jsx, hex_rgb, export_frame, cargar_criterio  # noqa: E402

REPO = os.path.abspath(os.path.join(AQUI, ".."))
PRESET = os.path.join(REPO, "assets", "presets", "invent-criterio.json")
CRIT = cargar_criterio(PRESET)


def ruta(p):
    """Resuelve rutas relativas contra la RAIZ DEL REPO.

    Leccion cara (2026-07-26): los guiones apuntaban al scratchpad de la sesion,
    que es efimero. Al reiniciarse se perdio todo el material renderizado.
    El material de produccion vive en 'media/' dentro del repo y los guiones
    lo referencian en relativo, para que sobrevivan a cualquier sesion.
    """
    if not p:
        return p
    return p if os.path.isabs(p) else os.path.normpath(os.path.join(REPO, p))


def find_comp(nombre):
    return (f'var c=null; for(var k=1;k<=app.project.numItems;k++){{'
            f'var it=app.project.item(k);'
            f'if(it instanceof CompItem && it.name=="{nombre}"){{c=it;break;}}}}')


def borrar_comp(nombre):
    jsx(f'''for(var k=app.project.numItems;k>=1;k--){{
      var it=app.project.item(k);
      if(it instanceof CompItem && it.name=="{nombre}"){{it.remove();}}}}
      "ok";''')


def importar_una_vez(path):
    """Importa el clip solo si no esta ya en el proyecto. Devuelve el nombre del item."""
    base = os.path.basename(path)
    existe = jsx(f'''
      var f=null;
      for(var k=1;k<=app.project.numItems;k++){{
        var it=app.project.item(k);
        if(it.name=="{base}" && !(it instanceof CompItem) && !(it instanceof FolderItem)){{f=it.name;break;}}
      }}
      f ? f : "NO";''')
    if existe != "NO":
        return existe
    return call("ae_import_footage", {"filePath": path})["itemName"]


def capa_desde_item(comp, item_name, layer_name, fill=True, enc_x=0.0, enc_y=0.0):
    """Anade una capa desde un item ya importado, con REENCUADRE DIRIGIDO.

    Un 16:9 metido en 9:16 pierde el 56% del ancho. Recortar por el centro a
    ciegas descentra al sujeto — o le corta la cabeza. enc_x/enc_y (-1..1)
    eligen QUE parte del original queda centrada:
      enc_x = -1  extremo izquierdo   0  centro   +1  extremo derecho
    """
    if not fill:
        return jsx(find_comp(comp) + f'''
          var src=null;
          for(var k=1;k<=app.project.numItems;k++){{
            var it=app.project.item(k);
            if(it.name=="{item_name}" && !(it instanceof CompItem)){{src=it;break;}}
          }}
          var L=c.layers.add(src); L.name="{layer_name}"; L.name;''')
    return jsx(find_comp(comp) + f'''
      var src=null;
      for(var k=1;k<=app.project.numItems;k++){{
        var it=app.project.item(k);
        if(it.name=="{item_name}" && !(it instanceof CompItem)){{src=it;break;}}
      }}
      if(!src) throw new Error("item no encontrado: {item_name}");
      var L=c.layers.add(src); L.name="{layer_name}";
      // El audio de origen (viento del dron, ruido ambiente, voces sueltas)
      // NUNCA va en la pieza final: la banda la pone la musica.
      try{{ L.audioEnabled=false; }}catch(e){{}}
      var s=Math.max(c.width/src.width, c.height/src.height)*100;
      L.property("Transform").property("Scale").setValue([s,s]);
      // margen que sobra a cada lado tras escalar a "cover"
      var sobraX=(src.width*s/100 - c.width)/2;
      var sobraY=(src.height*s/100 - c.height)/2;
      L.property("Transform").property("Position").setValue(
        [c.width/2 - ({enc_x})*sobraX, c.height/2 - ({enc_y})*sobraY]);
      L.name;''')


def construir(guion, marca_id, comp_name, render=True):
    marca = CRIT["marcas"][marca_id]
    carril = CRIT["carriles"][guion.get("carril", "A-performance")]
    TP, PAL = marca["tipografia"], marca["paleta"]
    T = carril["tipografia"]
    FONDO = CRIT["tratamiento_de_fondo"]
    ritmo = carril["ritmo"]

    planos = guion["planos"]
    dur_total = sum(p["dur"] for p in planos)
    print(f"REEL {comp_name} · carril {guion.get('carril')} · marca {marca_id}")
    print(f"  {len(planos)} planos · {dur_total:.1f}s\n")

    # VALIDACION previa. Un plano que pide un tramo inexistente no da error en AE:
    # se queda congelado en el ultimo frame y parece un plano muerto.
    print("  validando guion")
    errores = []
    STILL = (".png", ".jpg", ".jpeg", ".webp")
    for i, p in enumerate(planos, 1):
        p["clip"] = ruta(p["clip"])
        if not os.path.exists(p["clip"]):
            errores.append(f"plano {i}: no existe {p['clip']}")
            continue
        p["_still"] = p["clip"].lower().endswith(STILL)
        src, dd = p.get("src", 0), p["dur"]
        if not p["_still"]:
            d = dur_clip(p["clip"])
            if src + dd > d:
                errores.append(
                    f"plano {i}: pide {src}+{dd}={src+dd:.1f}s pero el clip dura {d:.1f}s "
                    f"({os.path.basename(p['clip'])})")
        r = ritmo["corte_min_s"], ritmo["corte_max_s"]
        if not (r[0] <= dd <= r[1]):
            print(f"    aviso plano {i}: dur {dd}s fuera del ritmo del carril {r}")
        p["_brillo"] = brillo_medio(p["clip"], 0 if p["_still"] else src + dd / 2)
        # el scrim del guion manda sobre el medido: una captura de UI puede
        # necesitar MENOS scrim del que su brillo sugiere, para no ensuciarla
        p["_scrim"] = p.get("scrim", scrim_para(p["_brillo"]))
    if errores:
        print("\n  GUION INVALIDO:")
        for e in errores:
            print("   ", e)
        raise SystemExit(1)
    print(f"    {len(planos)} planos OK\n")

    borrar_comp(comp_name)
    call("ae_create_composition", {"name": comp_name, "width": 1080, "height": 1920,
                                   "duration": round(dur_total, 2), "frameRate": 30})

    # 1) footage: importar cada clip UNA vez, luego una capa por plano
    print("  footage")
    t = 0.0
    marcas_t = []
    for i, p in enumerate(planos, 1):
        item = importar_una_vez(p["clip"])
        ln = f"BR{i:02d}"
        capa_desde_item(comp_name, item, ln,
                        enc_x=p.get('encuadre_x', 0), enc_y=p.get('encuadre_y', 0))
        # TRANSICIONES: solo donde cambia la IDEA, nunca en todos los cortes.
        # Un reel con disolvencia en cada corte se ve amateur; la transicion
        # es puntuacion, no decoracion.
        tr = p.get("transicion")
        dtr = p.get("dur_transicion", 0.55) if tr else 0
        entrada = round(t - dtr, 3) if (tr and i > 1) else round(t, 3)
        timing = {"comp": comp_name, "layer": ln,
                  "compIn": entrada, "compOut": round(t + p["dur"], 3)}
        # Un still no tiene tramo de origen: pasarle sourceStart lo descoloca.
        if not p.get("_still"):
            timing["sourceStart"] = p.get("src", 0)
        call("ae_set_layer_timing", timing)
        if tr == "dissolve" and i > 1:
            # la disolvencia se hace con opacidad sobre el solape, no con un
            # plugin: asi se controla la curva y no depende de efectos externos
            call("ae_add_keyframes", {
                "comp": comp_name, "layer": ln, "property": "Opacity",
                "keyframes": [{"time": entrada, "value": 0},
                              {"time": round(t, 3), "value": 100}]})
        # encuadre opcional: una captura de UI suele necesitar acercarse a una
        # zona concreta (el terminal, el precio) en vez de verse entera
        if p.get("escala") or p.get("pos"):
            esc = p.get("escala")
            pos = p.get("pos")
            jsx(find_comp(comp_name) + f'''
              var L=null;
              for(var i=1;i<=c.numLayers;i++){{ if(c.layer(i).name=="{ln}"){{L=c.layer(i);}} }}
              {f'L.property("Transform").property("Scale").setValue([{esc},{esc}]);' if esc else ''}
              {f'L.property("Transform").property("Position").setValue({pos});' if pos else ''}
              "ok";''')
        marcas_t.append((ln, t, t + p["dur"], p))
        t += p["dur"]
    print(f"    {len(planos)} capas de b-roll colocadas")

    # 2) scrim POR PLANO, con la opacidad que pide el brillo medido de cada uno.
    # Se crean despues del footage y antes del texto, asi quedan justo en medio.
    print("  scrim adaptativo")
    for i, (ln, t0, t1, p) in enumerate(marcas_t, 1):
        sn = f"SC{i:02d}"
        jsx(find_comp(comp_name) + f'''
          var s=c.layers.addSolid([0,0,0], "{sn}", c.width, c.height, 1);
          s.property("Transform").property("Opacity").setValue({p["_scrim"]});
          "ok";''')
        e_scrim = round(t0 - p.get("dur_transicion", 0.55), 3) if (p.get("transicion") and i > 1) else round(t0, 3)
        call("ae_set_layer_timing", {"comp": comp_name, "layer": sn,
                                     "compIn": e_scrim, "compOut": round(t1, 3)})
        if p.get("transicion") == "dissolve" and i > 1:
            call("ae_add_keyframes", {
                "comp": comp_name, "layer": sn, "property": "Opacity",
                "keyframes": [{"time": e_scrim, "value": 0},
                              {"time": round(t0, 3), "value": p["_scrim"]}]})
        print(f"    plano {i:02d}  brillo {p['_brillo']:5.1f} -> scrim {p['_scrim']:2d}%")

    # 3) elementos por plano — color pleno + stroke, obligatorio sobre footage.
    # Un plano puede llevar VARIOS elementos (un cierre de marca necesita
    # titular + regla + tagline + handle, no un solo texto).
    print("  elementos")
    stroke = FONDO["stroke_sobre_footage"]
    n_el = 0
    for i, (ln, t0, t1, p) in enumerate(marcas_t, 1):
        elementos = p.get("elementos")
        if not elementos:
            if not p.get("txt"):
                continue
            elementos = [{"tipo": p.get("tipo", "texto"), "txt": p["txt"],
                          "size": p.get("size"), "y": p.get("y", 860)}]
        for j, el in enumerate(elementos, 1):
            nombre = f"TX{i:02d}_{j}"
            if el["tipo"] == "ecg":
                # Motif de marca de Galeno: derivacion DII del ECG, con su
                # anatomia real (P redondeada, R afilada, T redondeada).
                # Vertices y tangentes portados del path SVG aprobado.
                # Trim Paths animado = el trazo se DIBUJA: ese es el movimiento.
                col = hex_rgb(PAL[el.get("color", "acento")])
                esc = el.get("escala", 34)
                dur_traz = el.get("dur_trazo", 1.4)
                jsx(find_comp(comp_name) + f'''
                  var sh=c.layers.addShape(); sh.name="{nombre}";
                  var g=sh.property("Contents").addProperty("ADBE Vector Group");
                  var ct=g.property("Contents");
                  var pg=ct.addProperty("ADBE Vector Shape - Group");
                  var s=new Shape();
                  s.vertices=[[0,700],[333,700],[408,624],[483,700],[545,700],
                              [567,729],[600,280],[637,805],[665,700],[785,700],
                              [925,566],[1050,700],[1200,700]];
                  s.inTangents=[[0,0],[0,0],[-35,0],[-52,0],[0,0],[0,0],[0,0],
                                [0,0],[0,0],[0,0],[-70,0],[-60,0],[0,0]];
                  s.outTangents=[[0,0],[52,0],[35,0],[0,0],[0,0],[0,0],[0,0],
                                 [0,0],[0,0],[80,0],[50,0],[0,0],[0,0]];
                  s.closed=false;
                  pg.property("ADBE Vector Shape").setValue(s);
                  var st=ct.addProperty("ADBE Vector Graphic - Stroke");
                  st.property("ADBE Vector Stroke Color").setValue([{col[0]},{col[1]},{col[2]},1]);
                  st.property("ADBE Vector Stroke Width").setValue({el.get("grosor", 7)});
                  st.property("ADBE Vector Stroke Line Cap").setValue(2);
                  st.property("ADBE Vector Stroke Line Join").setValue(2);
                  var tr=ct.addProperty("ADBE Vector Filter - Trim");
                  var end=tr.property("ADBE Vector Trim End");
                  end.setValueAtTime({round(t0,3)}, 0);
                  end.setValueAtTime({round(t0 + dur_traz,3)}, 100);
                  // el path nace en el origen de la capa: se centra a mano
                  var xf=sh.property("Transform");
                  xf.property("Anchor Point").setValue([600,700]);
                  xf.property("Scale").setValue([{esc},{esc}]);
                  xf.property("Position").setValue([540,{el["y"]}]);
                  "ecg";''')
            elif el["tipo"] == "regla":
                jsx(find_comp(comp_name) + f'''
                  var sh=c.layers.addShape(); sh.name="{nombre}";
                  var grp=sh.property("Contents").addProperty("ADBE Vector Group");
                  var cont=grp.property("Contents");
                  var rect=cont.addProperty("ADBE Vector Shape - Rect");
                  rect.property("ADBE Vector Rect Size").setValue([{el.get("w",120)},{el.get("h",2)}]);
                  var fl=cont.addProperty("ADBE Vector Graphic - Fill");
                  fl.property("ADBE Vector Fill Color").setValue({hex_rgb(PAL[el.get("color","acento")])+[1]});
                  sh.property("Transform").property("Position").setValue([540,{el["y"]}]);
                  "ok";''')
            else:
                es_dato = el["tipo"] == "dato"
                rol = el.get("font", "datos" if es_dato else "display")
                ps = TP["datos_bold"]["postscript"] if es_dato else TP[rol]["postscript"]
                size = el.get("size") or T["escala_px_1080x1920"][
                    "dato_gigante" if es_dato else "hook"]
                color = PAL[el.get("color", "acento" if es_dato else "texto")]
                call("ae_add_text_layer", {
                    "comp": comp_name, "name": nombre,
                    "text": el["txt"], "fontSize": size, "fontFamily": ps,
                    "fillColor": hex_rgb(color), "position": [540, el["y"]],
                    "justification": "center",
                    "tracking": el.get("tracking", T["tracking"]["hook"]),
                    "leadingRatio": T["leading_ratio"]["hook"],
                    "strokeWidth": stroke["dato"] if es_dato else stroke["hook"]})
            call("ae_set_layer_timing", {"comp": comp_name, "layer": nombre,
                                         "compIn": round(t0, 3), "compOut": round(t1, 3)})
            n_el += 1
    print(f"    {n_el} elementos colocados")

    # 4) audio con ducking
    if guion.get("musica"):
        call("ae_add_audio_layer", {"comp": comp_name, "filePath": ruta(guion["musica"]),
                                    "name": "MUSICA", "startTime": 0})
        db = carril["audio"]["musica_bajo_voz_db"]
        call("ae_set_audio_level", {"comp": comp_name, "layer": "MUSICA", "levelDb": db,
                                    "fadeInSec": 0.5, "fadeOutSec": 1.2})
        print(f"  musica {db}dB con fades")

    # 5) LOOP DE PERCEPCION: un frame por corte, no uno solo
    print("\n  percepcion — un frame por corte")
    outdir = ruta(guion.get("outdir", "media/render"))
    os.makedirs(outdir, exist_ok=True)
    frames = []
    for i, (ln, t0, t1, p) in enumerate(marcas_t, 1):
        mid = round(t0 + (t1 - t0) / 2, 2)
        # el nombre lleva la comp: si dos reels comparten outdir, se pisaban
        f = os.path.join(outdir, f"{comp_name}_corte_{i:02d}_{mid:05.2f}s.png")
        try:
            export_frame(comp_name, mid, f)
            frames.append((i, mid, f, p))
            dur = t1 - t0
            aviso = "" if ritmo["corte_min_s"] <= dur <= ritmo["corte_max_s"] else "  <- fuera de ritmo"
            print(f"    corte {i:02d}  t={mid:5.2f}s  dur={dur:.1f}s{aviso}")
        except Exception as e:
            print(f"    corte {i:02d} FALLO: {e}")

    mp4 = None
    if render:
        mp4 = os.path.join(outdir, f"{comp_name}.mp4")
        print("\n  render…")
        t0 = time.time()
        r = call("ae_render_comp", {"comp": comp_name, "outputPath": mp4,
                                    "template": "H.264 - Match Render Settings - 15/40 Mbps"},
                 timeout=1800)
        print(f"    {r.get('bytes',0)/1024/1024:.2f} MB en {time.time()-t0:.0f}s -> {mp4}")
    return frames, mp4


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--guion", required=True)
    ap.add_argument("--marca", default="invent")
    ap.add_argument("--comp", default="INVENT_REEL")
    ap.add_argument("--no-render", action="store_true")
    a = ap.parse_args()
    # encoding explicito: en Windows el default de open() es cp1252.
    g = json.load(open(a.guion, encoding="utf-8"))
    construir(g, a.marca, a.comp, render=not a.no_render)
