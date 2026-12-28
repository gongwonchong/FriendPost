# GitHub(origin)에서 최신 소스를 받고, IIS에 적용된 것이 마지막 커밋과 다르면 그 커밋을 적용합니다. 설정 창의 업데이트 버튼이 이 파일을 엽니다.
# 적용할 파일은 이 폴더가 아니라 커밋에서 꺼냅니다. 고치던 파일이 있어도 멈추지 않고, 그 파일은 적용하지도 바꾸지도 않습니다.
# ZIP으로 받은 폴더(.git이 없는 폴더)면 git 없이 GitHub에서 ZIP을 받아 적용하고, 이 폴더의 파일도 새 버전으로 바꿉니다.
$ErrorActionPreference = 'Stop'
$When = '--date=format-local:%Y-%m-%d %H:%M' # 커밋한 날짜와 시간을 이 PC의 시간대로 보여준다
$env:GIT_TERMINAL_PROMPT = '0'
$Repo = 'gongwonchong/FriendPost'
$UseGit = Test-Path -LiteralPath (Join-Path $PSScriptRoot '.git')

# 이 폴더와 GitHub 중 더 새로운 커밋을 돌려준다
function Get-Latest {
  Write-Host 'GitHub에서 최신 소스를 확인합니다...'
  git fetch --quiet origin main
  if ($LASTEXITCODE -ne 0) {
    Write-Host 'GitHub에서 받지 못해 이 폴더의 마지막 커밋과 비교합니다.' -ForegroundColor Yellow
    return git rev-parse HEAD
  }
  $here, $there = git rev-parse HEAD FETCH_HEAD
  $onlyHere, $onlyThere = [int[]]((git rev-list --left-right --count "$here...$there") -split '\s+') # 한쪽에만 있는 커밋 수
  if (-not $onlyThere) { return $here }
  if ($onlyHere) { throw '이 폴더의 기록이 GitHub와 갈라져 있어 자동으로 합치지 않았습니다.' }
  Write-Host 'GitHub에서 새 소스를 받았습니다.'
  git merge --ff-only --no-autostash --quiet $there | Out-Null
  if ($LASTEXITCODE -ne 0) { Write-Host '고치던 파일과 겹쳐서 이 폴더는 그대로 두고, 받은 버전을 IIS에만 적용합니다.' -ForegroundColor Yellow }
  return $there
}

# ---------- ZIP으로 받은 폴더 ----------
function Get-GitHub([string]$Path) { Invoke-RestMethod -UseBasicParsing -TimeoutSec 30 -Uri "https://api.github.com/repos/$Repo/$Path" }
# GitHub가 알려 준 커밋 시각을 이 PC의 시간대로 바꾼다
function Get-LocalDate($Commit) { ([DateTime]$Commit.commit.committer.date).ToLocalTime().ToString('yyyy-MM-dd HH:mm', [Globalization.CultureInfo]::InvariantCulture) }

function Get-LatestOnline {
  Write-Host 'GitHub에서 최신 소스를 확인합니다...'
  try { $c = Get-GitHub 'commits/main' } catch { throw "GitHub에서 최신 버전을 확인하지 못했습니다. 잠시 뒤 다시 해 주세요. ($($_.Exception.Message))" }
  if ("$($c.sha)" -notmatch '^[0-9a-f]{40}$') { throw 'GitHub의 응답에서 최신 버전을 찾지 못했습니다.' }
  return [pscustomobject]@{ Commit = $c.sha; Date = Get-LocalDate $c }
}

function Show-NewCommitsOnline([string]$From, [string]$To) {
  try { $diff = Get-GitHub "compare/$From...$To" } catch { return } # 목록은 보여주기만 하므로 못 받아도 업데이트는 한다
  if ($diff.status -ne 'ahead') { return }
  $commits = @($diff.commits)
  [array]::Reverse($commits) # 새것부터
  Write-Host '  바뀐 내용:'
  $commits | ForEach-Object { Write-Host "    $($_.sha.Substring(0, 7)) ($(Get-LocalDate $_)) $(($_.commit.message -split '\n')[0])" }
}

