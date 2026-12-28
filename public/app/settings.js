// 설정 창: 이웃 그룹, 댓글 관리, 테마, 저장소, 기타(업데이트, 켜고 끄기)
let pane = 'group'; // 오른쪽에 보여줄 것: 이웃 그룹(group), 네이버 댓글 관리(comments), 저장소(store), 기타(etc)
let group = null; // 보고 있는 그룹
let gathered = false; // 이웃을 새로 담았는지
const picked = new Set(); // 체크한 이웃

const members = () => S.neighbors.filter((n) => (n.group || '') === group);
const say = (msg) => { $('addCount').textContent = msg; };

function openAdd() {
  if (!$('addDlg').open) pane = dbDown ? 'store' : 'group'; // 열려 있으면 보던 내용을 그대로 둔다
  picked.clear();
  group = firstGroup();
  $('myId').value = S.myId || '';
  $('addText').value = '';
  document.querySelector(`#themes input[value=${themePref()}]`).checked = true;
  showSwitches();
  showStore();
  showVersion();
  loadStore();
  say('');
  renderGroups();
  if (!$('addDlg').open) $('addDlg').showModal();
  if (pane === 'group') $(group === null ? 'gName' : 'addText').focus();
}
// 피드에서 보던 그룹, 아니면 마지막에 본 그룹부터 보여준다
function firstGroup() {
  const list = groupList();
  if (blog.startsWith('g:') && list.includes(blog.slice(2))) return blog.slice(2);
  return list.includes(group) ? group : list[0] ?? null;
}

$('import').onclick = $('add').onclick = openAdd;
$('addDone').onclick = () => $('addDlg').close();
$('addDlg').onclose = () => {
  moving = editing = false;
  closeAdmin();
  closeBuddy();
  const was = mine();
  if (gathered) blog = group && members().length ? 'g:' + group : ''; // 새로 담은 그룹을 바로 보여준다
  gathered = false;
  if (was !== mine()) select(null);
  render();
  loadFeed();
};

// ---------- 그리기 ----------
function renderGroups() {
  renderMenu();
  renderPane();
  if (group !== null) renderMembers();
}

function renderMenu() {
  $('groups').replaceChildren(...groupList().map((g) => {
    const count = S.neighbors.filter((n) => (n.group || '') === g).length;
    return h('button', { 'aria-pressed': String(pane === 'group' && g === group), onclick: () => openGroup(g) },
      h('span', {}, label(g)), h('span', {}, count + '명'));
  }));
  $('allCm').disabled = !S.myId;
  $('allCm').title = S.myId ? '' : '내 블로그 아이디를 먼저 적어주세요';
  $('allCm').setAttribute('aria-pressed', pane === 'comments');
  $('stOpen').setAttribute('aria-pressed', pane === 'store');
  $('etcOpen').setAttribute('aria-pressed', pane === 'etc');
}
function openGroup(g) {
  pane = 'group';
  group = g;
  picked.clear();
  say('');
  renderGroups();
  $('addText').focus();
}

function renderPane() {
  $('cMain').hidden = pane !== 'comments';
  $('sMain').hidden = pane !== 'store';
  $('etcMain').hidden = pane !== 'etc';
  $('gNone').hidden = pane !== 'group' || group !== null;
  $('gMain').hidden = pane !== 'group' || group === null;
  $('stNote').textContent = '';
  if (pane !== 'comments') closeAdmin();
}

function renderMembers() {
  const list = members();
  const others = S.groups.filter((g) => g !== group);
  $('gTitle').textContent = label(group);
  $('gDel').hidden = !group || list.length > 0;
  $('mTitle').textContent = `담은 이웃 ${list.length}명`;
  $('members').replaceChildren(...list.map(memberRow));
  $('mMove').replaceChildren(
    h('option', { value: '' }, '다른 그룹으로'),
    ...others.map((g) => h('option', { value: 'g:' + g }, g)));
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
  $('mCnt').textContent = picked.size || '';
  $('mDel').setAttribute('aria-label', picked.size ? `선택한 ${picked.size}명 삭제` : '선택 삭제');
}

