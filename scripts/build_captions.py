#!/usr/bin/env python3
"""End-to-end de subtitulos: voz -> transcripcion -> capas de texto en AE.

Conveniencia para correr a mano el pipeline completo (el tool MCP ae_add_captions
hace lo mismo desde el LLM). Resuelve la IDENTIDAD desde marcas[<marca>] del
criterio: la tipografia y el color NO se inventan.

Uso:
  python build_captions.py --comp "MiReel" --audio voz.wav --marca invent
  python build_captions.py --comp "MiReel" --audio voz.wav --marca invent --mode word --font SpaceGrotesk-Bold
"""
import argparse
import json
import os
import subprocess
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
from dits_client import call, hex_rgb, cargar_criterio  # noqa: E402

REPO = os.path.abspath(os.path.join(AQUI, ".."))
CRITERIO = os.path.join(REPO, "assets", "presets", "invent-criterio.json")
# el venv de faster-whisper cuelga de bin/ en POSIX y de Scripts/ en Windows
if sys.platform == "win32":
    VENV_PY = os.path.join(REPO, ".venv-dits", "Scripts", "python.exe")
else:
    VENV_PY = os.path.join(REPO, ".venv-dits", "bin", "python")


def resolver_marca(marca):
    """Devuelve (postscript, texto_rgb, acento_rgb) desde el criterio.

    La estructura de 'tipografia' varia por marca; se intenta el display en
    postscript y se cae a un default seguro con aviso.
    """
    crit = cargar_criterio(CRITERIO)
    m = crit.get("marcas", {}).get(marca)
    if not m:
        raise SystemExit(f"marca desconocida '{marca}'. Opciones: {list(crit.get('marcas', {}))}")
    tipo = m.get("tipografia", {})
    display = tipo.get("display", {})
    ps = display.get("postscript") if isinstance(display, dict) else None
    if not ps:
        ps = "SpaceGrotesk-Bold"
        sys.stderr.write(f"[aviso] {marca}.tipografia.display sin postscript; uso {ps}. "
                         f"Pasa --font con el PS name correcto de la marca.\n")
    pal = m.get("paleta", {})
    texto = hex_rgb(pal.get("texto", "#FFFFFF"))
    acento = hex_rgb(pal.get("acento", "#00D4FF"))
    return ps, texto, acento


def transcribir(audio, max_words, model, lang):
    py = VENV_PY if os.path.exists(VENV_PY) else sys.executable
    args = [py, os.path.join(AQUI, "transcribe.py"), audio,
            "--max-words", str(max_words), "--model", model]
    if lang:
        args += ["--lang", lang]
    out = subprocess.run(args, capture_output=True, text=True, check=True).stdout
    data = json.loads(out)
    if "error" in data:
        raise SystemExit("transcribe: " + data["error"])
    return data["cues"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--comp", required=True)
    ap.add_argument("--audio", required=True)
    ap.add_argument("--marca", default="invent")
    ap.add_argument("--font", default=None, help="override del PS name")
    ap.add_argument("--font-size", type=int, default=76)
    ap.add_argument("--mode", choices=["word", "phrase"], default=None)
    ap.add_argument("--max-words", type=int, default=3)
    ap.add_argument("--model", default="base")
    ap.add_argument("--lang", default=None)
    a = ap.parse_args()

    ps, texto, acento = resolver_marca(a.marca)
    if a.font:
        ps = a.font
    cues = transcribir(a.audio, a.max_words, a.model, a.lang)
    if not cues:
        raise SystemExit("transcripcion vacia (sin voz detectada?)")

    params = {
        "comp": a.comp, "cues": cues,
        "fontFamily": ps, "fontSize": a.font_size,
        "textColor": texto, "accentColor": acento,
    }
    if a.mode:
        params["mode"] = a.mode
    res = call("ae_add_captions", params)
    print(json.dumps({"marca": a.marca, "font": ps, "cues": len(cues), "resultado": res},
                     ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
