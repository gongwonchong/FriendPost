# 어느 주소에 설치할지 묻습니다. iis-connect.ps1이 불러 쓰며, 여기서는 묻고 확인할 뿐 아무것도 바꾸지 않습니다.
# 주소는 두 가지입니다.
#   localhost/이름: 이미 있는 IIS 사이트 아래의 폴더
#   이름.localhost, localhost:포트, 내 도메인: 이 앱만 여는 전용 주소. IIS 사이트는 iis-connect.ps1이 따로 만든다
$OwnRoot = Join-Path $env:SystemDrive 'inetpub' # 전용 주소의 폴더를 둘 곳

# ---------- 주소로 설치할 곳 정하기 ----------
function New-FolderPlace($Site, [string]$Name) {
  $siteDir = [Environment]::ExpandEnvironmentVariables($Site.physicalPath)
  [pscustomobject]@{ Url = Get-Url $Site "/$Name/"; Path = "/$Name/"; Dir = Join-Path $siteDir $Name; Site = $Site; Pool = $Site.applicationPool; OwnSite = '' }
}
function New-SitePlace([string]$HostName, [int]$Port, [string]$Pool) {
  $address = if ($Port -eq 80) { $HostName } else { "${HostName}:$Port" }
  $label = $address -replace ':', '-'
  if ($HostName -eq 'localhost') { $HostName = '' } # 이름을 비워 두면 다른 기기에서 이 PC의 IP로도 열린다
  [pscustomobject]@{ Url = "http://$address/"; Path = '/'; Dir = Join-Path $OwnRoot $label; Site = $null; Pool = $Pool; OwnSite = "FriendPost ($label)"; HostName = $HostName; Port = $Port }
}
# 적은 주소를 설치할 곳으로 바꾼다. 알아볼 수 없는 주소면 아무것도 돌려주지 않는다
function ConvertTo-Place([string]$Address, $Sites, [string]$Pool) {
  $text = $Address.Trim() -replace '^http://' -replace '/+$'
  if ($text -match '^([^/]+)/([a-z0-9][a-z0-9_-]{0,39})$') {
    $base, $name = $Matches[1], $Matches[2]
    $site = $Sites | Where-Object { (Get-Address $_).Name -eq $base } | Select-Object -First 1
    if ($site) { New-FolderPlace $site $name }
  } elseif ($text -match '^(localhost|([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9])(:([89]\d{3}))?$') {
    New-SitePlace $Matches[1].ToLower() $(if ($Matches[5]) { $Matches[5] } else { 80 }) $Pool
  }
}

