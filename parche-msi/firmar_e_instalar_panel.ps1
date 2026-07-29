# Firma el panel CEP y lo instala en After Effects (Windows).
#
# POR QUE: en este equipo CEP 12 rechaza el panel sin firma aunque
# PlayerDebugMode=1 este puesto en CSXS.10/11/12 (verificado 2026-07-29:
# "ERROR Signature verification failed" en %TEMP%\CEP12-AEFT.log). Firmarlo
# con un certificado autofirmado lo resuelve y no depende del debug mode.
#
# CUANDO VOLVER A CORRERLO: cada vez que cambie algo dentro de
# src/cep-panels/after-effects (sobre todo jsx/main.jsx). Al editar un archivo
# la firma deja de cuadrar y AE vuelve a rechazar el panel en el proximo
# arranque.
#
# OJO: reload_aelib.py recarga el jsx DENTRO de AE sin reiniciar y no toca la
# firma. Este script es para que el panel siga cargando la proxima vez.
#
#   powershell -ExecutionPolicy Bypass -File parche-msi\firmar_e_instalar_panel.ps1

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$bin = Join-Path $PSScriptRoot "bin"
$exe = Join-Path $bin "ZXPSignCmd.exe"
$p12 = Join-Path $bin "dits-selfsigned.p12"
$zxp = Join-Path $bin "DitsMCPBridgeAE.zxp"
$src = Join-Path $root "src\cep-panels\after-effects"
$dst = Join-Path $env:APPDATA "Adobe\CEP\extensions\DitsMCPBridgeAE"

# Certificado de desarrollo local: no protege nada, solo satisface a CEP.
# Cualquiera puede generar uno igual. Por eso la clave esta a la vista y el
# .p12 no viaja al repo.
$pass = "dits-msi-local"

if (-not (Test-Path $exe)) {
    Write-Host "Falta ZXPSignCmd. Descargando del repo oficial de Adobe..."
    New-Item -ItemType Directory -Path $bin -Force | Out-Null
    $url = "https://raw.githubusercontent.com/Adobe-CEP/CEP-Resources/master/ZXPSignCMD/4.1.3/x64/ZXPSignCmd.exe"
    Invoke-WebRequest -Uri $url -OutFile $exe
}

if (-not (Test-Path $p12)) {
    Write-Host "Generando certificado autofirmado..."
    & $exe -selfSignedCert CO Bogota "Invent Agency" "Dits MCP Bridge" $pass $p12
    if ($LASTEXITCODE -ne 0) { throw "no se pudo crear el certificado" }
}

Write-Host "Firmando el panel..."
if (Test-Path $zxp) { Remove-Item $zxp -Force }
& $exe -sign $src $zxp $p12 $pass
if ($LASTEXITCODE -ne 0) { throw "la firma fallo" }

Write-Host "Instalando en $dst"
$tmpzip = Join-Path $env:TEMP "DitsMCPBridgeAE.zip"
Copy-Item $zxp $tmpzip -Force
if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }
Expand-Archive -Path $tmpzip -DestinationPath $dst -Force
Remove-Item $tmpzip -Force

if (Test-Path (Join-Path $dst "META-INF\signatures.xml")) {
    Write-Host "`nOK: panel firmado e instalado."
    Write-Host "Reinicia After Effects -> Ventana > Extensiones > Dits MCP Bridge"
} else {
    throw "quedo instalado sin META-INF: la firma no se aplico"
}