# 받은 새 버전으로 이 폴더의 파일을 바꾼다. 고친 파일인지 알 수 없으므로, 달라지는 파일은 바꾸기 전 것을 update-backup에 남긴다.
function Update-Folder([string]$Copy) {
  $names = Get-ChildItem -LiteralPath $Copy -File -Recurse -Force | ForEach-Object { $_.FullName.Substring($Copy.Length + 1) }
  $changed = @($names | Where-Object { (Read-Text (Join-Path $PSScriptRoot $_)) -cne (Read-Text (Join-Path $Copy $_)) })
  if (-not $changed) { return }
  $backup = Join-Path $PSScriptRoot 'update-backup'
  try {
    if (Test-Path -LiteralPath $backup) { Remove-Item -LiteralPath $backup -Recurse -Force }
    # 모두 백업한 뒤에 바꾼다
    foreach ($name in $changed) {
      $file = Join-Path $PSScriptRoot $name; $old = Join-Path $backup $name
      if (-not (Test-Path -LiteralPath $file)) { continue }
      New-Item -ItemType Directory -Force -Path (Split-Path $old) | Out-Null
      Copy-Item -LiteralPath $file $old
    }
    foreach ($name in $changed) {
      $file = Join-Path $PSScriptRoot $name
      New-Item -ItemType Directory -Force -Path (Split-Path $file) | Out-Null
      Copy-Item -LiteralPath (Join-Path $Copy $name) $file -Force
    }
    Write-Host '이 폴더의 파일도 새 버전으로 바꿨습니다. 바꾸기 전 파일은 update-backup 폴더에 있습니다.'
  } catch { Write-Host "이 폴더의 파일을 다 바꾸지 못했습니다. 받은 버전은 IIS에 그대로 적용합니다. ($($_.Exception.Message))" -ForegroundColor Yellow }
}

# ---------- 적용할 파일 ----------
# 커밋의 파일을 임시 폴더에 꺼낸다. 적용하는 관리자 창이 나중까지 쓰므로 여기서 지우지 않고, 하루 지난 것을 다음번에 지운다.
function Export-Commit([string]$Commit) {
  $temp = [IO.Path]::GetTempPath()
  Get-ChildItem -LiteralPath $temp -Directory -Filter 'FriendPost-update-*' | Where-Object { $_.CreationTime -lt (Get-Date).AddDays(-1) } |
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
  $copy = Join-Path $temp "FriendPost-update-$($Commit.Substring(0, 7))-$(Get-Date -Format HHmmssfff)"
  if ($UseGit) {
    git archive --format=zip "--output=$copy.zip" $Commit
    if ($LASTEXITCODE -ne 0) { throw '커밋의 파일을 꺼내지 못했습니다.' }
  } else {
    try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 120 -Uri "https://github.com/$Repo/archive/$Commit.zip" -OutFile "$copy.zip" }
    catch { throw "GitHub에서 새 버전을 내려받지 못했습니다. ($($_.Exception.Message))" }
  }
  Add-Type -AssemblyName System.IO.Compression.FileSystem # Expand-Archive는 PowerShell 7 창에서 열었을 때 실패한다
  [IO.Compression.ZipFile]::ExtractToDirectory("$copy.zip", $copy)
  Remove-Item -LiteralPath "$copy.zip"
  if (-not $UseGit) { # GitHub의 ZIP은 파일이 폴더 하나에 들어 있으므로 그 폴더를 꺼낸다
    Rename-Item -LiteralPath $copy "$(Split-Path $copy -Leaf)-zip"
    Move-Item -LiteralPath (Get-ChildItem -LiteralPath "$copy-zip" -Directory)[0].FullName $copy
    Remove-Item -LiteralPath "$copy-zip" -Recurse -Force
  }
  return $copy
}

# IIS에 적용된 버전의 기록. 없거나 읽을 수 없으면 아무것도 돌려주지 않는다
function Read-Version([string]$Dir) {
  $file = Join-Path $Dir 'version.json'
  if (-not (Test-Path -LiteralPath $file)) { return }
  try { $v = Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json } catch { return }
  if ($v.commit) { return $v }
}

function Show-NewCommits([string]$From, [string]$To) {
  $old = [Console]::OutputEncoding
  [Console]::OutputEncoding = [Text.Encoding]::UTF8 # git은 한글을 UTF-8로 내보낸다
  try { $log = @(git --no-pager log $When '--format=    %h (%cd) %s' "$From..$To") } finally { [Console]::OutputEncoding = $old }
  Write-Host '  바뀐 내용:'
  $log | ForEach-Object { Write-Host $_ }
}

# 줄 끝(CRLF, LF)은 git이 꺼낼 때 달라질 수 있어 빼고 읽는다
function Read-Text([string]$File) {
  if (Test-Path -LiteralPath $File) { return [IO.File]::ReadAllText($File).Replace("`r", '') }
}

