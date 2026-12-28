// 휴대폰 화면의 이웃 관리와 설정. 어플의 settings.js와 거의 같고, 저장소(MSSQL)와 PC 화면 바꾸기가 더 있다
let group = null; // 보고 있는 그룹
let gathered = false; // 이웃을 새로 담았는지
const picked = new Set(); // 체크한 이웃

const members = () => S.neighbors.filter((n) => (n.group || '') === group);
const say = (msg) => { $('addCount').textContent = msg; };

function openDialog(settings) {
  $('addT').textContent = settings ? '설정' : '이웃 관리';
  $('gBox').hidden = settings;
  $('sBox').hidden = !settings;
  if (!$('addDlg').open) $('addDlg').showModal();
  document.querySelector('#addDlg .pbody').scrollTop = 0;
}
function openAdd() {
  if (dbDown) return openSettings(); // 목록을 받지 못했으면 저장소 상태를 보여준다
  picked.clear();
  const list = groupList();
  if (blog.startsWith('g:') && list.includes(blog.slice(2))) group = blog.slice(2);
  else if (!list.includes(group)) group = list[0] ?? null;
  $('myId').value = S.myId;
  say('');
  renderGroups();
  openDialog(false);
}
$('add').onclick = openAdd;
function openSettings() {
  document.querySelector(`#themes input[value=${themePref()}]`).checked = true;
  $('allCm').disabled = !S.myId;
  $('replySw').checked = repliesOn();
  showStore();
  loadMe().then(() => showStore());
  openDialog(true);
}
$('openSet').onclick = openSettings;
$('addDone').onclick = () => $('addDlg').close();
$('addDlg').onclose = () => {
  if (gathered) blog = members().length ? 'g:' + group : ''; // 새로 담은 그룹을 바로 보여준다
  gathered = false;
  loadFeed();
};

// ---------- 그리기 ----------
function renderGroups() {
  $('groups').replaceChildren(...groupList().map((g) => {
    const count = S.neighbors.filter((n) => (n.group || '') === g).length;
    const onclick = () => { group = g; picked.clear(); say(''); renderGroups(); };
    return h('button', { 'aria-pressed': String(g === group), onclick }, `${label(g)} ${count}`);
  }));
  $('gMain').hidden = group === null;
  $('gNone').hidden = group !== null;
  if (group === null) return;
  const list = members();
  $('gTitle').textContent = `‘${label(group)}’에 이웃 담기`;
  $('gDel').hidden = !group || list.length > 0;
  $('mTitle').textContent = `담은 이웃 ${list.length}명`;
  $('members').replaceChildren(...list.map(memberRow));
  $('mMove').replaceChildren(
    h('option', { value: '' }, '그룹 옮기기'),
    ...S.groups.filter((g) => g !== group).map((g) => h('option', { value: 'g:' + g }, g)));
  syncPick();
}
function memberRow(n) {
  const err = feed.get(n.id)?.error;
  const onchange = (e) => {
    if (e.target.checked) picked.add(n.id); else picked.delete(n.id);
    syncPick();
  };
  return h('label', { className: 'mem' },
    h('input', { type: 'checkbox', checked: picked.has(n.id), onchange }),
    h('span', {}, n.name || n.id, h('small', { className: err ? 'err' : '' }, err || (n.name ? n.id : ''))));
}
function syncPick() {
  const n = members().length;
  $('mAll').checked = n > 0 && picked.size === n;
  $('mAll').disabled = !n;
  $('mMove').disabled = $('mDel').disabled = !picked.size;
  $('mDel').textContent = picked.size ? `${picked.size}명 삭제` : '삭제';
}
async function redraw() {
  picked.clear();
  await reloadState();
  renderGroups();
}

// ---------- 내 블로그와 그룹 ----------
// 적은 아이디를 저장한다. 비어 있거나 잘못됐으면 false
async function saveMyId() {
  const id = extractIds($('myId').value)[0];
  if (!id) {
    toast('내 블로그 아이디를 먼저 적어주세요.');
    $('myId').focus();
    return false;
  }
  $('myId').value = id;
  if (id !== S.myId) {
    if (!await update('myId', { id })) return false;
    resetOld();
    await redraw();
  }
  return true;
}
$('myForm').onsubmit = async (e) => {
  e.preventDefault();
  if (await saveMyId()) toast('내 블로그 아이디를 저장했어요.');
};
$('newGroup').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('gName').value.trim();
  if (!name) return $('gName').focus();
  const r = await update('addGroup', { name });
  if (!r) return;
  $('gName').value = '';
  $('gName').blur();
  group = r.name;
  say('');
  await redraw();
};
$('gDel').onclick = async () => {
  if (!await update('removeGroup', { name: group })) return;
  if (blog === 'g:' + group) blog = '';
  await reloadState();
  group = null;
  openAdd();
};

