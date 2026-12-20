# Windows PowerShell 7.4+ preserves the raw RGB pipe between native processes.
# Run at the project root with g++ and Node available. Never replace existing demo files.
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion -lt [version]'7.4') { throw 'Use PowerShell 7.4 or later' }
Set-Location (Join-Path $PSScriptRoot '..')
New-Item -ItemType Directory -Force qa\demo,demo | Out-Null
g++ -O3 -ffast-math -fopenmp -std=c++17 tools\make-demo.cpp -o qa\demo\make-demo.exe
if ($LASTEXITCODE) { throw 'Compilation failed' }
function Write-LumaClip([string]$Take,[string]$Name) {
    if (Test-Path -LiteralPath $Name) { throw "Already exists: $Name" }
    .\qa\demo\make-demo.exe $Take | .\bin\ffmpeg.exe -v error -n -f rawvideo -pix_fmt rgb24 -video_size 1600x900 -framerate 24 -i - -an -vf 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p' -colorspace bt709 -color_trc bt709 -color_primaries bt709 -c:v libx264 -preset medium -crf 16 -g 24 -movflags +faststart $Name
    if ($LASTEXITCODE) { throw 'Encoding failed' }
}
Write-LumaClip day 'demo\暮色山谷.mp4'
Write-LumaClip night 'demo\星海.mp4'
node tools\make-demo-audio.cjs