# IIS에 적용된 것이 커밋과 다르면 그 이유를, 같으면 빈 값을 돌려준다. 기록뿐 아니라 파일 내용까지 비교한다.
function Get-Difference([string]$Dir, [string]$Commit, [string]$Public) {
  if (-not (Test-Path -LiteralPath $Dir)) { return '적용했던 폴더가 없어졌습니다.' }
  $was = Read-Version $Dir
  if (-not $was) { return '적용된 버전의 기록이 없습니다.' }
  $known = $UseGit -and @(git rev-list $Commit) -contains $was.commit
  Write-Host "  적용된 버전: $($was.commit.Substring(0, 7)) ($(if ($known) { git log -1 $When --format=%cd $was.commit } else { $was.date }))"
  if ($was.commit -ne $Commit) {
    if ($known) { Show-NewCommits $was.commit $Commit } elseif (-not $UseGit) { Show-NewCommitsOnline $was.commit $Commit }
    return '적용된 버전이 최신 버전과 다릅니다.'
  }
  $names = Get-ChildItem -LiteralPath $Public -File -Recurse | ForEach-Object { $_.FullName.Substring($Public.Length + 1) }
  $bad = @($names | Where-Object { (Read-Text (Join-Path $Dir $_)) -cne (Read-Text (Join-Path $Public $_)) })
  if ($bad) { return "버전은 같지만 파일이 다릅니다: $($bad -join ', ')" }
  $config = Join-Path $Dir 'web.config'
  if (-not (Test-Path -LiteralPath $config) -or -not (Select-String -LiteralPath $config -SimpleMatch 'NeighborFeed-' -Quiet)) { return '네이버 글을 받는 규칙이 빠져 있습니다.' }
}

# 적용한 폴더마다 비교한 결과를 보여주고, 하나라도 다르면 참을 돌려준다
function Test-Outdated([string]$Commit, [string]$Public) {
  $record = Join-Path $PSScriptRoot '.iis-applied'
  $dirs = @(if (Test-Path -LiteralPath $record) { Get-Content -LiteralPath $record -Encoding UTF8 | Where-Object { $_ } })
  if (-not $dirs) {
    Write-Host 'IIS에 적용한 버전의 기록이 없어 새로 적용합니다.'
    return $true
  }
  $outdated = $false
  foreach ($dir in $dirs) {
    Write-Host "IIS: $dir"
    $why = Get-Difference $dir $Commit $Public
    if ($why) { $outdated = $true; Write-Host "  $why" -ForegroundColor Yellow } else { Write-Host '  최신 버전과 같습니다.' -ForegroundColor Green }
  }
  return $outdated
}

Set-Location -LiteralPath $PSScriptRoot
try {
  if ($UseGit) {
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw 'Git이 설치되어 있지 않습니다. https://git-scm.com 에서 설치해 주세요.' }
    $branch = git rev-parse --abbrev-ref HEAD
    if ($branch -ne 'main') { throw "지금 브랜치가 main이 아닙니다: $branch" }
    $latest = Get-Latest
    $date = git log -1 $When --format=%cd $latest
  } else {
    $ProgressPreference = 'SilentlyContinue' # 진행 막대를 그리면 받는 속도가 크게 느려진다
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $online = Get-LatestOnline
    $latest = $online.Commit; $date = $online.Date
  }
  Write-Host "최신 버전: $($latest.Substring(0, 7)) ($date)"
  $edits = @(if ($UseGit) { git status --porcelain })
  if ($edits) {
    Write-Host '아직 커밋하지 않은 파일이 있어 최신 버전의 내용만 적용합니다. 아래 파일은 이 폴더에 그대로 둡니다.' -ForegroundColor Yellow
    $edits | ForEach-Object { Write-Host "  $($_.Substring(3))" }
  }
  $copy = Export-Commit $latest
  if (-not $UseGit) { Update-Folder $copy }
  if (-not (Test-Outdated $latest (Join-Path $copy 'public'))) {
    Remove-Item -LiteralPath $copy -Recurse -Force
    Write-Host '서버에 이미 최신 버전이 적용되어 있어 바꾸지 않았습니다.' -ForegroundColor Green
    Write-Host '5초 뒤 자동으로 닫힙니다.'
    Start-Sleep -Seconds 5
    exit 0
  }
  Write-Host 'IIS에 최신 버전을 적용합니다. Windows가 물으면 허용해 주세요.'
} catch {
  Write-Host "실패: $($_.Exception.Message)" -ForegroundColor Red
  Read-Host '엔터를 누르면 닫힙니다'
  exit 1
}
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $copy 'iis-connect.ps1') -Root $PSScriptRoot -Commit $latest -CommitDate $date
