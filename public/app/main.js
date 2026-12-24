// 시작: 다른 파일을 모두 읽은 뒤 마지막에 실행한다
async function start() {
  dbDown = '';
  try {
    await api.init();
  } catch (e) {
    dbDown = e.db ? dbWhy(e) : 'MSSQL에 저장된 목록을 읽지 못했어요.';
  }
  S = api.state();
  loadFeed();
  loadMe().then(render); // 계정 아이콘과 권한 대기 수
}

// 다른 브라우저에서 바꾼 내용을 받아 온다
async function pullState() {
  try {
    await api.refresh();
  } catch (e) {
    return toast(dbWhy(e));
  }
  const next = api.state();
  if (JSON.stringify(next) === JSON.stringify(S)) return;
  S = next;
  render();
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !dbDown && !$('addDlg').open) pullState();
});

// 업데이트로 다시 열린 화면이면 결과를 알려준다
function showPatched() {
  const patched = sessionStorage.getItem('friendpost-patched');
  sessionStorage.removeItem('friendpost-patched');
  if (patched) toast(`패치 완료: ${patched} 버전이 적용됐어요.`);
}

// 설치를 마치지 않았으면 설치 화면으로 보낸다
api.needInstall().then((need) => (need ? api.go('install.html') : start()));
showPatched();