// ---------- 이웃 담기 ----------
// 글에서 블로그 아이디를 골라낸다
function extractIds(text) {
  const ids = [];
  for (const line of text.split(/[\n,]+/)) {
    const s = line.trim();
    if (/^[\w-]{2,40}$/.test(s)) { ids.push(s); continue; }
    for (const m of s.matchAll(/blogId=([\w-]{2,40})/gi)) ids.push(m[1]);
    for (const m of s.matchAll(/blog\.naver\.com\/([\w-]{2,40})(?![\w.-])/gi)) ids.push(m[1]);
    for (const m of s.matchAll(/([\w-]{2,40})\.blog\.me/gi)) ids.push(m[1]);
  }
  const seen = new Set();
  return ids.filter((x) => !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()));
}
async function addIds(ids, to = group) {
  const r = await update('addNeighbors', { ids, group: to });
  if (!r) return;
  gathered = true;
  await redraw();
  const notes = [`‘${label(to)}’에 ${r.added}명을 새로 담았어요.`];
  if (r.same) notes.push(`겹친 ${r.same}명은 건너뛰었어요.`);
  if (r.other) notes.push(`${r.other}명은 이미 다른 그룹에 있어요.`);
  say(notes.join(' '));
}
$('addOk').onclick = async () => {
  const ids = extractIds($('addText').value);
  if (!ids.length) return say('블로그 아이디나 주소를 찾지 못했어요.');
  $('addText').value = '';
  await addIds(ids);
};
// 복사한 목록을 붙여넣으면 블로그 링크만 골라 바로 담는다
$('addText').onpaste = (e) => {
  const html = e.clipboardData.getData('text/html');
  if (!html) return;
  const links = [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('a[href]')];
  const ids = extractIds(links.map((a) => a.getAttribute('href')).join('\n'));
  if (ids.length) {
    e.preventDefault();
    addIds(ids);
    return;
  }
  // 링크가 없는 목록을 그대로 넣으면 이웃 이름이 아이디로 잘못 들어갈 수 있다
  if (html.length < 2000 && !/\n/.test(e.clipboardData.getData('text/plain').trim())) return;
  e.preventDefault();
  say('복사한 내용에 블로그 링크가 없어요. 아이디나 블로그 주소를 직접 적어 주세요.');
};
// 저장을 기다리면 팝업으로 막힐 수 있어 네이버를 먼저 연다
function openNaver(url) {
  const id = extractIds($('myId').value)[0];
  if (id && !window.open(url + id, '_blank')) toast(POPUP_BLOCKED);
  saveMyId(); // 아이디가 없으면 적으라고 알려준다
}
$('openM').onclick = () => openNaver('https://m.blog.naver.com/BuddyList.naver?blogId=');
$('openPc').onclick = () => openNaver('https://admin.blog.naver.com/BuddyListManage.naver?blogId=');

// ---------- 담은 이웃 옮기기와 지우기 ----------
$('mAll').onchange = (e) => {
  picked.clear();
  if (e.target.checked) members().forEach((n) => picked.add(n.id));
  renderGroups();
};
$('mMove').onchange = async (e) => {
  if (!e.target.value) return;
  const to = e.target.value.slice(2);
  const ids = [...picked];
  if (!await update('moveNeighbors', { ids, group: to })) return;
  await redraw();
  say(`${ids.length}명을 ‘${to}’ 그룹으로 옮겼어요.`);
};
$('mDel').onclick = async () => {
  const ids = [...picked];
  const from = group;
  if (!await update('removeNeighbors', { ids })) return;
  await redraw();
  say('');
  toast(`${ids.length}명을 삭제했어요.`, '취소', () => addIds(ids, from));
};

// ---------- 설정 ----------
$('themes').onchange = (e) => {
  localStorage.setItem('theme', e.target.value);
  applyTheme();
};
$('replySw').onchange = (e) => {
  localStorage.setItem('replies', e.target.checked ? 'on' : 'off');
  render();
  watchReplies(true);
};
$('allCm').onclick = () => {
  if (!window.open('https://admin.blog.naver.com/AdminNaverCommentManageView.naver?blogId=' + S.myId, '_blank')) toast(POPUP_BLOCKED);
};
$('toPc').onclick = () => {
  localStorage.setItem('screen', 'pc'); // main.html이 보고 이 화면으로 다시 보내지 않는다
  api.go('main.html');
};

