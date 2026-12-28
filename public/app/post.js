// 오른쪽: 고른 글과 그 글의 네이버 창(글창, 댓글창)
let current = null; // 고른 글
let mode = localStorage.getItem('mode') === 'pc' ? 'pc' : 'clean'; // 글만 볼지, PC 화면으로 볼지
localStorage.removeItem('open'); // 예전에 고르던 글 여는 방식

const MOBILE = 'https://m.blog.naver.com';
const postUrl = (p) => `https://blog.naver.com/${p.blogId}/${p.logNo}`;
// 내 글의 수정 화면. 편집기 주소(PostUpdateForm.naver)를 바로 열면 편집기가 나오지 않는다고 해서 블로그 주소를 거친다
const editUrl = (p) => `https://blog.naver.com/${p.blogId}?Redirect=Update&logNo=${p.logNo}`;
const commentUrl = (p) => `${MOBILE}/CommentList.naver?blogId=${p.blogId}&logNo=${p.logNo}`;
// PC 페이지에는 블로그 메뉴가 함께 나오므로, 글만 볼 때는 네이버의 글 전용 화면을 쓴다
const readUrl = (p) => (mode === 'pc' ? postUrl(p) : `${MOBILE}/PostView.naver?blogId=${p.blogId}&logNo=${p.logNo}`);

// PC에서 내 글은 댓글만 보려고 고르므로 글 자리를 없애고, 댓글창을 오른쪽 전체에 띄운다
const commentOnly = () => mine() && winMode();

function select(p) {
  const moved = p?.key !== current?.key; // 다른 글로 옮겼는지
  current = p;
  if (!p) { closeComment(); closeRead(); }
  else if (mine()) sideOpen = true; // 내 글은 댓글을 보려고 고르는 것이라 댓글창을 바로 연다
  else if (moved && autoClose()) closeComment(); // 자동 닫힘을 끄면 열어 둔 댓글창도 같은 글로 옮긴다
  $('app').classList.toggle('open', !!p);
  renderHead();
  if (p && winMode() && !mine()) showRead();
  // 댓글창이 늦지 않도록 가장 먼저 열고, 목록과 글은 그다음에 그린다
  if (p && sideOpen) showComment();
  render();
  if (p && sideOpen) setTimeout(() => { if (current === p) renderFrame(); });
  else renderFrame();
}

// ---------- 그리기 ----------
function renderHead() {
  const p = current;
  $('title').textContent = $('title').title = p ? p.title : mine() ? '내 블로그' : '이웃 새 글';
  $('none').hidden = !!p;
  $('head').hidden = $('split').hidden = !p;
  renderSide();
  if (!p) return;
  const comments = typeof p.comments === 'number' ? `댓글 ${p.comments}` : '';
  $('head').replaceChildren(
    h('button', { id: 'back', onclick: () => select(null) }, '목록으로'),
    h('div', { className: 't meta' }, [p.name, p.category, ago(p.date), comments].filter(Boolean).join(', ')),
    ...(commentOnly() ? [] : [modeSelect()]),
    h('div', { className: 'acts' }, ...actionButtons(p)));
}

function modeSelect() {
  const onchange = (e) => {
    mode = e.target.value;
    localStorage.setItem('mode', mode);
    if (winMode()) showRead();
    renderHead();
    renderFrame();
  };
  return h('select', { id: 'mode', 'aria-label': '보기 방식', onchange },
    h('option', { value: 'clean', selected: mode === 'clean' }, '글만'),
    h('option', { value: 'pc', selected: mode === 'pc' }, 'PC 화면'));
}

function actionButtons(p) {
  const comment = h('button', { className: 'primary', onclick: openComment }, mine() ? '댓글 보기' : '댓글 달기');
  if (commentOnly()) return [comment, h('button', { title: '네이버의 글 수정 화면을 새 탭으로 엽니다', onclick: openEdit }, '글 편집')];
  if (mine()) return [comment];
  if (status(p) !== 'todo') return [comment, h('button', { onclick: () => mark(p, null) }, '남음으로 되돌리기')];
  return [comment,
    h('button', { onclick: () => mark(p, 'done') }, '완료'),
    h('button', { className: 'plain', onclick: () => mark(p, 'skip') }, '넘기기')];
}

