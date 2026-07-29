#!/usr/bin/env python3
"""Cliente del bridge de DITS + loop de percepcion con el fix del PNG."""
import json, os, sys, time, uuid

B = os.path.expanduser("~/Documents/dits-mcp-bridge")
CMD, RES = os.path.join(B, "commands"), os.path.join(B, "results")
os.makedirs(CMD, exist_ok=True)
os.makedirs(RES, exist_ok=True)

_REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PRESET = os.path.join(_REPO, "assets", "presets", "invent-criterio.json")


def cargar_criterio(ruta=PRESET):
    """Carga el criterio aplicando los overrides de la plataforma.

    Punto de carga UNICO: usarlo siempre en vez de json.load(open(PRESET)).

    Algunas fuentes de marca no existen en los dos sistemas — Menlo es de
    macOS y no se puede instalar en Windows. Cuando un token declara
    `postscript_windows`, aqui se promueve a `postscript` al correr en
    Windows. La identidad no cambia: cambia el archivo que la sirve.

    AE falla EN SILENCIO con una fuente que no existe (cae a otra y renderiza
    igual), asi que esto no se puede dejar a que "ya se vera en el render".
    """
    with open(ruta, encoding="utf-8") as f:
        crit = json.load(f)

    if sys.platform != "win32":
        return crit

    # ojo: 'marcas' y 'tipografia' mezclan tokens (dict) con notas sueltas
    # (str), asi que hay que filtrar por tipo en los dos niveles.
    for marca in crit.get("marcas", {}).values():
        if not isinstance(marca, dict):
            continue
        tipografia = marca.get("tipografia", {})
        if not isinstance(tipografia, dict):
            continue
        for token in tipografia.values():
            if isinstance(token, dict) and token.get("postscript_windows"):
                token["postscript"] = token["postscript_windows"]
                if token.get("familia_windows"):
                    token["familia"] = token["familia_windows"]
    return crit


def call(tool, params=None, app="aftereffects", timeout=150):
    """Los comandos de ESCRITURA en AE pueden tardar >45s (medido 2026-07-25).
    Los de lectura responden en ~2s. Timeout generoso por defecto."""
    """Envia un comando al bridge y espera el resultado."""
    cid = uuid.uuid4().hex[:12]
    payload = {"id": cid, "tool": tool, "params": params or {},
               "app": app, "timestamp": int(time.time() * 1000)}
    # encoding EXPLICITO en las dos puntas del puente. En Windows el default de
    # open() es la codepage del sistema (cp1252), no UTF-8: sin esto cualquier
    # acento del copy llega roto a AE y se renderiza mal ("Como" -> "CÃ³mo").
    # ensure_ascii escapa los no-ASCII a \uXXXX, que es lo que el panel parsea
    # sin ambiguedad.
    with open(os.path.join(CMD, f"cmd_{cid}.json"), "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=True)
    rp = os.path.join(RES, f"res_{cid}.json")
    t0 = time.time()
    while time.time() - t0 < timeout:
        if os.path.exists(rp):
            for _ in range(10):
                try:
                    with open(rp, encoding="utf-8") as f:
                        r = json.load(f)
                    if not r.get("success"):
                        raise RuntimeError(f"{tool}: {r.get('error')}")
                    return r.get("data")
                except (json.JSONDecodeError, PermissionError, OSError):
                    # JSONDecodeError: el archivo existe pero aun se esta
                    # escribiendo.
                    # PermissionError/OSError: solo en Windows. Alli un archivo
                    # que el panel todavia tiene abierto NO se puede abrir para
                    # lectura (en POSIX si), asi que el mismo instante que en
                    # Mac daba un JSON a medias, aqui da un error de permisos.
                    # Es la misma carrera: se reintenta igual.
                    time.sleep(0.1)
        time.sleep(0.15)
    raise TimeoutError(f"{tool}: sin respuesta en {timeout}s")


def jsx(script):
    return call("dits_run_extendscript", {"script": script})


def hex_rgb(h):
    """#RRGGBB -> [r,g,b] en 0..1, que es lo que AE espera de verdad."""
    h = h.lstrip("#")
    return [round(int(h[i:i + 2], 16) / 255.0, 4) for i in (0, 2, 4)]


def export_frame(comp, t, out):
    """Exporta un frame y ESPERA a que el PNG este completo.

    Fix del bug detectado 2026-07-25: el bridge responde antes de terminar
    de escribir el archivo. Sin esto el juicio corre sobre una imagen truncada.
    """
    if os.path.exists(out):
        os.remove(out)
    call("ae_export_frame", {"comp": comp, "time": t, "outputPath": out})
    prev, stable, t0 = -1, 0, time.time()
    while time.time() - t0 < 30:
        if os.path.exists(out):
            size = os.path.getsize(out)
            if size == prev and size > 0:
                stable += 1
                if stable >= 2 and _png_completo(out):
                    return size
            else:
                stable = 0
            prev = size
        time.sleep(0.3)
    raise TimeoutError(f"PNG nunca se estabilizo: {out}")


def _png_completo(p):
    """Cabecera PNG valida + chunk IEND al final."""
    try:
        with open(p, "rb") as f:
            if f.read(8) != b"\x89PNG\r\n\x1a\n":
                return False
            f.seek(-8, os.SEEK_END)
            return b"IEND" in f.read(8)
    except Exception:
        return False
