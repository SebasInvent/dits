# Instala las fuentes de marca A NIVEL MAQUINA. Requiere ADMINISTRADOR.
#
# POR QUE: After Effects NO ve las fuentes instaladas solo para el usuario
# actual (%LOCALAPPDATA%\Microsoft\Windows\Fonts). Verificado en vivo el
# 2026-07-29 preguntandole a AE por app.fonts.allFonts: veia 279 fuentes y
# ninguna era Space Grotesk ni DejaVu, aunque las 6 estaban instaladas para el
# usuario. El render salio con la tipografia de fallback de Windows.
#
# La trampa es que AE NO avisa: acepta el nombre PostScript, lo devuelve
# identico si se lo preguntas, y renderiza otra fuente. Solo se ve en el pixel.
#
#   Click derecho > Ejecutar como administrador
#   o:  powershell -ExecutionPolicy Bypass -File instalar_fuentes_maquina.ps1

$ErrorActionPreference = "Stop"

$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$esAdmin = (New-Object Security.Principal.WindowsPrincipal $id).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $esAdmin) {
    Write-Host "Hay que ejecutarlo como ADMINISTRADOR." -ForegroundColor Red
    Write-Host "Click derecho sobre el archivo > Ejecutar como administrador"
    exit 1
}

$root = Split-Path -Parent $PSScriptRoot
$origen = Join-Path $root "assets\fonts"
$destino = "$env:WINDIR\Fonts"
$reg = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts"

# El nombre del registro es el que ve Windows; el archivo es el que lee AE.
$fuentes = [ordered]@{
    "SpaceGrotesk-Regular.ttf" = "Space Grotesk (TrueType)"
    "SpaceGrotesk-Bold.ttf"    = "Space Grotesk Bold (TrueType)"
    "SpaceGrotesk-Medium.ttf"  = "Space Grotesk Medium (TrueType)"
    "SpaceGrotesk-Light.ttf"   = "Space Grotesk Light (TrueType)"
    "DejaVuSansMono.ttf"       = "DejaVu Sans Mono (TrueType)"
    "DejaVuSansMono-Bold.ttf"  = "DejaVu Sans Mono Bold (TrueType)"
}

$instaladas = 0
foreach ($archivo in $fuentes.Keys) {
    $src = Join-Path $origen $archivo
    if (-not (Test-Path $src)) {
        Write-Host "  FALTA en el repo: $archivo" -ForegroundColor Yellow
        continue
    }
    Copy-Item $src (Join-Path $destino $archivo) -Force
    # A nivel maquina el valor es solo el nombre del archivo, no la ruta.
    New-ItemProperty -Path $reg -Name $fuentes[$archivo] -Value $archivo `
        -PropertyType String -Force | Out-Null
    Write-Host "  instalada: $($fuentes[$archivo])" -ForegroundColor Green
    $instaladas++
}

Write-Host "`n$instaladas fuentes instaladas a nivel maquina."

# Se quitan las copias por usuario: con las dos, Windows puede resolver a la
# equivocada y el sintoma volveria disfrazado.
$userFonts = "$env:LOCALAPPDATA\Microsoft\Windows\Fonts"
$regUser = "HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Fonts"
foreach ($archivo in $fuentes.Keys) {
    $p = Join-Path $userFonts $archivo
    if (Test-Path $p) { Remove-Item $p -Force -ErrorAction SilentlyContinue }
}
foreach ($nombre in $fuentes.Values) {
    Remove-ItemProperty -Path $regUser -Name $nombre -ErrorAction SilentlyContinue
}
Write-Host "Copias por usuario retiradas (evita que Windows resuelva a la equivocada)."

Write-Host "`nAhora REINICIA After Effects y vuelve a renderizar." -ForegroundColor Cyan
Write-Host "Comprobacion: el render debe salir en Space Grotesk, no en la fuente de sistema."