function renderFrame() {
  if (!current || commentOnly()) return $('frame').replaceChildren();
  $('frame').replaceChildren(winMode() ? readNote() : readFrame(current));
}
function readNote() {
  return h('div', { className: 'note' },
    h('p', {}, h('b', {}, '글은 이 자리에 네이버 창으로 열립니다.')),
    h('p', {}, '이 화면으로 돌아오면 글창은 저절로 닫힙니다.'),
    h('button', { className: 'primary', onclick: showRead }, '글 열기'));
}
// 매번 새 iframe을 만들어 '뒤로 가기' 기록이 쌓이지 않게 하고, 안쪽 페이지가 이 화면을 통째로 바꾸지는 못하게 한다
function readFrame(p) {
  const sandbox = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox';
  return h('iframe', { title: p.title, src: readUrl(p), sandbox });
}

function renderSide() {
  $('frame').hidden = commentOnly();
  // 네이버 창으로 읽을 때는 글 창의 크기가 달라지지 않게 댓글 자리를 늘 비워 둔다
  $('side').hidden = !(current && (sideOpen || winMode()));
  $('sInfo').textContent = autoClose() ? '이 화면으로 돌아오면 댓글창은 저절로 닫힙니다.' : '안 보이면 이 화면 뒤에 있는 것입니다.';
  $('sShow').textContent = sideOpen ? '댓글창 앞으로' : '댓글창 열기';
  $('sClose').hidden = !sideOpen;
}

// ---------- 네이버 창 띄우기 ----------
const docked = new Map(); // 띄운 네이버 창과 그 창의 오른쪽 위 자리
// 화면의 el 자리에 맞춰 네이버 창을 띄운다
function dock(el, url, name) {
  const r = el.getBoundingClientRect();
  const edge = Math.max(0, (outerWidth - innerWidth) / 2);
  // 화면 안쪽의 위치를 파이어폭스는 직접 알려주고, 다른 브라우저는 창 크기로 계산한다
  const x = window.mozInnerScreenX ?? screenX + edge;
  const y = window.mozInnerScreenY ?? screenY + outerHeight - innerHeight - edge;
  const left = Math.round(x + r.left + 8);
  const top = Math.round(y + r.top);
  // 새 창에도 제목·주소 줄이 있어서 그만큼 높이를 줄인다
  const width = Math.max(360, Math.round(r.width - 24));
  const height = Math.max(400, Math.round(r.height - 70));
  const win = window.open(url, name, `width=${width},height=${height},left=${left},top=${top}`);
  win?.focus();
  if (win) docked.set(name, { win, right: left + width, top });
  return win;
}

// ---------- 글창 ----------
// 글은 본문 자리에 맞춰 띄운 네이버 창으로 연다. 브라우저가 iframe에는 로그인 정보를 보내지 않아 공감을 누를 수 없기 때문이다.
// 휴대폰처럼 창 크기를 맞출 수 없는 기기에서만 화면 안(iframe)에 넣는다.
const winMode = () => matchMedia('(pointer: fine)').matches;
let readWin = null;
let readKey = ''; // 글창에 열려 있는 글과 보기 방식

function showRead() {
  clearTimeout(leaveTimer);
  const key = mode + current.key;
  if (readWin && !readWin.closed && readKey === key) return readWin.focus(); // 읽던 자리를 잃지 않게 앞으로만
  readKey = key;
  readWin = dock($('frame'), readUrl(current), 'naver-read');
  if (!readWin) toast(POPUP_BLOCKED);
}
function closeRead() {
  readWin?.close();
  readWin = null;
}

// 고치던 글을 잃지 않게, 열려 있던 탭을 다시 쓰지 않고 늘 새 탭으로 연다
function openEdit() {
  leave();
  window.open(editUrl(current), '_blank', 'noreferrer');
}