// ---------- 그룹 ----------
$('newGroup').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('gName').value.trim();
  if (!name) return $('gName').focus();
  $('addText').disabled = true; // 만드는 동안 이전 그룹에 붙여넣어지지 않게
  const r = await update('addGroup', { name });
  $('addText').disabled = false;
  if (!r) return;
  $('gName').value = '';
  group = r.name;
  pane = 'group';
  await reloadState();
  picked.clear();
  say('');
  renderGroups();
  $(S.myId ? 'addText' : 'myId').focus();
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
  await reloadState();
  renderGroups();
  const notes = [`‘${label(to)}’에 ${r.added}명을 새로 담았어요.`];
  if (r.same) notes.push(`겹친 ${r.same}명은 건너뛰었어요.`);
  if (r.other) notes.push(`${r.other}명은 이미 다른 그룹에 있어요.`);
  say(notes.join(' '));
}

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
  say('복사한 내용에 블로그 링크가 없어요. 다른 버튼(모바일 목록 / PC 관리)으로 연 화면에서 복사해 보세요.');
};
$('addOk').onclick = async () => {
  const ids = extractIds($('addText').value);
  if (!ids.length) return say('블로그 아이디나 주소를 찾지 못했어요.');
  $('addText').value = '';
  await addIds(ids);
};

// 이웃 목록은 네이버 창에서 연다. 로그인도 그 창에서만 하고, 이 앱은 네이버 비밀번호를 받지 않는다.
let buddyWin = null;
function closeBuddy() {
  buddyWin?.close();
  buddyWin = null;
}
async function openNaver(url, size) {
  const id = extractIds($('myId').value)[0];
  if (!id) {
    say('내 블로그 아이디를 먼저 적어주세요.');
    return $('myId').focus();
  }
  $('myId').value = id;
  buddyWin = window.open(url + id, 'naver-buddy', size);
  if (buddyWin) buddyWin.focus(); else say(POPUP_BLOCKED);
  if (id !== S.myId && await update('myId', { id })) {
    await reloadState();
    renderGroups();
  }
}
$('openM').onclick = () => openNaver('https://m.blog.naver.com/BuddyList.naver?blogId=', 'width=560,height=850');
$('openPc').onclick = () => openNaver('https://admin.blog.naver.com/BuddyListManage.naver?blogId=', 'width=1200,height=850');
$('myId').onkeydown = (e) => {
  if (e.key === 'Enter') $('openM').click();
};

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
  picked.clear();
  await reloadState();
  renderGroups();
  say(`${ids.length}명을 ‘${to}’ 그룹으로 옮겼어요.`);
};
$('mDel').onclick = async () => {
  const ids = [...picked];
  const from = group;
  if (!await update('removeNeighbors', { ids })) return;
  picked.clear();
  await reloadState();
  renderGroups();
  if (current && ids.includes(current.owner)) select(null);
  say(`${ids.length}명을 삭제했어요.`);
  $('addCount').append(' ', h('button', { className: 'plain', onclick: () => addIds(ids, from) }, '취소'));
};

// ---------- 전체 댓글 관리 ----------
let adminWin = null;
function closeAdmin() {
  adminWin?.close();
  adminWin = null;
}
function showAdmin() {
  if (adminWin && !adminWin.closed) return adminWin.focus();
  const url = 'https://admin.blog.naver.com/AdminNaverCommentManageView.naver?blogId=' + S.myId;
  adminWin = dock($('cMain'), url, 'naver-admin');
  $('cInfo').textContent = adminWin
    ? '안 보이면 이 화면 뒤에 있는 것입니다.'
    : '팝업이 차단됐어요. 주소창 옆에서 이 페이지의 팝업을 허용한 뒤 아래 버튼을 눌러 주세요.';
}
$('cShow').onclick = showAdmin;
$('allCm').onclick = () => {
  pane = 'comments';
  renderGroups();
  showAdmin();
};

// ---------- 화면 테마 ----------
$('themes').onchange = (e) => {
  localStorage.setItem('theme', e.target.value);
  applyTheme();
};

// ---------- 기타: 켜고 끄기 ----------
$('etcOpen').onclick = () => {
  pane = 'etc';
  renderGroups();
};
function showSwitches() {
  $('autoBox').hidden = !winMode();
  for (const [name, on] of [['auto', autoClose()], ['reply', repliesOn()]]) {
    $(name + 'Sw').checked = on;
    $(name + 'Text').textContent = on ? '켜기' : '끄기';
  }
}
$('autoSw').onchange = (e) => {
  localStorage.setItem('autoClose', e.target.checked ? 'on' : 'off');
  showSwitches();
  if (autoClose()) closeComment(); // 남아 있던 댓글창도 바로 닫는다
  else renderSide();
};
$('replySw').onchange = (e) => {
  localStorage.setItem('replies', e.target.checked ? 'on' : 'off');
  showSwitches();
  render();
  watchReplies(true);
};

