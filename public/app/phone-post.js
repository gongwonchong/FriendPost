// 휴대폰 화면: 고른 글, 알림, 뒤로 가기
let current = null; // 고른 글
const MOBILE = 'https://m.blog.naver.com';
const readUrl = (p) => `${MOBILE}/PostView.naver?blogId=${p.blogId}&logNo=${p.logNo}`;
const commentUrl = (p) => `${MOBILE}/CommentList.naver?blogId=${p.blogId}&logNo=${p.logNo}`;

function select(p) {
  current = p;
  $('panel').hidden = !p;
  $('app').inert = !!p; // 글에 가려진 목록이 눌리지 않게
  // 매번 새 iframe을 만들어 '뒤로 가기' 기록이 쌓이지 않게 하고, 닫으면 동영상 소리도 멈춘다
  $('frame').replaceChildren(...(p ? [readFrame(p)] : []));
  if (p) renderPanel(p);
  render();
}
$('back').onclick = () => select(null);

function readFrame(p) {
  // 안쪽 페이지가 이 화면을 통째로 바꾸지는 못하게 한다
  const sandbox = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox';
  return h('iframe', { title: p.title, src: readUrl(p), sandbox });
}

// ---------- 글 아래의 버튼 ----------
// 브라우저가 iframe에는 네이버 로그인 정보를 보내지 않아 공감과 댓글을 쓸 수 없다. 그래서 둘은 네이버를 새 탭으로 연다
function renderPanel(p) {
  $('pTitle').textContent = p.title;
  $('barNote').textContent = mine()
    ? '글을 고치려면 네이버에서 연 뒤 수정을 누르세요. 수정이 없으면 네이버 블로그 앱에서 고칠 수 있습니다.'
    : '공감과 댓글은 네이버가 새 탭으로 열립니다.';
  $('bar').replaceChildren(...barButtons(p));
}
function barButtons(p) {
  const comments = naverLink(typeof p.comments === 'number' ? `댓글 ${p.comments}` : '댓글', commentUrl(p), '네이버 댓글을 새 탭으로 열기');
  // 휴대폰에서는 글 수정 주소를 열어도 모바일 블로그로 넘어가 편집기가 나오지 않으므로 글까지만 연다
  if (mine()) return [comments, naverLink('네이버에서 열기', readUrl(p), '네이버에서 글을 새 탭으로 열기')];
  const like = naverLink('공감', readUrl(p), '네이버에서 글을 새 탭으로 열어 공감 누르기');
  if (status(p) !== 'todo') return [like, comments, markButton('남음으로', 'skip', p, null)];
  return [like, comments, markButton('넘기기', 'skip', p, 'skip'), markButton('완료', 'done', p, 'done')];
}
// 진짜 링크로 만들어 팝업 차단에 걸리지 않게 한다
function naverLink(text, href, name) {
  return h('a', { className: 'out', href, target: '_blank', rel: 'noreferrer', 'aria-label': name }, text);
}
function markButton(text, className, p, st) {
  return h('button', { className, onclick: () => mark(p, st) }, text);
}

// 댓글 탭에서 답글을 달고 돌아왔으면 그 글을 다시 확인한다. 휴대폰은 돌아올 때 focus가 오지 않을 수 있다 (replies.js 참고)
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !mine() || !current || !leftOf(current)) return;
  replyMemo[current.key].at = 0;
  watchReplies();
});

// ---------- 목록에 더하는 것 ----------
// 로그인하지 않은 휴대폰에는 빈 목록만 나오므로 로그인할 수 있다고 알려준다
const drawFeed = render;
render = () => {
  drawFeed();
  $('loginBox').hidden = api.mode() !== 'mssql' || !!me.user || !!dbDown;
};
$('loginGo').onclick = () => openUser();

// 창이 열려 있으면 알림이 창 뒤에 가려지므로 맨 위 창 안에 넣어 보여준다
const pageToast = toast;
toast = (...args) => {
  ([$('userDlg'), $('addDlg')].find((d) => d.open) || document.body).append($('toast'));
  pageToast(...args);
};

// ---------- 휴대폰의 뒤로 가기 ----------
// 글이나 창을 열 때마다 방문 기록을 하나씩 쌓아, 뒤로 가기를 누르면 이 페이지를 떠나지 않고 맨 위의 것만 닫는다
const layers = [ // 아래에 깔리는 것부터
  { open: () => !$('panel').hidden, close: () => select(null) },
  { open: () => $('addDlg').open, close: () => $('addDlg').close() },
  { open: () => $('userDlg').open, close: () => $('userDlg').close() },
];
const opened = () => layers.filter((l) => l.open());
const depth = () => history.state?.depth || 0;
let rewinding = false; // 화면의 버튼으로 닫아서 기록을 되감는 중
history.replaceState(null, '');

function syncHistory() {
  if (rewinding) return;
  const n = opened().length;
  for (let d = depth(); d < n; d++) history.pushState({ depth: d + 1 }, '');
  if (depth() <= n) return;
  rewinding = true;
  setTimeout(rewound, 500); // 되감았다는 신호가 오지 않을 때
  history.go(n - depth());
}
function rewound() {
  if (!rewinding) return;
  rewinding = false;
  syncHistory(); // 그 사이 다시 열렸을 수 있다
}
addEventListener('popstate', () => {
  if (rewinding) return rewound();
  for (const l of opened().slice(depth()).reverse()) l.close();
});
const watcher = new MutationObserver(syncHistory);
for (const id of ['panel', 'addDlg', 'userDlg']) watcher.observe($(id), { attributeFilter: ['open', 'hidden'] });
