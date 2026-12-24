# IIS에 이웃 새 글을 설치하거나 이미 설치된 곳을 새 버전으로 바꿉니다. 되돌리기: -Remove
# 필요한 것은 모두 앱 폴더 안(화면 파일과 web.config)에 두므로, 폴더 이름이나 도메인이 바뀌어도 그대로 동작합니다.
# -TestRoot 는 IIS를 건드리지 않고 지정한 폴더를 사이트 폴더로 여겨 파일만 고쳐 보는 점검용입니다.
# update.ps1은 커밋에서 꺼낸 사본의 이 파일을 실행하면서, 원래 폴더(-Root)와 그 커밋(-Commit)을 알려 줍니다.
param([switch]$Remove, [string]$TestRoot, [switch]$Elevated, [string]$Root, [ValidatePattern('^([0-9a-f]{40})?$')][string]$Commit)
$ErrorActionPreference = 'Stop'
$RulePrefix = 'NeighborFeed-'
$DefaultFolder = 'FriendPost'
if (-not $Root) { $Root = $PSScriptRoot } # 기록과 data.json이 있는 폴더
$Source = Join-Path $PSScriptRoot 'public'
# IIS에 복사할 파일. 서버 파일을 먼저, 첫 화면(index.html)을 마지막에 바꾼다. public에 파일을 더하면 여기에도 적는다.
$AppFiles = @('store.ashx', 'data.js') +
  @('main.css', 'common.js', 'feed.js', 'post.js', 'settings.js', 'qr.js', 'account.js', 'main.js' | ForEach-Object { "app\$_" }) +
  @('install.html', 'main.html', 'index.html')
$Id = '([a-z0-9_-]{2,40})'
# 앱 폴더를 기준으로 한 주소. 네이버의 정해진 공개 주소 세 개만 대신 받아 준다(ARR).
$Rules = @(
  @('rss',   "^naver/rss/$Id\.xml$", 'https://rss.blog.naver.com/{R:1}.xml'),
  @('list',  "^naver/list/$Id/(\d{1,4})$", 'https://blog.naver.com/PostTitleListAsync.naver?blogId={R:1}&viewdate=&currentPage={R:2}&categoryNo=0&parentCategoryNo=0&countPerPage=30'),
  @('count', "^naver/count/$Id/(\d{1,4})$", 'https://m.blog.naver.com/api/blogs/{R:1}/post-list?categoryNo=0&itemCount=30&page={R:2}')
)

