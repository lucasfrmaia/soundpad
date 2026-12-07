$ErrorActionPreference = "Stop"

$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
if (-not (Test-Path $vswhere)) {
    throw "vswhere.exe not found. Please install Visual Studio C++ Build Tools."
}

$vsPath = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vsPath) {
    $vsPath = & $vswhere -latest -products * -property installationPath
}
$vcvars = Join-Path $vsPath "VC\Auxiliary\Build\vcvars64.bat"
if (-not (Test-Path $vcvars)) {
    throw "vcvars64.bat not found at $vcvars"
}

$apoDir = $PSScriptRoot
$outDir = Join-Path (Split-Path $apoDir -Parent) "resources\bin"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$srcFile = Join-Path $apoDir "vortex_capture_apo.cpp"
$defFile = Join-Path $apoDir "vortex_capture_apo.def"
$outDll  = Join-Path $outDir "vortex_capture_apo.dll"
$objFile = Join-Path $apoDir "vortex_capture_apo.obj"

$cmd = "`"$vcvars`" && cl.exe /nologo /O2 /MT /EHsc /W3 /LD `"$srcFile`" /Fo`"$objFile`" /Fe`"$outDll`" /link /DEF:`"$defFile`" ole32.lib advapi32.lib uuid.lib"
cmd.exe /c $cmd
if ($LASTEXITCODE -ne 0) {
    throw "cl.exe failed with exit code $LASTEXITCODE"
}

# Clean temporary build artifacts
Remove-Item -Force -ErrorAction SilentlyContinue $objFile, (Join-Path $outDir "vortex_capture_apo.lib"), (Join-Path $outDir "vortex_capture_apo.exp")

$info = Get-Item $outDll
Write-Host "Built $outDll ($($info.Length) bytes)"