# ---------- 이미 쓰는 주소인지 보기 ----------
# 이 포트와 호스트 이름을 쓰는 것을 찾는다. 호스트 이름이 비어 있으면 그 포트를 쓰는 모든 것과 겹친다
function Find-User([int]$Port, [string]$HostName) {
  $end = if ($HostName) { [regex]::Escape($HostName) } else { '[^:]*' }
  $site = Get-Website | Where-Object { $_.bindings.Collection | Where-Object { $_.protocol -like 'http*' -and $_.bindingInformation -match ":${Port}:$end$" } } | Select-Object -First 1
  if ($site) { return "IIS의 '$($site.Name)' 사이트가" } # 멈춰 있는 사이트도 포함한다
  if (-not $HostName -and [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains $Port) { return '다른 프로그램이' }
}
# 설치할 수 없는 곳이면 그 이유를 돌려준다
function Get-Conflict($Place, $Places) {
  $user = if ($Place.OwnSite) { Find-User $Place.Port $Place.HostName }
  elseif ($Places | Where-Object { $_.Site.Name -eq $Place.Site.Name -and $_.Path -eq $Place.Path }) { '다른 페이지가' }
  if ($user) { return "$user 이미 쓰는 주소입니다." }
  # aspnet_client는 IIS가 사이트 폴더마다 만들어 두는 것이라 빈 폴더로 본다
  if ((Test-Path -LiteralPath $Place.Dir) -and (Get-ChildItem -LiteralPath $Place.Dir -Force | Where-Object { $_.Name -ne 'aspnet_client' })) { return "이미 다른 파일이 있는 폴더입니다: $($Place.Dir)" }
}

# ---------- 묻기 ----------
# 번호로 고를 수 있는 주소와 그 설명
function Get-Choices($Site) {
  $choices = [ordered]@{}
  if ($Site) { $base = (Get-Address $Site).Name; $choices["$base/FriendPost"] = "지금 있는 $base 아래. 다른 기기에서도 열 수 있습니다" }
  $choices['friendpost.localhost'] = '따로 만드는 주소. 이 PC에서만 열립니다'
  $port = 8080..9999 | Where-Object { -not (Find-User $_) } | Select-Object -First 1
  $choices["localhost:$port"] = '포트로 나누어 따로 만드는 주소. 다른 기기에서도 열 수 있습니다'
  return $choices
}
function Show-Choices($Choices, $Now) {
  Write-Host $(if ($Now) { "지금 $($Now.Url) 에 설치되어 있습니다." } else { '어느 주소에 설치할까요?' })
  Write-Host ''
  $number = 0
  foreach ($address in $Choices.Keys) {
    $number++
    Write-Host ('  {0}. {1,-24} {2}' -f $number, $address, $(if ("http://$address/" -eq $Now.Url) { '지금 주소' } else { $Choices[$address] }))
  }
  Write-Host ''
  if ($Now) { Write-Host '그대로 두려면 그냥 엔터를 누르세요. 새 버전만 적용합니다.' }
  Write-Host "$(if ($Now) { '옮기려면 ' })번호를 고르거나 원하는 주소를 직접 적어 주세요."
  Write-Host '  이름과 포트 바꾸기: localhost/Friend, blog.localhost, localhost:8500'
  Write-Host '  내 도메인 쓰기:     friendpost.example.com'
  Write-Host ''
}

# 옮기면 무엇이 달라지는지 알려주고, 옮길지 묻는다
function Confirm-Move($From, $To) {
  Write-Host ''
  Write-Host "$($From.Url) 에서 $($To.Url) 로 옮깁니다. 예전 주소는 더 이상 열리지 않습니다."
  if (Test-Path -LiteralPath (Join-Path $From.Dir 'App_Data\friendpost-db.dat')) {
    Write-Host 'SQL 접속 정보와 계정도 함께 옮깁니다. 새 주소에서 다시 로그인하면 같은 목록이 나옵니다.'
  } elseif (($From.Url -split '/')[2] -ne ($To.Url -split '/')[2]) {
    Write-Host '이웃 목록은 브라우저가 주소마다 따로 저장하므로 새 주소에는 나오지 않습니다.' -ForegroundColor Yellow
    Write-Host '먼저 지금 주소의 설정 -> 저장소 관리에서 백업을 저장해 두고, 옮긴 뒤 새 주소에서 불러와 주세요.' -ForegroundColor Yellow
  }
  return (Read-Host '옮길까요? (y: 옮기기, n: 다시 고르기)') -match '^\s*(y|ㅛ|예|네)'
}

# 설치할 곳을 정한다. 이미 설치되어 있고 주소를 바꾸지 않으면 아무것도 돌려주지 않는다
function Read-Target($Sites, $Places, $Apps) {
  if ($Apps.Count -gt 1 -or $Apps[0].Shared) { Write-Host '여러 주소에 연결되어 있어 주소는 묻지 않고 새 버전만 적용합니다.'; return }
  $now = $Apps[0]
  $others = @($Sites | Where-Object { $_.Name -notlike 'FriendPost (*)' -and (Get-Address $_) }) # 이 앱의 전용 사이트가 아닌 것
  $site = @($others | Where-Object { $_.bindings.Collection | Where-Object { $_.protocol -eq 'http' -and $_.bindingInformation -match ':80:(localhost)?$' } }) + $others | Select-Object -First 1
  $pool = if ($site) { $site.applicationPool } else { 'DefaultAppPool' }
  $choices = Get-Choices $site
  Show-Choices $choices $now
  while ($true) {
    $answer = "$(Read-Host "주소 (그냥 엔터: $(if ($now) { '지금 주소 그대로' } else { '1' }))")".Trim()
    if (-not $answer) { if ($now) { return } else { $answer = '1' } }
    if ($answer -match '^[1-9]$') { $answer = @($choices.Keys)[[int]$answer - 1] }
    $place = ConvertTo-Place $answer $others $pool
    if ($place -and $place.Url -eq $now.Url) { return }
    $why = if ($place) { Get-Conflict $place $Places } else { '알아볼 수 없는 주소입니다. 이름에는 영문, 숫자, - 만, 포트에는 8000~9999만 쓸 수 있습니다.' }
    if ($why) { Write-Host "  $why" -ForegroundColor Yellow }
    elseif (-not $now -or (Confirm-Move $now $place)) { return $place }
  }
}
