#!/usr/bin/env python3
"""SSIM entre dos imagenes (ffmpeg). Para el check de LOOP de dits_audit_retention.

Un reel que engancha suele CERRAR donde abrio: el ultimo plano enlaza con el
primero y el ojo vuelve a empezar. Comparamos el primer y el ultimo frame; un
SSIM alto => el loop cierra visualmente.

Uso: python frame_ssim.py <imgA.png> <imgB.png>
Salida: JSON {"ssim": 0..1}  (o {"ssim": null, "error": ...})
"""
import json
import re
import subprocess
import sys


def main():
    if len(sys.argv) < 3:
        print(json.dumps({"ssim": None, "error": "faltan rutas"}))
        return 1
    a, b = sys.argv[1], sys.argv[2]
    # ffmpeg imprime la metrica SSIM en stderr: "... All:0.98765 (...)"
    cmd = ["ffmpeg", "-v", "info", "-i", a, "-i", b,
           "-lavfi", "ssim", "-f", "null", "-"]
    try:
        p = subprocess.run(cmd, capture_output=True, text=True)
        m = re.search(r"All:([0-9.]+)", p.stderr)
        if m:
            print(json.dumps({"ssim": round(float(m.group(1)), 4)}))
            return 0
        print(json.dumps({"ssim": None, "error": "sin metrica SSIM (dimensiones distintas?)"}))
        return 0
    except Exception as e:  # noqa: BLE001
        print(json.dumps({"ssim": None, "error": str(e)[:200]}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
