# http://localhost 를 이웃 새 글 앱(4780번)으로 연결합니다. 되돌리기: -Remove
# -TestFile 은 IIS를 건드리지 않고 지정한 web.config 파일만 고쳐 보는 점검용입니다.
param([switch]$Remove, [string]$TestFile)
$ErrorActionPreference = 'Stop'
$RuleName = 'NeighborFeed-localhost'

function Edit-WebConfig([string]$File, [bool]$Delete) {
  $xml = New-Object System.Xml.XmlDocument
  if (Test-Path -LiteralPath $File) { $xml.Load($File) } else { $xml.LoadXml('<configuration/>') }
  $node = $xml.DocumentElement
  foreach ($name in 'system.webServer', 'rewrite', 'rules') {
    $next = $node.SelectSingleNode($name)
    if (-not $next) { $next = $node.AppendChild($xml.CreateElement($name)) }
    $node = $next
  }
  $old = $node.SelectSingleNode("rule[@name='$RuleName']")
  if ($old) { [void]$node.RemoveChild($old) }
  if (-not $Delete) {
    # 이 PC에서 localhost로 들어온 요청만 넘긴다. 다른 기기의 접속은 원래 IIS 페이지로 간다.
    $part = $xml.CreateDocumentFragment()
    $part.InnerXml = @"
<rule name="$RuleName" stopProcessing="true"><match url="(.*)" /><conditions logicalGrouping="MatchAll"><add input="{HTTP_HOST}" pattern="^localhost$" /><add input="{REMOTE_ADDR}" pattern="^(127\.0\.0\.1|::1)$" /></conditions><action type="Rewrite" url="http://127.0.0.1:4780/{R:1}" /></rule>
"@
    [void]$node.PrependChild($part)
  }
  $xml.Save($File)
}

if ($TestFile) { Edit-WebConfig $TestFile $Remove.IsPresent; return }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  $argLine = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
  if ($Remove) { $argLine += ' -Remove' }
  Start-Process powershell.exe -Verb RunAs -ArgumentList $argLine
  return
}

try {
  Import-Module WebAdministration
  $site = Get-Website | Where-Object { $_.State -eq 'Started' -and ($_.bindings.Collection | Where-Object { $_.protocol -eq 'http' -and $_.bindingInformation -match ':80:(localhost)?$' }) } | Select-Object -First 1
  if (-not $site) { throw '80번 포트를 쓰는 IIS 사이트를 찾지 못했습니다.' }
  $file = Join-Path ([Environment]::ExpandEnvironmentVariables($site.physicalPath)) 'web.config'
  Write-Host "대상 사이트: $($site.Name) ($file)"

  $had = Test-Path -LiteralPath $file
  $backup = "$file.backup-$(Get-Date -Format yyyyMMdd-HHmmss)"
  if ($had) { Copy-Item -LiteralPath $file $backup; Write-Host "백업: $backup" }

  $proxy = @{ PSPath = 'MACHINE/WEBROOT/APPHOST'; Filter = 'system.webServer/proxy'; Name = 'enabled' }
  $flag = Join-Path $PSScriptRoot '.iis-proxy-enabled-by-app'
  if ($Remove) {
    Edit-WebConfig $file $true
    if (Test-Path -LiteralPath $flag) { Set-WebConfigurationProperty @proxy -Value $false; Remove-Item -LiteralPath $flag }
    Write-Host '연결을 해제했습니다.'
  } else {
    $wasOn = (Get-WebConfigurationProperty @proxy).Value
    try {
      if (-not $wasOn) { Set-WebConfigurationProperty @proxy -Value $true; Set-Content -LiteralPath $flag '1' }
      Edit-WebConfig $file $false
      # 앱이 꺼져 있으면 502가 정상이므로, 설정 오류(500)만 실패로 본다
      $code = 0
      try { $code = [int](Invoke-WebRequest http://localhost/ -UseBasicParsing -TimeoutSec 15).StatusCode }
      catch { if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode } }
      if ($code -notin 200, 502) { throw "IIS 응답이 이상합니다 (코드 $code)." }
      if ($code -eq 200) { Write-Host '완료: 주소창에 localhost 를 입력하세요.' }
      else { Write-Host '연결은 됐지만 앱이 꺼져 있습니다. start.bat을 실행한 뒤 localhost 를 여세요.' }
    } catch {
      if ($had) { Copy-Item -LiteralPath $backup $file -Force } elseif (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
      if (-not $wasOn) { Set-WebConfigurationProperty @proxy -Value $false; Remove-Item -LiteralPath $flag -ErrorAction SilentlyContinue }
      Write-Host '문제가 생겨 원래 설정으로 되돌렸습니다.'
      throw
    }
  }
} catch { Write-Host "실패: $($_.Exception.Message)" -ForegroundColor Red }
Read-Host '엔터를 누르면 닫힙니다'
