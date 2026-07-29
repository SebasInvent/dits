"""Parche de portabilidad para correr DITS en Windows (el MSI).

Los scripts se escribieron en macOS y traen la ruta de Homebrew hardcodeada,
que en Windows no existe. Esto la cambia por una resolucion via PATH que
funciona igual en los dos sistemas.

Corre en seco por defecto: no toca nada hasta que se lo pidas.

    python parche-msi\\aplicar_parche_windows.py            # muestra que haria
    python parche-msi\\aplicar_parche_windows.py --aplicar  # lo escribe

Lo que NO toca (solo lo reporta, porque la decision no es mecanica):
  - la ruta de aerender de macOS
  - rutas absolutas /Users/... en los guiones JSON
"""

import argparse
import re
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent

# literal de macOS -> expresion portable
SUSTITUCIONES = {
    '"/opt/homebrew/bin/ffmpeg"': '(shutil.which("ffmpeg") or "ffmpeg")',
    "'/opt/homebrew/bin/ffmpeg'": '(shutil.which("ffmpeg") or "ffmpeg")',
    '"/opt/homebrew/bin/ffprobe"': '(shutil.which("ffprobe") or "ffprobe")',
    "'/opt/homebrew/bin/ffprobe'": '(shutil.which("ffprobe") or "ffprobe")',
}

# se reportan, no se tocan
SOSPECHOSOS = [
    (r"/Applications/Adobe After Effects", "ruta de aerender de macOS"),
    (r"/Users/[A-Za-z]+/", "ruta absoluta de macOS"),
    (r"/opt/homebrew/", "otra ruta de Homebrew sin regla de sustitucion"),
]

EXCLUIR_DIRS = {".venv", ".venv-dits", "node_modules", ".git", "media", "parche-msi"}


def archivos(extensiones):
    for ruta in RAIZ.rglob("*"):
        if not ruta.is_file() or ruta.suffix not in extensiones:
            continue
        if EXCLUIR_DIRS & set(ruta.relative_to(RAIZ).parts):
            continue
        yield ruta


def asegurar_import_shutil(texto):
    """Anade 'import shutil' si el archivo lo necesita y no lo tiene.

    Va despues del PRIMER import, no del ultimo: en build_reel.py las
    constantes FFMPEG/FFPROBE estan en la linea 16 y el ultimo import de
    cabecera en la 49, asi que insertar al final dejaba el import por DEBAJO
    de su uso -> NameError al importar el modulo.
    """
    if re.search(r"^\s*import\s+shutil\b", texto, re.MULTILINE):
        return texto, False

    lineas = texto.split("\n")
    destino = None
    for i, linea in enumerate(lineas):
        if re.match(r"^(import|from)\s+\w", linea):
            destino = i + 1
            break
    if destino is None:
        destino = 0
    lineas.insert(destino, "import shutil")
    return "\n".join(lineas), True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--aplicar", action="store_true", help="escribe los cambios")
    args = parser.parse_args()

    tocados = 0
    total_reemplazos = 0

    for ruta in archivos({".py"}):
        original = ruta.read_text(encoding="utf-8")
        texto = original
        reemplazos = 0

        for viejo, nuevo in SUSTITUCIONES.items():
            n = texto.count(viejo)
            if n:
                texto = texto.replace(viejo, nuevo)
                reemplazos += n

        if reemplazos:
            texto, importado = asegurar_import_shutil(texto)
            rel = ruta.relative_to(RAIZ)
            extra = " (+ import shutil)" if importado else ""
            print(f"  {rel}: {reemplazos} reemplazo(s){extra}")
            if args.aplicar:
                ruta.write_text(texto, encoding="utf-8")
            tocados += 1
            total_reemplazos += reemplazos

    if tocados:
        verbo = "Parcheados" if args.aplicar else "Se parchearian"
        print(f"\n{verbo} {tocados} archivo(s), {total_reemplazos} reemplazo(s).")
        if not args.aplicar:
            print("Vuelve a correrlo con --aplicar para escribir.")
    else:
        print("  nada que parchear (o el repo todavia no esta aqui)")

    print("\nRevisar a mano:")
    encontrados = 0
    for ruta in archivos({".py", ".json", ".js", ".ts", ".jsx", ".md"}):
        try:
            texto = ruta.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        for patron, motivo in SOSPECHOSOS:
            if re.search(patron, texto):
                print(f"  {ruta.relative_to(RAIZ)} -> {motivo}")
                encontrados += 1
                break
    if not encontrados:
        print("  nada")

    print(
        "\nEquivalente en Windows de aerender:\n"
        '  "C:\\Program Files\\Adobe\\Adobe After Effects 2026'
        '\\Support Files\\aerender.exe"'
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