// 네이버 창을 벗어나 이 화면으로 돌아오면 글창을 닫고, 자동 닫힘을 켰으면 댓글창도 닫는다.
// 돌아오면서 누른 버튼이 창을 다시 부르거나(댓글 달기, 다른 글) 곧바로 다른 창으로 가면 닫지 않는다.
let leaveTimer;
function leave() {
  closeRead();
  if (autoClose()) closeComment();
}
addEventListener('focus', () => {
  clearTimeout(leaveTimer);
  leaveTimer = setTimeout(leave, 500);
});
addEventListener('blur', () => clearTimeout(leaveTimer));

// ---------- 댓글창 ----------
// 설정의 '댓글창 자동 닫힘'. 처음에는 켜져 있다.
// 휴대폰에서는 이 화면에서 글을 읽으며 댓글을 쓰므로 닫지 않는다
const autoClose = () => winMode() && localStorage.getItem('autoClose') !== 'off';
let sideOpen = false; // 댓글창을 열어 두었는지
let commentWin = null;
let commentKey = ''; // 댓글창에 열려 있는 글

function openCommentWindow(url) {
  clearTimeout(leaveTimer);
  commentKey = current.key;
  commentWin = dock($('side'), url, 'naver-comment');
  if (!commentWin) toast(POPUP_BLOCKED);
}
function showComment() {
  if (commentWin && !commentWin.closed && commentKey === current.key) return commentWin.focus(); // 다시 불러오지 않고 앞으로만
  openCommentWindow(commentUrl(current));
}
function openComment() {
  sideOpen = true;
  renderSide();
  if (winMode() && !mine()) showRead();
  showComment();
}
function closeComment() {
  sideOpen = false;
  renderSide();
  commentWin?.close();
  commentWin = null;
}
// 비밀번호는 네이버 로그인 창에서만 입력한다. 로그인하면 보던 글의 댓글창으로 이어진다.
function openLogin() {
  sideOpen = true;
  renderSide();
  readKey = ''; // 로그인한 뒤에는 글도 새로 받는다
  openCommentWindow('https://nid.naver.com/nidlogin.login?url=' + encodeURIComponent(commentUrl(current)));
}
$('sShow').onclick = openComment;
$('sLogin').onclick = openLogin;
$('sClose').onclick = closeComment;

// ---------- 네이버 창 치우기 ----------
// 이 페이지를 닫거나 새로고침하면 띄워 둔 네이버 창도 함께 닫는다
addEventListener('pagehide', () => {
  commentWin?.close();
  closeRead();
  closeAdmin();
  closeBuddy();
});

// 네이버 창을 직접 닫고 돌아오면 비워 둔 자리도 치운다
function tidyClosed() {
  if (commentWin?.closed) closeComment();
  if (adminWin?.closed && pane === 'comments') {
    adminWin = null;
    pane = 'group';
    renderGroups();
  }
}

// 네이버 창을 최소화해도 닫는다. 돌아와도 열어 두는 창(자동 닫힘을 끈 댓글창, 댓글 관리)에 필요하다.
// 다른 사이트 창의 상태는 볼 수 없으므로, 클릭 없이 이 화면이 앞으로 나왔는데 마우스가 그 창의 최소화 버튼이 있던
// 자리에 있으면 최소화한 것으로 본다. 이 화면을 클릭했거나 Alt+Tab이면 그대로 둔다.
let returnedAt = 0;
addEventListener('focus', () => {
  returnedAt = Date.now();
  setTimeout(tidyClosed, 200);
});
for (const type of ['pointerdown', 'keyup', 'blur']) addEventListener(type, () => { returnedAt = 0; }, true);
addEventListener('pointermove', (e) => {
  if (!returnedAt) return;
  const fresh = Date.now() - returnedAt < 3000;
  returnedAt = 0; // 돌아온 뒤 첫 움직임만 본다
  const hit = fresh && [...docked.values()].find((d) => overMinimize(d, e));
  if (!hit) return;
  hit.win.close();
  setTimeout(tidyClosed, 200);
}, true);
function overMinimize(d, e) {
  const dx = d.right - e.screenX;
  const dy = e.screenY - d.top;
  return !d.win.closed && dx >= -30 && dx <= 190 && dy >= -15 && dy <= 60;
}
