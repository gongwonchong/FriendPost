# GitHub(origin)에서 최신 소스를 받고, IIS에 적용된 버전이 이 폴더의 버전과 다르면 iis-connect.bat을 실행합니다. 설정 창의 업데이트 버튼이 이 파일을 엽니다.
# 고치던 파일이 있거나 기록이 갈라졌으면 아무것도 덮어쓰지 않고 멈춥니다.
$ErrorActionPreference = 'Stop'
$When = '--date=format-local:%Y-%m-%d %H:%M' # 커밋한 날짜와 시간을 이 PC의 시간대로 보여준다
$env:GIT_TERMINAL_PROMPT = '0'
# IIS에 적용된 것이 이 폴더와 다르면 그 이유를, 같으면 빈 값을 돌려준다. 기록뿐 아니라 파일 내용까지 비교한다.
function Get-Difference([string]$Dir, [string]$Head) {
  if (-not (Test-Path -LiteralPath $Dir)) { return '적용했던 폴더가 없어졌습니다.' }
  $file = Join-Path $Dir 'version.json'
  $was = $null
  if (Test-Path -LiteralPath $file) { try { $was = Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json } catch { } }
  if (-not $was -or -not $was.commit) { return '적용된 버전의 기록이 없습니다.' }
  $known = @(git rev-list $Head) -contains $was.commit
  Write-Host "  적용된 버전: $($was.commit.Substring(0, 7)) ($(if ($known) { git log -1 $When --format=%cd $was.commit } else { $was.date }))"
  if ($was.commit -ne $Head) {
    if ($known) {
      Write-Host '  바뀐 내용:'
      $old = [Console]::OutputEncoding
      [Console]::OutputEncoding = [Text.Encoding]::UTF8 # git은 한글을 UTF-8로 내보낸다
      try { $log = @(git --no-pager log $When '--format=    %h (%cd) %s' "$($was.commit)..$Head") } finally { [Console]::OutputEncoding = $old }
      $log | ForEach-Object { Write-Host $_ }
    }
    return '적용된 버전이 최신 버전과 다릅니다.'
  }
  $public = Join-Path $PSScriptRoot 'public'
  $names = @(Get-ChildItem -LiteralPath $public -File -Recurse | ForEach-Object { $_.FullName.Substring($public.Length + 1) } | Where-Object { $_ -notin 'web.config', 'version.json' })
  $bad = @($names | Where-Object { $to = Join-Path $Dir $_; -not (Test-Path -LiteralPath $to) -or (Get-FileHash -LiteralPath $to).Hash -ne (Get-FileHash -LiteralPath (Join-Path $public $_)).Hash })
  if ($bad) { return "버전은 같지만 파일이 다릅니다: $($bad -join ', ')" }
  $config = Join-Path $Dir 'web.config'
  if (-not (Test-Path -LiteralPath $config) -or -not (Select-String -LiteralPath $config -SimpleMatch 'NeighborFeed-' -Quiet)) { return '네이버 글을 받는 규칙이 빠져 있습니다.' }
}
Set-Location -LiteralPath $PSScriptRoot
try {
  if (-not (Test-Path -LiteralPath '.git')) { throw 'git clone으로 받은 폴더가 아닙니다. 새 ZIP을 받아 덮어쓴 뒤 iis-connect.bat을 실행해 주세요.' }
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw 'Git이 설치되어 있지 않습니다. https://git-scm.com 에서 설치해 주세요.' }
  $branch = git rev-parse --abbrev-ref HEAD
  if ($branch -ne 'main') { throw "지금 브랜치가 main이 아닙니다: $branch" }
  $dirty = @(git status --porcelain --untracked-files=no)
  if ($LASTEXITCODE -ne 0) { throw '폴더 상태를 확인하지 못했습니다.' }
  if ($dirty) { throw "아직 커밋하지 않은 수정이 있어 적용하지 않았습니다. 고치던 파일을 커밋한 뒤 다시 업데이트해 주세요. GitHub에 올리지 않아도 됩니다.`n$($dirty -join "`n")" }
  Write-Host 'GitHub에서 최신 소스를 확인합니다...'
  $before = git rev-parse HEAD
  git fetch --quiet origin main
  if ($LASTEXITCODE -ne 0) { Write-Host 'GitHub에서 받지 못해 이 폴더에 있는 버전으로 비교합니다.' -ForegroundColor Yellow }
  else {
    git merge --ff-only --quiet FETCH_HEAD
    if ($LASTEXITCODE -ne 0) { throw '이 폴더의 기록이 GitHub와 갈라져 있어 자동으로 합치지 않았습니다.' }
  }
  $head = git rev-parse HEAD
  if ($head -ne $before) { Write-Host 'GitHub에서 새 소스를 받았습니다.' }
  Write-Host "최신 버전: $($head.Substring(0, 7)) ($(git log -1 $When --format=%cd))"
  $record = Join-Path $PSScriptRoot '.iis-applied'
  $dirs = @(if (Test-Path -LiteralPath $record) { Get-Content -LiteralPath $record -Encoding UTF8 | Where-Object { $_ } })
  $needed = -not $dirs
  if ($needed) { Write-Host 'IIS에 적용한 버전의 기록이 없어 새로 적용합니다.' }
  foreach ($dir in $dirs) {
    Write-Host "IIS: $dir"
    $why = Get-Difference $dir $head
    if ($why) { $needed = $true; Write-Host "  $why" -ForegroundColor Yellow } else { Write-Host '  최신 버전과 같습니다.' -ForegroundColor Green }
  }
  if (-not $needed) {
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
& (Join-Path $PSScriptRoot 'iis-connect.bat')
