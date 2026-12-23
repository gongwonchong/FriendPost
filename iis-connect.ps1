# IIS만으로 http://localhost 에서 이웃 새 글을 엽니다. 되돌리기: -Remove
# 화면 파일을 IIS 사이트의 FriendPost 폴더에 복사하고, 네이버 주소 세 개만 대신 받아 줍니다(ARR).
# -TestFile 은 IIS를 건드리지 않고 지정한 web.config 파일만 고쳐 보는 점검용입니다.
param([switch]$Remove, [string]$TestFile, [switch]$Elevated)
$ErrorActionPreference = 'Stop'
$RulePrefix = 'NeighborFeed-'
$VDir = 'FriendPost'
$Id = '([a-z0-9_-]{2,40})'
$Rules = @(
  @('page',  '^$', "/$VDir/index.html"),
  @('data',  '^data\.js$', "/$VDir/data.js"),
  @('rss',   "^naver/rss/$Id\.xml$", 'https://rss.blog.naver.com/{R:1}.xml'),
  @('list',  "^naver/list/$Id/(\d{1,4})$", 'https://blog.naver.com/PostTitleListAsync.naver?blogId={R:1}&viewdate=&currentPage={R:2}&categoryNo=0&parentCategoryNo=0&countPerPage=30'),
  @('count', "^naver/count/$Id/(\d{1,4})$", 'https://m.blog.naver.com/api/blogs/{R:1}/post-list?categoryNo=0&itemCount=30&page={R:2}')
)