// ---------- 기타: 업데이트 ----------
// iis-connect.bat이 등록해 둔 주소로 update.bat을 실행한다. 버전 비교는 검은 창(update.ps1)이 하고,
// 여기서는 iis-connect.ps1이 남긴 version.json이 바뀌면 화면을 새로 연다
async function appliedVersion() {
  try {
    const r = await fetch('version.json', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}
async function showVersion() {
  const v = await appliedVersion();
  $('upVer').textContent = !v?.commit ? '적용된 버전: 기록 없음'
    : `적용된 버전: ${v.commit.slice(0, 7)}\n코드 날짜: ${v.date}${v.changed ? '\n커밋하지 않은 수정 포함' : ''}`;
  return v;
}
// 새 버전이 적용되면 그 버전을, 90초 안에 바뀌지 않으면 null을 돌려준다
async function waitForUpdate(before) {
  for (const end = Date.now() + 90000; Date.now() < end;) {
    await new Promise((ok) => setTimeout(ok, 2000));
    const now = await appliedVersion(); // 반영하는 동안 IIS가 잠깐 응답하지 않을 수 있다
    if (now && now.at !== before?.at) return now;
  }
  return null;
}
$('upRun').onclick = async () => {
  await loadMe();
  if (!me.admin || !me.pc) return;
  $('upRun').disabled = true;
  const before = await showVersion();
  location.href = 'friendpost-update:run';
  $('upInfo').textContent = '브라우저와 Windows가 물으면 허용해 주세요. 적용된 버전과 비교한 결과는 검은 창에 나오고, 새 버전이 적용되면 이 화면이 자동으로 다시 열립니다.';
  const now = await waitForUpdate(before);
  if (now) {
    sessionStorage.setItem('friendpost-patched', now.commit ? `${now.commit.slice(0, 7)} (${now.date})` : '새');
    return location.reload();
  }
  $('upInfo').textContent = '적용된 버전이 바뀌지 않았어요. 검은 창이 저절로 닫혔다면 이미 최신이고, 열려 있다면 거기에 멈춘 이유가 있습니다. 창이 뜨지 않았다면 update.bat을 직접 실행해 주세요.';
  $('upRun').disabled = false;
};

// ---------- 저장 방식 ----------
let config = null; // 이 PC에 저장된 MSSQL 접속 정보. 시스템 관리자일 때만 받고, 받기 전에는 null
let editing = false; // 접속 정보 바꾸기를 눌러 입력 칸을 연 상태
let moving = false; // JSON에서 MSSQL로 옮기려고 첫 계정을 만드는 중

$('stOpen').onclick = () => {
  pane = 'store';
  renderGroups();
};

// 로그인 상태와 접속 정보를 받아 저장 방식을 다시 그린다
async function loadStore() {
  try {
    await loadMe();
    if (api.mode() === 'mssql' && me.admin && me.pc) await loadConfig();
    showStore();
  } catch (e) {
    editing = true; // 접속 정보를 읽지 못하면 다시 입력할 수 있게 한다
    showStore(dbWhy(e));
  }
}

// JSON이면 MSSQL로 옮기기를, MSSQL이면 이 PC의 시스템 관리자에게 접속 정보만 보여준다
function showStore(msg) {
  const sql = api.mode() === 'mssql' || moving;
  const on = api.where() === 'db';
  const owner = me.admin && me.pc;
  const ready = !!config?.ready;
  const form = editing || !!dbDown || (config && !ready); // 연결돼 있으면 정보만 보여주고, 바꿀 때만 입력 칸을 연다
  $('jsonBox').hidden = sql;
  $('mvOff').hidden = !moving;
  $('toSql').disabled = !me.pc;
  $('dbForm').hidden = !sql || !owner || !form;
  $('dbCancel').hidden = !editing || !ready;
  $('dbNow').hidden = !sql || !owner || form || !ready;
  $('useDb').hidden = !sql || on || !me.user || me.waiting || (owner && !ready);
  if (ready) {
    $('nowServer').textContent = config.server;
    $('nowUser').textContent = config.user;
    $('nowName').textContent = config.database;
  }
  $('storeInfo').textContent = msg || (on && dbDown) || (sql && !moving ? storeText(on, owner && !ready) : '');
}
function storeText(on, needConfig) {
  if (on) return 'MSSQL에 저장합니다. 연결한 브라우저와 기기가 모두 같은 목록을 씁니다.';
  if (needConfig) return 'SQL Server 정보를 입력해 주세요. 연결되기 전까지는 이 브라우저에만 저장합니다.';
  return '지금은 이 브라우저에만 저장합니다.' + (me.user ? '' : ' 로그인하면 MSSQL의 목록을 볼 수 있습니다.');
}

// 로그인이나 저장 방식이 바뀐 뒤 화면을 새로 그린다. 설정 창이 열려 있으면 그 창도 다시 채운다.
function showAgain() {
  if ($('addDlg').open) return openAdd();
  render();
  loadFeed();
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

// 옮기기는 저장소 안에서 시스템 관리자 계정 만들기부터 시작한다. 계정을 만들기 전에 닫거나 취소하면 JSON 그대로다.
$('toSql').onclick = async () => {
  try { await api.setup(); } catch (e) { return showStore(dbWhy(e)); }
  moving = true;
  await loadMe();
  showStore();
  $('keyUser').focus();
};
$('mvOff').onclick = async () => {
  moving = false;
  await loadMe();
  showStore();
};

// ---------- SQL 접속 정보 ----------
// 로그인했는데 아직 MSSQL에 연결하지 않았으면 account.js가 부른다
function openDbForm() {
  $('userDlg').close();
  if (!$('addDlg').open) openAdd();
  pane = 'store';
  renderGroups();
}
async function loadConfig() {
  config = await api.dbConfig();
  if (!editing) fillConfig();
}
// 저장된 접속 정보를 비밀번호만 빼고 채운다
function fillConfig() {
  if (!config.ready) return;
  $('dbServer').value = config.server;
  $('dbUser').value = config.user;
  $('dbName').value = config.database;
}
$('dbEdit').onclick = () => {
  editing = true;
  fillConfig();
  showStore();
  $('dbPass').focus();
};
$('dbCancel').onclick = () => {
  editing = false;
  $('dbPass').value = '';
  showStore();
};
$('dbForm').onsubmit = async (e) => {
  e.preventDefault();
  const info = { server: $('dbServer').value, user: $('dbUser').value, database: $('dbName').value };
  $('dbGo').disabled = true;
  $('storeInfo').textContent = '연결하는 중…';
  try {
    await api.dbConnect({ ...info, password: $('dbPass').value });
    $('dbPass').value = '';
    config = { ready: true, ...info };
    editing = false;
    if (api.where() === 'db') {
      await start();
      openAdd();
    } else {
      await useDb();
    }
  } catch (err) {
    showStore(dbWhy(err));
  }
  $('dbGo').disabled = false;
};

// ---------- 백업 ----------
$('bSave').onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(api.state(), null, 2)], { type: 'application/json' }));
  h('a', { href: url, download: `이웃목록-${new Date().toLocaleDateString('sv-SE')}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};
$('bLoad').onclick = () => $('bFile').click();
$('bFile').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const ask = `지금 담긴 이웃 ${S.neighbors.length}명과 완료 표시를 파일 내용으로 바꿀까요?`;
  if (S.neighbors.length && !confirm(ask)) return;
  try {
    await api.restore(JSON.parse(await file.text()));
  } catch (err) {
    return toast(err.db ? '불러오지 못했어요. ' + dbWhy(err) : '이웃 목록 파일을 읽지 못했어요.');
  }
  await reloadState();
  group = null;
  openAdd();
  $('stNote').textContent = `이웃 ${S.neighbors.length}명을 불러왔어요.`;
  toast($('stNote').textContent);
};

// ---------- 초기화 ----------
// MSSQL이면 시스템 관리자만 할 수 있고, 서버도 권한을 다시 확인한다
$('rsOpen').onclick = () => {
  const done = Object.keys(S.marks || {}).length;
  $('rsInfo').textContent = `이웃 ${S.neighbors.length}명과 그룹 ${S.groups.length}개, 완료 표시 ${done}개, 내 블로그 아이디가 지워집니다. 되돌릴 수 없으니 필요하면 먼저 백업을 저장하세요.\n`
    + (api.where() === 'db'
      ? '모든 기기와 계정이 함께 쓰는 MSSQL의 목록이 지워집니다. 계정과 SQL 접속 정보는 그대로 둡니다.'
      : '이 브라우저에 저장된 목록만 지워집니다.');
  $('rsErr').textContent = '';
  $('rsDlg').showModal();
};
$('rsNo').onclick = () => $('rsDlg').close();
$('rsYes').onclick = async () => {
  $('rsYes').disabled = true;
  try {
    await api.reset();
    $('rsDlg').close();
    await reloadState();
    group = null;
    blog = '';
    resetOld();
    openAdd();
    $('stNote').textContent = '초기화했어요.';
  } catch (e) {
    $('rsErr').textContent = dbWhy(e);
  }
  $('rsYes').disabled = false;
};