# ---------- 파일 ----------
# 고치기 전 내용을 기억해 두었다가 문제가 생기면 모두 되돌린다
$Undo = [ordered]@{}
function Save-Undo([string]$File) {
  if ($Undo.Contains($File)) { return }
  $Undo[$File] = if (Test-Path -LiteralPath $File) { , [IO.File]::ReadAllBytes($File) } else { $null }
}
function Restore-Undo {
  foreach ($file in @($Undo.Keys)) {
    if ($null -ne $Undo[$file]) { [IO.File]::WriteAllBytes($file, $Undo[$file]) }
    elseif (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
  }
}
function Test-HasRules([string]$File) { (Test-Path -LiteralPath $File) -and (Select-String -LiteralPath $File -SimpleMatch $RulePrefix -Quiet) }

function Add-Rules([string]$File) {
  Save-Undo $File
  $xml = New-Object System.Xml.XmlDocument
  if (Test-Path -LiteralPath $File) { $xml.Load($File) } else { $xml.LoadXml('<configuration/>') }
  $node = $xml.DocumentElement
  foreach ($name in 'system.webServer', 'rewrite', 'rules') {
    $next = $node.SelectSingleNode($name)
    if (-not $next) { $next = $node.AppendChild($xml.CreateElement($name)) }
    $node = $next
  }
  foreach ($old in @($node.SelectNodes("rule[starts-with(@name,'$RulePrefix')]"))) { [void]$node.RemoveChild($old) }
  # 이 앱의 화면이 보낸 GET 요청만 받는다. 다른 웹사이트는 이 머리글을 붙여 보낼 수 없다(CORS).
  $last = $null
  foreach ($r in $Rules) {
    $part = $xml.CreateDocumentFragment()
    $to = [Security.SecurityElement]::Escape($r[2])
    $part.InnerXml = "<rule name=`"$RulePrefix$($r[0])`" stopProcessing=`"true`"><match url=`"$($r[1])`" /><conditions logicalGrouping=`"MatchAll`"><add input=`"{REQUEST_METHOD}`" pattern=`"^GET$`" /><add input=`"{HTTP_X_FRIENDPOST}`" pattern=`"^1$`" /></conditions><action type=`"Rewrite`" url=`"$to`" appendQueryString=`"false`" /></rule>"
    $rule = $part.FirstChild
    if ($last) { [void]$node.InsertAfter($rule, $last) } else { [void]$node.PrependChild($rule) }
    $last = $rule
  }
  $xml.Save($File)
}

# 이 앱의 규칙만 지운다. 다른 설정은 그대로 두고, 이 앱 때문에 생긴 빈 칸만 치운다.
function Remove-Rules([string]$File, [bool]$DeleteIfEmpty) {
  if (-not (Test-HasRules $File)) { return }
  Save-Undo $File
  $xml = New-Object System.Xml.XmlDocument
  $xml.Load($File)
  foreach ($old in @($xml.SelectNodes("//rule[starts-with(@name,'$RulePrefix')]"))) {
    $node = $old.ParentNode
    [void]$node.RemoveChild($old)
    while ($node -ne $xml.DocumentElement -and -not $node.HasChildNodes -and $node.Attributes.Count -eq 0) { $up = $node.ParentNode; [void]$up.RemoveChild($node); $node = $up }
  }
  if ($DeleteIfEmpty -and -not $xml.DocumentElement.HasChildNodes) { Remove-Item -LiteralPath $File } else { $xml.Save($File) }
}

function Install-App([string]$Dir) {
  $page = Join-Path $Dir 'index.html'
  if ((Test-Path -LiteralPath $page) -and -not (Test-App $Dir)) { throw "이 앱의 것이 아닌 파일이 있습니다: $page" }
  New-Item -ItemType Directory -Force -Path $Dir | Out-Null
  if ((Resolve-Path -LiteralPath $Dir).ProviderPath.TrimEnd('\') -ne $Source) {
    New-Item -ItemType Directory -Force -Path (Join-Path $Dir 'app') | Out-Null
    foreach ($name in $AppFiles) {
      $to = Join-Path $Dir $name
      Save-Undo $to
      Copy-Item -LiteralPath (Join-Path $Source $name) $to -Force
    }
  }
  Add-Rules (Join-Path $Dir 'web.config')
}
function Uninstall-App([string]$Dir) {
  Remove-Rules (Join-Path $Dir 'web.config') $true
  if ((Resolve-Path -LiteralPath $Dir).ProviderPath.TrimEnd('\') -eq $Source) { return }
  foreach ($name in $AppFiles + 'version.json', 'App_Data\friendpost-db.dat', 'App_Data\friendpost-accounts.json') {
    $f = Join-Path $Dir $name
    if (Test-Path -LiteralPath $f) { Save-Undo $f; Remove-Item -LiteralPath $f }
  }
  # 비었을 때만 폴더를 지운다. 다른 파일이 있으면 그대로 둔다
  foreach ($name in 'app', 'App_Data') {
    $folder = Join-Path $Dir $name
    if ((Test-Path -LiteralPath $folder) -and -not (Get-ChildItem -LiteralPath $folder -Force)) { Remove-Item -LiteralPath $folder }
  }
}

# 적용한 버전을 앱 폴더의 version.json에 남긴다. 설정 창이 보여주고, update.ps1이 새 버전과 비교한다.
# git으로 받은 폴더가 아니면 커밋 없이 적용한 시각만 남긴다.
function Get-SourceVersion {
  $ErrorActionPreference = 'SilentlyContinue'
  $v = [ordered]@{ commit = ''; date = ''; changed = $false; at = [DateTime]::UtcNow.ToString('o') }
  if ((Test-Path -LiteralPath (Join-Path $Root '.git')) -and (Get-Command git)) {
    # 관리자 창이 다른 계정이어도 이 폴더의 기록은 읽을 수 있게 한다
    $git = @('-c', "safe.directory=$($Root -replace '\\', '/')", '-C', $Root)
    if ("$(& git @git log -1 '--date=format-local:%Y-%m-%d %H:%M' '--format=%H %cd' $(if ($Commit) { $Commit } else { 'HEAD' }) 2>$null)" -match '^([0-9a-f]{40}) (.+)$') {
      $v.commit = $Matches[1]; $v.date = $Matches[2]
      $v.changed = -not $Commit -and [bool](& git @git status --porcelain --untracked-files=no -- public 2>$null)
    }
  }
  return $v
}
function Write-Version($Apps) {
  $version = Get-SourceVersion
  $json = $version | ConvertTo-Json -Compress
  foreach ($a in $Apps) { $f = Join-Path $a.Dir 'version.json'; Save-Undo $f; [IO.File]::WriteAllText($f, $json) }
  if ($version.commit) { return "$($version.commit.Substring(0, 7)) ($($version.date))" }
}

# MSSQL 접속 정보를 둘 폴더. 암호화된 비밀번호가 들어가므로 이 앱을 실행하는 IIS 계정과 관리자만 볼 수 있게 한다.
function Protect-DataFolder([string]$Dir, [string]$Pool) {
  $data = Join-Path $Dir 'App_Data'
  New-Item -ItemType Directory -Force -Path $data | Out-Null
  $p = (Get-Item "IIS:\AppPools\$Pool").processModel
  $who = switch ("$($p.identityType)") { 'ApplicationPoolIdentity' { "IIS APPPOOL\$Pool" } 'NetworkService' { '*S-1-5-20' } 'LocalService' { '*S-1-5-19' } 'LocalSystem' { '*S-1-5-18' } default { $p.userName } }
  & icacls.exe $data /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' "${who}:(OI)(CI)M" /Q | Out-Null
  if ($LASTEXITCODE -ne 0) { Write-Host "MSSQL 접속 정보를 둘 폴더를 준비하지 못했습니다. 브라우저 저장은 그대로 됩니다: $data" -ForegroundColor Yellow }
}

# ---------- 설치된 곳 찾기 ----------
function Test-App([string]$Dir) {
  $data = Join-Path $Dir 'data.js'
  (Test-Path -LiteralPath (Join-Path $Dir 'index.html')) -and (Test-Path -LiteralPath $data) -and (Select-String -LiteralPath $data -SimpleMatch "const STORE = 'friendpost'" -Quiet)
}
# 사이트 폴더 자체와 바로 아래 폴더에서 이 앱을 찾는다. 폴더 이름은 무엇이든 된다.
function Find-App($Places) {
  $seen = @{}
  foreach ($p in $Places) {
    if (-not (Test-Path -LiteralPath $p.Dir)) { continue }
    $dirs = @([pscustomobject]@{ Dir = $p.Dir.TrimEnd('\'); Path = $p.Path })
    $dirs += @(Get-ChildItem -LiteralPath $p.Dir -Directory -ErrorAction SilentlyContinue | ForEach-Object { [pscustomobject]@{ Dir = $_.FullName; Path = "$($p.Path)$($_.Name)/" } })
    foreach ($d in $dirs) {
      if ($seen[$d.Dir] -or -not (Test-App $d.Dir)) { continue }
      $seen[$d.Dir] = $true
      [pscustomobject]@{ Dir = $d.Dir; Path = $d.Path; Site = $p.Site; Pool = $p.Pool }
    }
  }
}

# ---------- 확인 ----------
function Get-Address($Site) {
  foreach ($b in $Site.bindings.Collection) {
    if ($b.protocol -ne 'http' -or $b.bindingInformation -notmatch '^(.*):(\d+):(.*)$') { continue }
    $ip = $Matches[1]; $port = $Matches[2]; $name = $Matches[3] -replace '^\*', 'www'
    if ($ip -in '', '*', '0.0.0.0', '[::]') { $ip = '127.0.0.1' }
    if (-not $name) { $name = if ($ip -eq '127.0.0.1') { 'localhost' } else { $ip } }
    if ($port -ne '80') { $name += ":$port" }
    return [pscustomobject]@{ Connect = "http://${ip}:$port"; Name = $name }
  }
}
function Get-Page($Address, [string]$Path) {
  try {
    $q = [Net.WebRequest]::Create($Address.Connect + $Path)
    $q.Host = $Address.Name; $q.Timeout = 25000; $q.AllowAutoRedirect = $false; $q.Proxy = $null
    $q.Headers.Add('X-FriendPost', '1')
    $r = $q.GetResponse()
    try { $text = (New-Object IO.StreamReader($r.GetResponseStream(), [Text.Encoding]::UTF8)).ReadToEnd(); return @{ Code = [int]$r.StatusCode; Text = $text } } finally { $r.Close() }
  } catch {
    $e = $_.Exception.GetBaseException(); $c = 0
    if ($e -is [Net.WebException] -and $e.Response) { $c = [int]$e.Response.StatusCode; $e.Response.Close() }
    return @{ Code = $c; Text = '' }
  }
}
function Confirm-App($Address, [string]$Path, [string]$BlogId) {
  $page = Get-Page $Address $Path
  if ($page.Code -in 301, 302, 307, 308, 401) { return "확인하지 못했습니다. 이 사이트가 다른 주소나 로그인으로 넘깁니다 (코드 $($page.Code))." }
  if ($page.Code -ne 200 -or $page.Text -notmatch 'data\.js') { throw "화면이 열리지 않습니다 (코드 $($page.Code))." }
  foreach ($name in $AppFiles | Where-Object { $_ -notin 'store.ashx', 'index.html' } | ForEach-Object { $_ -replace '\\', '/' }) {
    $file = Get-Page $Address "$Path$name"
    if ($file.Code -ne 200) { throw "$name 파일이 열리지 않습니다 (코드 $($file.Code))." }
  }
  $rss = Get-Page $Address "${Path}naver/rss/$BlogId.xml"
  if ($rss.Code -ne 200 -or $rss.Text -notmatch '<rss') { throw "IIS가 네이버 글을 받아 오지 못합니다 (코드 $($rss.Code))." }
  $list = Get-Page $Address "${Path}naver/list/$BlogId/1"
  if ($list.Code -eq 200 -and $list.Text -match 'postList') { return '화면, 네이버 글, 오래된 글과 댓글 수 모두 됩니다.' }
  return "화면과 네이버 글은 됩니다. 오래된 글과 댓글 수는 안 됩니다 (코드 $($list.Code))."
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

# 파일을 고치는 부분. 고친 앱 목록을 돌려준다.
function Update-Files($Places, $Default, [bool]$Delete) {
  $apps = @(Find-App $Places)
  if (-not $apps -and -not $Delete) { $apps = @($Default) }
  foreach ($a in $apps) { if ($Delete) { Uninstall-App $a.Dir } else { Install-App $a.Dir } }
  # 예전 버전이 사이트 전체 설정에 넣어 둔 규칙은 이제 필요 없다. 같은 파일의 다른 규칙은 그대로 둔다.
  foreach ($p in $Places) {
    $file = Join-Path $p.Dir 'web.config'
    if (($apps | Where-Object { $_.Dir -eq $p.Dir.TrimEnd('\') }) -or -not (Test-HasRules $file)) { continue }
    $backup = "$file.backup-$(Get-Date -Format yyyyMMdd-HHmmss)"
    Copy-Item -LiteralPath $file $backup
    Write-Host "예전 규칙 정리: $file (백업: $backup)"
    Remove-Rules $file $false
  }
  return $apps
}

if ($TestRoot) {
  $testDir = (Resolve-Path -LiteralPath $TestRoot).ProviderPath
  Update-Files @([pscustomobject]@{ Dir = $testDir; Path = '/'; Site = $null }) ([pscustomobject]@{ Dir = (Join-Path $testDir $DefaultFolder); Path = "/$DefaultFolder/"; Site = $null }) $Remove.IsPresent | ForEach-Object { if (-not $Remove) { [void](Write-Version $_) }; "$($_.Path)" }
  return
}

# 관리자 창은 다른 계정일 수 있으므로, 권한을 올리기 전에 지금 사용자에게 등록한다
if (-not $Elevated) {
  try { Set-UpdateLink 'friendpost-update' (Join-Path $Root 'update.bat') $Remove.IsPresent }
  catch { Write-Host "업데이트 버튼을 등록하지 못했습니다: $($_.Exception.Message)" -ForegroundColor Yellow }
}

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  $argLine = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Elevated -Root `"$Root`""
  if ($Commit) { $argLine += " -Commit $Commit" }
  if ($Remove) { $argLine += ' -Remove' }
  Start-Process powershell.exe -Verb RunAs -ArgumentList $argLine
  return
}

$wait = 0 # 성공하면 창을 몇 초 뒤에 닫을지. 0이면 실패한 것이라 이유를 읽을 수 있게 열어 둔다
try {
  Import-Module WebAdministration
  $sites = @(Get-Website | Where-Object { $_.State -eq 'Started' })
  $places = foreach ($s in $sites) {
    foreach ($v in @(Get-WebApplication -Site $s.Name) + @(Get-WebVirtualDirectory -Site $s.Name -Application '/')) {
      if ($v -and $v.PhysicalPath) { [pscustomobject]@{ Dir = [Environment]::ExpandEnvironmentVariables($v.PhysicalPath); Path = '/' + $v.path.Trim('/') + '/'; Site = $s; Pool = $(if ($v.applicationPool) { $v.applicationPool } else { $s.applicationPool }) } }
    }
    [pscustomobject]@{ Dir = [Environment]::ExpandEnvironmentVariables($s.physicalPath); Path = '/'; Site = $s; Pool = $s.applicationPool }
  }
  $http = @($sites | Where-Object { Get-Address $_ })
  $site = @($http | Where-Object { $_.bindings.Collection | Where-Object { $_.protocol -eq 'http' -and $_.bindingInformation -match ':80:(localhost)?$' } }) + $http | Select-Object -First 1
  if (-not $site) { throw '실행 중인 IIS 사이트를 찾지 못했습니다.' }
  $default = [pscustomobject]@{ Dir = (Join-Path ([Environment]::ExpandEnvironmentVariables($site.physicalPath)) $DefaultFolder); Path = "/$DefaultFolder/"; Site = $site; Pool = $site.applicationPool }

  $proxy = @{ PSPath = 'MACHINE/WEBROOT/APPHOST'; Filter = 'system.webServer/proxy'; Name = 'enabled' }
  $flag = Join-Path $Root '.iis-proxy-enabled-by-app'
  $applied = Join-Path $Root '.iis-applied' # 적용한 앱 폴더 목록. update.ps1이 관리자 권한 없이 비교할 때 쓴다
  $wasOn = (Get-WebConfigurationProperty @proxy).Value
  try {
    if ($Remove) {
      $apps = @(Update-Files $places $default $true)
      foreach ($a in $apps) { if ((Test-Path -LiteralPath $a.Dir) -and -not (Get-ChildItem -LiteralPath $a.Dir -Force)) { Remove-Item -LiteralPath $a.Dir } }
      if (Test-Path -LiteralPath $flag) {
        # 같은 기능을 쓰는 다른 규칙(예: Gitea)이 있으면 켜 둔다
        $others = @($places | Where-Object { $f = Join-Path $_.Dir 'web.config'; (Test-Path -LiteralPath $f) -and (Select-String -LiteralPath $f -Pattern 'type="Rewrite"\s+url="https?://' -Quiet) })
        if (-not $others) { Set-WebConfigurationProperty @proxy -Value $false }
        Remove-Item -LiteralPath $flag
      }
      if (Test-Path -LiteralPath $applied) { Remove-Item -LiteralPath $applied }
      Write-Host '해제 완료' -ForegroundColor Green
      $wait = 3
    } else {
      $blogId = ''
      $dataFile = Join-Path $Root 'data.json'
      if (Test-Path -LiteralPath $dataFile) { $my = (Get-Content -LiteralPath $dataFile -Raw -Encoding UTF8 | ConvertFrom-Json).myId; if ($my) { $blogId = $my } }
      if (-not $blogId) { $blogId = Read-Host '확인에 쓸 네이버 블로그 아이디(내 블로그)를 적어 주세요' }
      if (-not $wasOn) { Set-WebConfigurationProperty @proxy -Value $true; Set-Content -LiteralPath $flag '1' }
      $apps = @(Update-Files $places $default $false)
      $notice = $false
      foreach ($a in $apps) { Protect-DataFolder $a.Dir $a.Pool }
      if ((Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\InetStp\Components' -ErrorAction SilentlyContinue).ASPNET45 -ne 1) {
        Write-Host 'IIS의 ASP.NET 4.8 기능이 꺼져 있어 MSSQL 저장은 아직 쓸 수 없습니다. JSON으로 쓰면 필요 없습니다.' -ForegroundColor Yellow
        $notice = $true
        Write-Host '  Windows 기능 켜기/끄기 -> 인터넷 정보 서비스 -> World Wide Web 서비스 -> 응용 프로그램 개발 기능 -> ASP.NET 4.8'
      }
      Start-Sleep -Seconds 1
      # 실제로 열리는지 확인하고, 하나라도 안 되면 아래에서 원래대로 되돌린다
      foreach ($a in $apps) {
        $address = Get-Address $a.Site
        if (-not $address) { Write-Host "$($a.Dir): http 주소가 없는 사이트라 확인하지 못했습니다." -ForegroundColor Yellow; continue }
        Write-Host "http://$($address.Name)$($a.Path) - $(Confirm-App $address $a.Path $blogId)"
      }
      $now = Write-Version $apps
      [IO.File]::WriteAllLines($applied, [string[]]@($apps | ForEach-Object { $_.Dir }))
      Write-Host "패치 완료$(if ($now) { ": $now 버전이 적용되었습니다." })" -ForegroundColor Green
      $wait = if ($notice) { 15 } else { 3 }
    }
  } catch {
    Restore-Undo
    if (-not $Remove -and -not $wasOn) { Set-WebConfigurationProperty @proxy -Value $false; Remove-Item -LiteralPath $flag -ErrorAction SilentlyContinue }
    Write-Host '문제가 생겨 원래 설정으로 되돌렸습니다.'
    throw
  }
} catch { Write-Host "실패: $($_.Exception.Message)" -ForegroundColor Red }
if ($wait) { Write-Host "${wait}초 뒤 자동으로 닫힙니다."; Start-Sleep -Seconds $wait } else { [void](Read-Host '엔터를 누르면 닫힙니다') }