// ---------- 저장소 ----------
// 저장 방식 바꾸기와 SQL 접속 정보는 앱을 설치한 PC에서만 하는 일이라 여기에는 없다. moving은 account.js가 본다
let moving = false;

function showStore(msg) {
  const on = api.where() === 'db';
  $('useDb').hidden = api.mode() !== 'mssql' || on || !me.user || !!me.waiting;
  $('storeInfo').textContent = msg || (on && dbDown) || storeText(on);
  $('rsOpen').disabled = !me.admin;
}
function storeText(on) {
  if (api.mode() === 'json') return '이 휴대폰의 브라우저에만 저장합니다. PC나 다른 기기에서는 볼 수 없으니 백업 파일로 옮기세요. 같은 목록을 함께 보려면 앱을 설치한 PC의 설정에서 MSSQL로 옮겨야 합니다.';
  if (on) return 'MSSQL에 저장합니다. 연결한 브라우저와 기기가 모두 같은 목록을 씁니다.';
  return '지금은 이 브라우저에만 저장합니다.' + (me.user ? '' : ' 로그인하면 MSSQL의 목록을 볼 수 있습니다.');
}
async function useDb() {
  const ok = await api.use((there, here) => confirm(
    `MSSQL에 이웃 ${there.neighbors.length}명이 이미 저장돼 있어요. 그 목록을 쓸까요?\n`
    + `이 브라우저의 목록 ${here.neighbors.length}명은 합쳐지지 않아요. 필요하면 취소하고 먼저 백업해 주세요.`));
  if (ok) {
    dbDown = '';
    await reloadState();
    resetOld();
  }
  showAgain();
}
$('useDb').onclick = () => useDb().catch((e) => showStore(dbWhy(e)));

// 로그인이나 로그아웃한 뒤 화면을 새로 그린다. 로그인했으면 계정 창을 닫고 목록을 보여준다
function showAgain() {
  if ($('addDlg').open) showStore();
  if ($('userDlg').open && me.user) {
    $('userDlg').close();
    toast('로그인했어요.');
  }
  render();
  loadFeed();
}
// PC에서 이 화면을 열어 로그인했는데 아직 MSSQL에 연결하지 않은 경우
function openDbForm() {
  $('keyInfo').textContent = '로그인했어요. SQL 접속 정보는 PC 화면의 설정에서 넣어 주세요.';
}

// ---------- 백업과 초기화 ----------
$('bSave').onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(api.state(), null, 2)], { type: 'application/json' }));
  h('a', { href: url, download: `이웃목록-${new Date().toLocaleDateString('sv-SE')}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};
$('bLoad').onclick = () => $('bFile').click();
$('bFile').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const ask = `지금 담긴 이웃 ${S.neighbors.length}명과 완료 표시를 파일 내용으로 바꿀까요?`;
  try {
    const raw = JSON.parse(await file.text());
    if (S.neighbors.length && !confirm(ask)) return;
    await api.restore(raw);
  } catch (err) {
    return toast(err.db ? '불러오지 못했어요. ' + dbWhy(err) : '이웃 목록 파일을 읽지 못했어요.');
  } finally {
    e.target.value = '';
  }
  await startOver();
  toast(`이웃 ${S.neighbors.length}명을 불러왔어요.`);
};
// MSSQL이면 시스템 관리자만 할 수 있고, 서버도 권한을 다시 확인한다
$('rsOpen').onclick = async () => {
  const where = api.where() === 'db'
    ? '모든 기기와 계정이 함께 쓰는 MSSQL의 목록이 지워집니다.' : '이 브라우저에 저장된 목록만 지워집니다.';
  if (!confirm(`이웃 ${S.neighbors.length}명과 그룹, 완료 표시, 내 블로그 아이디를 모두 지울까요? ${where}\n되돌릴 수 없으니 필요하면 먼저 백업을 저장하세요.`)) return;
  try {
    await api.reset();
  } catch (e) {
    return toast(dbWhy(e));
  }
  await startOver();
  toast('초기화했어요.');
};
// 목록이 통째로 바뀐 뒤 처음부터 다시 보여준다
async function startOver() {
  await reloadState();
  group = null;
  blog = '';
  gathered = false;
  resetOld();
  if ($('addDlg').open) $('addDlg').close(); else loadFeed();
}
