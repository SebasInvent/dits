# DITS en el MSI — estado

**29 de julio de 2026.** Esta carpeta está **preparada pero vacía de código**. El entorno de Windows quedó montado; falta traer `Dits by Invent` desde el Mac.

## Qué hay aquí ya

| Ruta | Qué es |
|---|---|
| `.venv\` | Python 3.12.10 con numpy, pillow y fonttools |
| `assets\fonts\*.ttf` | Space Grotesk estáticos (Light, Regular, Medium, Bold) — **instalados en el sistema**, no solo copiados |
| `assets\fonts\FONT-MAP.windows.json` | PostScript names medidos en esta máquina. **Distintos a los de macOS** |
| `parche-msi\aplicar_parche_windows.py` | Cambia las rutas de ffmpeg de Homebrew por resolución vía PATH |

## Qué falta

El código: `src\`, `scripts\`, `assets\presets\`, `assets\guiones\`, `media\`.

No está en GitHub — el repo nunca se creó (`git init` sigue pendiente en el Mac). Hay que pushearlo o traerlo por disco.

## Cuando llegue el código

```powershell
python parche-msi\aplicar_parche_windows.py            # ver qué cambiaría
python parche-msi\aplicar_parche_windows.py --aplicar  # aplicarlo

cd src\mcp-server
npm install
npm run build
cd ..\..

# copiar el panel CEP (carpeta real, no symlink)
# desde: src\cep-panels\after-effects
# hacia: %APPDATA%\Adobe\CEP\extensions\DitsMCPBridgeAE

python scripts\test_e2e.py
```

Si el frame de prueba sale con la tipografía correcta, el setup está bien.

## Ya resuelto en esta máquina

- ffmpeg + ffprobe 8.1.2 en el PATH
- `PlayerDebugMode = 1` en CSXS.10, 11 y 12
- `%APPDATA%\Adobe\CEP\extensions\` creada
- After Effects 2026 · `aerender.exe` verificado en `C:\Program Files\Adobe\Adobe After Effects 2026\Support Files\`

Detalle completo y los gotchas: nota `Invent - Setup DITS en el MSI (Windows)` en el vault.
