# Build completo de Dits by Invent en Windows.
# Equivalente de build-all.sh, que es bash y aqui no corre.
#
#   powershell -ExecutionPolicy Bypass -File scripts\build-all.ps1

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
Write-Host "Compilando Dits by Invent desde $root`n"

# --- 1. dependencias raiz -----------------------------------------------
Write-Host "[1/5] dependencias raiz..." -ForegroundColor Cyan
Push-Location $root
npm install
Pop-Location

# --- 2. servidor MCP ----------------------------------------------------
Write-Host "`n[2/5] servidor MCP..." -ForegroundColor Cyan
Push-Location (Join-Path $root "src\mcp-server")
npm install
npm run build
Pop-Location

# --- 3. entorno de Python ----------------------------------------------
Write-Host "`n[3/5] entorno de Python..." -ForegroundColor Cyan
$venvPy = Join-Path $root ".venv\Scripts\python.exe"
if (-not (Test-Path $venvPy)) {
    python -m venv (Join-Path $root ".venv")
}
& $venvPy -m pip install --quiet --upgrade pip
# fonttools no es opcional: el wrap mide el ancho real del texto con el.
& $venvPy -m pip install --quiet numpy pillow fonttools
Write-Host "  ok"

# --- 4. verificar paneles ----------------------------------------------
Write-Host "`n[4/5] paneles..." -ForegroundColor Cyan
$paneles = @(
    "src\cep-panels\after-effects",
    "src\cep-panels\premiere-pro",
    "src\uxp-panel\premiere-pro"
)
foreach ($p in $paneles) {
    if (Test-Path (Join-Path $root $p)) {
        Write-Host "  ok  $p"
    } else {
        Write-Host "  FALTA  $p" -ForegroundColor Red
        exit 1
    }
}

# --- 5. dependencias externas ------------------------------------------
Write-Host "`n[5/5] ffmpeg..." -ForegroundColor Cyan
if (Get-Command ffmpeg -ErrorAction SilentlyContinue) {
    Write-Host "  ok  $((Get-Command ffmpeg).Source)"
} else {
    Write-Host "  FALTA. Instalalo con:  winget install Gyan.FFmpeg" -ForegroundColor Yellow
}

Write-Host "`n=== Build listo ===`n" -ForegroundColor Green
Write-Host "Siguientes pasos, en este orden:"
Write-Host ""
Write-Host "1. Fuentes de marca A NIVEL MAQUINA (requiere admin):"
Write-Host "     parche-msi\instalar_fuentes_maquina.ps1"
Write-Host "   AE NO ve las fuentes instaladas solo para el usuario, y no avisa:"
Write-Host "   renderiza con otra tipografia en silencio."
Write-Host ""
Write-Host "2. Instalar y FIRMAR el panel:"
Write-Host "     parche-msi\firmar_e_instalar_panel.ps1"
Write-Host "   En este Windows PlayerDebugMode no basta; CEP 12 exige la firma."
Write-Host ""
Write-Host "3. Reiniciar After Effects y abrir:"
Write-Host "     Ventana > Extensiones > Dits MCP Bridge"
Write-Host ""
Write-Host "4. Comprobar el puente de punta a punta:"
Write-Host "     .venv\Scripts\python.exe scripts\test_e2e.py"
