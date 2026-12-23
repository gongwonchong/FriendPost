# GitHub(origin)에서 최신 소스를 받은 뒤 iis-connect.bat을 실행합니다. 설정 창의 업데이트 버튼이 이 파일을 엽니다.
# 고치던 파일이 있거나 기록이 갈라졌으면 아무것도 덮어쓰지 않고 멈춥니다.
$ErrorActionPreference = 'Stop'
$env:GIT_TERMINAL_PROMPT = '0'
Set-Location -LiteralPath $PSScriptRoot
try {
  if (-not (Test-Path -LiteralPath '.git')) { throw 'git clone으로 받은 폴더가 아닙니다. 새 ZIP을 받아 덮어쓴 뒤 iis-connect.bat을 실행해 주세요.' }
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw 'Git이 설치되어 있지 않습니다. https://git-scm.com 에서 설치해 주세요.' }
  $branch = git rev-parse --abbrev-ref HEAD
  if ($branch -ne 'main') { throw "지금 브랜치가 main이 아닙니다: $branch" }
  $dirty = @(git status --porcelain --untracked-files=no)
  if ($LASTEXITCODE -ne 0) { throw '폴더 상태를 확인하지 못했습니다.' }
  if ($dirty) { throw "커밋하지 않은 수정이 있어 멈췄습니다.`n$($dirty -join "`n")" }
  Write-Host 'GitHub에서 최신 소스를 확인합니다...'
  git fetch --quiet origin main
  if ($LASTEXITCODE -ne 0) { throw 'GitHub에서 받지 못했습니다. 인터넷 연결을 확인해 주세요.' }
  $before = git rev-parse HEAD
  git merge --ff-only --quiet FETCH_HEAD
  if ($LASTEXITCODE -ne 0) { throw '이 폴더의 기록이 GitHub와 갈라져 있어 자동으로 합치지 않았습니다.' }
  if ((git rev-parse HEAD) -eq $before) { Write-Host '이미 최신 소스입니다.' }
  else { Write-Host '새 소스를 받았습니다:'; git --no-pager log --oneline "$before..HEAD" }
} catch {
  Write-Host "실패: $($_.Exception.Message)" -ForegroundColor Red
  Read-Host '엔터를 누르면 닫힙니다'
  exit 1
}
& (Join-Path $PSScriptRoot 'iis-connect.bat')
