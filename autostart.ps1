# Windows 로그인 때 앱을 창 없이 켜도록 등록합니다. 해제: -Remove
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$link = Join-Path ([Environment]::GetFolderPath('Startup')) 'NeighborFeed.lnk'
$server = Join-Path $PSScriptRoot 'server.js'
if ($Remove) {
  if (Test-Path -LiteralPath $link) { Remove-Item -LiteralPath $link }
  # 이 폴더의 앱을 자동 실행으로 켠 것만 끈다
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($server) -and $_.CommandLine.Contains('--background') } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  Write-Host '자동 실행을 해제했습니다.'
  return
}
$vbs = Join-Path $PSScriptRoot 'run-hidden.vbs'
$s = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
$s.TargetPath = Join-Path $env:windir 'System32\wscript.exe'
$s.Arguments = "`"$vbs`""
$s.WorkingDirectory = $PSScriptRoot
$s.Save()
$running = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($server) -and $_.CommandLine.Contains('--background') }
if (-not $running) { Start-Process -FilePath $s.TargetPath -ArgumentList $s.Arguments }
Write-Host "자동 실행을 등록했습니다: $link"
Write-Host '이제 주소창에 localhost 만 치면 됩니다.'
