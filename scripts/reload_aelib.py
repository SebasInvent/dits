#!/usr/bin/env python3
r"""Recarga AELib dentro de After Effects SIN reiniciar la app.

El panel CEP copia el jsx al instalarse, asi que editar el repo no basta:
hay que sincronizar el archivo y volver a evaluarlo en el motor de AE.

Truco: dits_run_extendscript envuelve el script en una funcion, asi que un
`eval(src)` normal dejaria AELib como variable LOCAL y se perderia al salir.
Por eso se anexa `$.global.AELib = AELib;` al source antes de evaluarlo.
"""
import os
import shutil
import subprocess
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
from dits_client import jsx  # noqa: E402

REPO = os.path.abspath(os.path.join(AQUI, ".."))
FUENTE = os.path.join(REPO, "src", "mcp-server", "src", "extendscript", "after-effects", "main.jsx")
PANEL_REPO = os.path.join(REPO, "src", "cep-panels", "after-effects", "jsx", "main.jsx")

def _panel_vivo():
    """La carpeta de extensiones CEP cambia de sitio segun el sistema."""
    if sys.platform == "win32":
        base = os.path.join(os.environ["APPDATA"], "Adobe", "CEP", "extensions")
    else:
        base = os.path.expanduser("~/Library/Application Support/Adobe/CEP/extensions")
    return os.path.join(base, "DitsMCPBridgeAE", "jsx", "main.jsx")


PANEL_VIVO = _panel_vivo()

ESPERADAS = [
    "create_composition", "add_text_layer", "add_shape_layer", "add_solid_layer",
    "import_footage", "export_frame", "render_comp", "add_audio_layer",
    "set_audio_level", "add_scrim", "set_comp_duration", "set_layer_timing",
    # Metodologia viral (2026-07-26)
    "add_mask", "punch_zoom", "add_captions", "audit_timeline",
]

RELOAD = """
var f = new File(%s);
if (!f.exists) throw new Error("jsx no encontrado: " + f.fsName);
f.encoding = "UTF-8";
f.open("r");
var src = f.read();
f.close();
eval(src + "\\n$.global.AELib = AELib;");
var faltan = [];
var need = %s;
for (var i = 0; i < need.length; i++) {
  if (typeof $.global.AELib[need[i]] !== "function") faltan.push(need[i]);
}
// OJO: sin guiones en este retorno. Es el unico camino para reparar un
// JSON.stringify roto en caliente, y la version rota reventaba justo con "-".
"recargada|" + need.length + "|" + (faltan.length ? faltan.join(",") : "ninguna");
"""


def main():
    for destino in (PANEL_REPO, PANEL_VIVO):
        os.makedirs(os.path.dirname(destino), exist_ok=True)
        shutil.copyfile(FUENTE, destino)
    print(f"jsx sincronizado ({os.path.getsize(FUENTE)} bytes)")

    script = RELOAD % (
        '"' + PANEL_VIVO.replace("\\", "/") + '"',
        "[" + ",".join('"%s"' % f for f in ESPERADAS) + "]",
    )
    estado, total, faltan = jsx(script).split("|")
    print(f"AELib {estado} — {total} funciones verificadas")
    print("faltan:", faltan)

    refirmar_si_windows()
    return 0 if faltan == "ninguna" else 1


def refirmar_si_windows():
    """En Windows el panel va FIRMADO, y acabamos de escribir dentro de el.

    La recarga en caliente funciona igual (AE ya tiene el codigo en memoria),
    pero la firma cubre el hash de los archivos: al tocar jsx/main.jsx deja de
    cuadrar y CEP rechaza la extension en el SIGUIENTE arranque de AE, con un
    "Signature verification failed" que no tiene nada que ver con lo que se
    estaba haciendo. Se vuelve a firmar aqui para que eso no pase.
    """
    if sys.platform != "win32":
        return
    script = os.path.join(REPO, "parche-msi", "firmar_e_instalar_panel.ps1")
    if not os.path.exists(script):
        print("aviso: no encuentro firmar_e_instalar_panel.ps1 — el panel "
              "quedara sin firma valida en el proximo arranque de AE")
        return
    r = subprocess.run(
        ["powershell", "-ExecutionPolicy", "Bypass", "-File", script],
        capture_output=True, text=True)
    if r.returncode == 0:
        print("panel re-firmado (la firma sigue valida para el proximo arranque)")
    else:
        print("aviso: fallo el re-firmado:", (r.stderr or r.stdout).strip()[:200])


if __name__ == "__main__":
    sys.exit(main())