function Edit-WebConfig([string]$File, [bool]$Delete) {
  $xml = New-Object System.Xml.XmlDocument
  if (Test-Path -LiteralPath $File) { $xml.Load($File) } else { $xml.LoadXml('<configuration/>') }
  $node = $xml.DocumentElement
  foreach ($name in 'system.webServer', 'rewrite', 'rules') {
    $next = $node.SelectSingleNode($name)
    if (-not $next) { $next = $node.AppendChild($xml.CreateElement($name)) }
    $node = $next
  }
  # 예전 버전(4780번으로 넘기던 규칙)도 이름이 같은 머리말이라 함께 지워진다
  foreach ($old in @($node.SelectNodes("rule[starts-with(@name,'$RulePrefix')]"))) { [void]$node.RemoveChild($old) }
  if (-not $Delete) {
    # 이 PC에서 localhost로 들어온 GET 요청만 처리한다. 다른 기기의 접속과 나머지 주소는 원래 IIS 그대로다.
    $last = $null
    foreach ($r in $Rules) {
      $part = $xml.CreateDocumentFragment()
      $to = [Security.SecurityElement]::Escape($r[2])
      $part.InnerXml = "<rule name=`"$RulePrefix$($r[0])`" stopProcessing=`"true`"><match url=`"$($r[1])`" /><conditions logicalGrouping=`"MatchAll`"><add input=`"{HTTP_HOST}`" pattern=`"^localhost$`" /><add input=`"{REMOTE_ADDR}`" pattern=`"^(127\.0\.0\.1|::1)$`" /><add input=`"{REQUEST_METHOD}`" pattern=`"^GET$`" /></conditions><action type=`"Rewrite`" url=`"$to`" appendQueryString=`"false`" /></rule>"
      $rule = $part.FirstChild
      if ($last) { [void]$node.InsertAfter($rule, $last) } else { [void]$node.PrependChild($rule) }
      $last = $rule
    }
  }
  $xml.Save($File)
}

# 화면 파일 두 개를 사이트 폴더 안 FriendPost에 넣거나 뺀다. 다른 파일은 건드리지 않는다.
function Set-AppFiles([string]$Root, [bool]$Delete) {
  $to = Join-Path $Root $VDir
  $page = Join-Path $to 'index.html'
  if ((Test-Path -LiteralPath $page) -and -not (Select-String -LiteralPath $page -SimpleMatch 'data.js' -Quiet)) { throw "이 앱의 것이 아닌 파일이 있습니다: $page" }
  if (-not $Delete) { New-Item -ItemType Directory -Force -Path $to | Out-Null }
  foreach ($name in 'index.html', 'data.js') {
    $target = Join-Path $to $name
    if (-not $Delete) { Copy-Item -LiteralPath (Join-Path $PSScriptRoot "public\$name") $target -Force }
    elseif (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target }
  }
  if ($Delete -and (Test-Path -LiteralPath $to) -and -not (Get-ChildItem -LiteralPath $to -Force)) { Remove-Item -LiteralPath $to }
}

# 설정 창의 업데이트 버튼이 여는 주소(friendpost-update:)를 현재 Windows 사용자에게 등록하거나 지운다.
# 주소에 붙은 내용은 넘기지 않으므로, 어디서 열든 정해진 bat 파일을 실행하는 것 말고는 할 수 없다.
function Set-UpdateLink([string]$Scheme, [string]$Bat, [bool]$Delete) {
  $key = "HKCU:\Software\Classes\$Scheme"
  if ($Delete) { if (Test-Path -LiteralPath $key) { Remove-Item -LiteralPath $key -Recurse }; return }
  New-Item -Path "$key\shell\open\command" -Force | Out-Null
  Set-Item -LiteralPath $key -Value 'URL:FriendPost update'
  New-ItemProperty -LiteralPath $key -Name 'URL Protocol' -Value '' -Force | Out-Null
  Set-Item -LiteralPath "$key\shell\open\command" -Value "`"$Bat`""
}

function Get-Page([string]$Path) {
  try { $r = Invoke-WebRequest "http://localhost$Path" -UseBasicParsing -TimeoutSec 25; $text = if ($r.Content -is [byte[]]) { [Text.Encoding]::UTF8.GetString($r.Content) } else { [string]$r.Content }; return @{ Code = [int]$r.StatusCode; Text = $text } }
  catch { $c = 0; if ($_.Exception.Response) { $c = [int]$_.Exception.Response.StatusCode }; return @{ Code = $c; Text = '' } }
}

if ($TestFile) { Set-AppFiles (Split-Path $TestFile) $Remove.IsPresent; Edit-WebConfig $TestFile $Remove.IsPresent; return }

# 관리자 창은 다른 계정일 수 있으므로, 권한을 올리기 전에 지금 사용자에게 등록한다
if (-not $Elevated) {
  try { Set-UpdateLink 'friendpost-update' (Join-Path $PSScriptRoot 'update.bat') $Remove.IsPresent }
  catch { Write-Host "업데이트 버튼을 등록하지 못했습니다: $($_.Exception.Message)" -ForegroundColor Yellow }
}

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  $argLine = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Elevated"
  if ($Remove) { $argLine += ' -Remove' }
  Start-Process powershell.exe -Verb RunAs -ArgumentList $argLine
  return
}

try {
  Import-Module WebAdministration
  $site = Get-Website | Where-Object { $_.State -eq 'Started' -and ($_.bindings.Collection | Where-Object { $_.protocol -eq 'http' -and $_.bindingInformation -match ':80:(localhost)?$' }) } | Select-Object -First 1
  if (-not $site) { throw '80번 포트를 쓰는 IIS 사이트를 찾지 못했습니다.' }
  $root = [Environment]::ExpandEnvironmentVariables($site.physicalPath)
  $file = Join-Path $root 'web.config'
  Write-Host "대상 사이트: $($site.Name) ($file)"

  $had = Test-Path -LiteralPath $file
  $backup = "$file.backup-$(Get-Date -Format yyyyMMdd-HHmmss)"
  if ($had) { Copy-Item -LiteralPath $file $backup; Write-Host "백업: $backup" }

  $proxy = @{ PSPath = 'MACHINE/WEBROOT/APPHOST'; Filter = 'system.webServer/proxy'; Name = 'enabled' }
  $flag = Join-Path $PSScriptRoot '.iis-proxy-enabled-by-app'
  if ($Remove) {
    Edit-WebConfig $file $true
    Set-AppFiles $root $true
    if (Test-Path -LiteralPath $flag) { Set-WebConfigurationProperty @proxy -Value $false; Remove-Item -LiteralPath $flag }
    Write-Host '연결을 해제했습니다.'
  } else {
    $wasOn = (Get-WebConfigurationProperty @proxy).Value
    try {
      if (-not $wasOn) { Set-WebConfigurationProperty @proxy -Value $true; Set-Content -LiteralPath $flag '1' }
      $existed = Test-Path -LiteralPath (Join-Path $root "$VDir\index.html")
      Set-AppFiles $root $false
      Edit-WebConfig $file $false
      # 실제로 열리는지 확인하고, 하나라도 안 되면 아래에서 원래대로 되돌린다
      Start-Sleep -Seconds 1
      $page = Get-Page '/'
      if ($page.Code -ne 200 -or $page.Text -notmatch 'data\.js') { throw "화면이 열리지 않습니다 (코드 $($page.Code))." }
      $data = Get-Page '/data.js'
      if ($data.Code -ne 200) { throw "data.js가 열리지 않습니다 (코드 $($data.Code))." }
      $testId = ''
      $dataFile = Join-Path $PSScriptRoot 'data.json'
      if (Test-Path -LiteralPath $dataFile) { $my = (Get-Content -LiteralPath $dataFile -Raw -Encoding UTF8 | ConvertFrom-Json).myId; if ($my) { $testId = $my } }
      if (-not $testId) { $testId = Read-Host '확인에 쓸 네이버 블로그 아이디(내 블로그)를 적어 주세요' }
      $rss = Get-Page "/naver/rss/$testId.xml"
      if ($rss.Code -ne 200 -or $rss.Text -notmatch '<rss') { throw "IIS가 네이버 글을 받아 오지 못합니다 (코드 $($rss.Code))." }
      $list = Get-Page "/naver/list/$testId/1"
      if ($list.Code -eq 200 -and $list.Text -match 'postList') { Write-Host '확인: 화면, 네이버 글, 오래된 글과 댓글 수 모두 됩니다.' }
      else { Write-Host "확인: 화면과 네이버 글은 됩니다. 오래된 글과 댓글 수는 안 됩니다 (코드 $($list.Code))." -ForegroundColor Yellow }
      Write-Host '완료: 주소창에 localhost 만 치면 됩니다.' -ForegroundColor Green
    } catch {
      if ($had) { Copy-Item -LiteralPath $backup $file -Force } elseif (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
      if (-not $existed) { Set-AppFiles $root $true }
      if (-not $wasOn) { Set-WebConfigurationProperty @proxy -Value $false; Remove-Item -LiteralPath $flag -ErrorAction SilentlyContinue }
      Write-Host '문제가 생겨 원래 설정으로 되돌렸습니다.'
      throw
    }
  }
} catch { Write-Host "실패: $($_.Exception.Message)" -ForegroundColor Red }
Read-Host '엔터를 누르면 닫힙니다'
