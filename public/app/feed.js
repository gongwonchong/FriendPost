// 왼쪽 피드: 이웃 새 글과 내 글 목록
const PAGE = 150; // 한 번에 보여줄 글 수
const TABS = { todo: '남음', done: '완료', skip: '넘김' };
const ME = 'me:'; // blog가 이 값이면 내 블로그를 보는 중. 이웃 피드와 따로 본다

const feed = new Map(); // 블로그 아이디 -> 받은 글
let tab = 'todo';
let blog = ''; // 고른 이웃. 비어 있으면 전체, 'g:이름'이면 그룹
let limit = PAGE;
let loading = false;

const mine = () => blog === ME;
const status = (p) => S.marks[p.key]?.status || 'todo';
const groupOf = (id) => S.neighbors.find((n) => n.id === id)?.group || '';
const label = (g) => g || '그룹 없음';
function groupList() {
  const loose = S.neighbors.some((n) => !n.group);
  return loose ? [...S.groups, ''] : S.groups;
}

// ---------- 내 글 ----------
// RSS로 받은 최근 글 뒤에 오래된 글을 이어 붙인다
let old;
function resetOld() {
  old = { id: S.myId, page: 0, posts: [], done: false, busy: false, error: '' };
}
resetOld();

function myPosts() {
  const b = feed.get(S.myId);
  const byNo = new Map((b?.posts || []).map((p) => [p.logNo, p]));
  for (const p of old.posts) {
    const recent = byNo.get(p.logNo);
    byNo.set(p.logNo, recent ? { ...recent, comments: p.comments ?? recent.comments } : p);
  }
  return [...byNo.values()]
    .map((p) => ({ ...p, owner: S.myId, name: b?.name || S.myId }))
    .sort((x, y) => y.date - x.date);
}

async function loadOlder() {
  if (!mine() || !S.myId || loading) return;
  if (old.id !== S.myId) resetOld();
  if (old.busy || old.done) return;
  const o = old;
  const before = myPosts().length;
  o.busy = true;
  o.error = '';
  render();
  try {
    // 앞쪽 목록은 최근 글과 겹치므로, 새로 보일 글이 나올 때까지 넘긴다
    do {
      const d = await api.myPosts(o.page + 1);
      if (o !== old) return;
      o.page++;
      o.posts.push(...d.posts);
      o.done = d.done;
    } while (!o.done && myPosts().length === before && o.page < 5);
  } catch (e) {
    o.error = e.message || '오래된 글을 받지 못했어요';
  }
  o.busy = false;
  if (o === old && mine()) render();
  watchReplies();
}

// ---------- 보여줄 글 고르기 ----------
function neighborPosts() {
  const seen = new Set();
  return S.neighbors
    .map((n) => feed.get(n.id))
    .filter(Boolean)
    .flatMap((b) => b.posts.map((p) => ({ ...p, owner: b.id, name: b.name || b.id })))
    .filter((p) => !seen.has(p.key) && seen.add(p.key))
    .sort((a, b) => b.date - a.date);
}

// 기간과 검색어에 맞는 글
function inScope() {
  const days = mine() ? 0 : Number($('days').value);
  const since = days ? Date.now() - days * 864e5 : 0;
  const q = $('q').value.trim().toLowerCase();
  const found = (p) => !q || (p.title + ' ' + p.excerpt).toLowerCase().includes(q);
  return (mine() ? myPosts() : neighborPosts()).filter((p) => p.date >= since && found(p));
}

// 고른 이웃이나 그룹의 글인지
function inSelection(p) {
  if (!blog || mine()) return true;
  return p.owner === blog || (blog.startsWith('g:') && groupOf(p.owner) === blog.slice(2));
}

const visible = () => inScope().filter((p) => inSelection(p) && (mine() || status(p) === tab));

// ---------- 그리기 ----------
function ago(t) {
  const m = Math.floor((Date.now() - t) / 6e4);
  if (m < 1) return '방금';
  if (m < 60) return m + '분 전';
  if (m < 1440) return Math.floor(m / 60) + '시간 전';
  if (m < 10080) return Math.floor(m / 1440) + '일 전';
  return new Date(t).toLocaleDateString('ko-KR');
}

function render() {
  if (!mine()) renderBlogSel();
  $('vNb').setAttribute('aria-pressed', !mine());
  $('vMe').setAttribute('aria-pressed', mine());
  for (const id of ['blogSel', 'days', 'tabs', 'add']) $(id).hidden = mine();
  $('vName').textContent = mine() ? '내 블로그' : '서로이웃 피드';
  renderTabs();
  renderList();
  showReplies();
}

let blogSig = '';
function renderBlogSel() {
  // 목록이 그대로면 다시 만들지 않는다 (펼쳐 둔 선택 상자가 닫히지 않게)
  const sig = JSON.stringify([S.groups, S.neighbors.map((n) => [n.id, n.name, n.group])]);
  if (sig !== blogSig) {
    blogSig = sig;
    $('blogSel').replaceChildren(h('option', { value: '' }, '담은 이웃 전체'), ...groupList().map(groupOptions));
  }
  $('blogSel').value = blog;
  if ($('blogSel').selectedIndex < 0) {
    blog = '';
    $('blogSel').value = '';
  }
}
function groupOptions(g) {
  const inGroup = S.neighbors.filter((n) => (n.group || '') === g);
  return h('optgroup', { label: label(g) },
    h('option', { value: 'g:' + g }, `${label(g)} 모두`),
    ...inGroup.map((n) => h('option', { value: n.id }, n.name || n.id)));
}

function renderTabs() {
  const posts = inScope().filter(inSelection);
  $('tabs').replaceChildren(...Object.entries(TABS).map(([k, name]) => {
    const count = posts.filter((p) => status(p) === k).length;
    const onclick = () => { tab = k; limit = PAGE; render(); };
    return h('button', { 'aria-pressed': String(tab === k), onclick }, `${name} ${count}`);
  }));
}

function renderList() {
  const posts = visible();
  const shown = mine() ? posts : posts.slice(0, limit);
  const rows = posts.length ? shown.map(postRow) : [emptyList()];
  if (mine()) {
    if (S.myId && !loading) rows.push(olderRow());
  } else if (posts.length > limit) {
    rows.push(moreRow(posts.length - limit));
  }
  $('list').replaceChildren(...rows);
}

function postRow(p) {
  const comments = typeof p.comments === 'number' ? h('b', { className: 'cm' }, `댓글 ${p.comments}`) : null;
  const left = leftOf(p) ? h('b', { className: 'left' }, `답글 안 단 댓글 ${leftOf(p)}`) : null;
  const image = p.image
    ? h('img', { src: p.image, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', onerror() { this.remove(); } })
    : null;
  return h('button', { className: 'post' + (current?.key === p.key ? ' on' : ''), 'data-key': p.key, onclick: () => select(p) },
    h('span', { className: 'tx' },
      h('span', { className: 'tt' }, p.title),
      h('span', { className: 'meta' }, `${mine() ? '' : p.name + ', '}${ago(p.date)}`, comments, left)),
    image);
}

function moreRow(left) {
  const onclick = () => { limit += PAGE; render(); };
  return h('button', { className: 'more', onclick }, `${left}개 더 보기`);
}

function olderRow() {
  if (old.id === S.myId && old.done) return h('div', { className: 'more' }, '마지막 글까지 불러왔어요.');
  if (old.busy) return h('div', { className: 'more' }, '오래된 글을 불러오는 중이에요.');
  return h('button', { className: 'more', onclick: loadOlder }, old.error ? old.error + ' 다시 시도' : '오래된 글 더 보기');
}

// 글이 없을 때 까닭과 다음에 할 일을 보여준다
function emptyList() {
  const box = (...kids) => h('div', { className: 'empty' }, ...kids);
  const text = (msg) => h('p', {}, msg);
  const main = (name, onclick) => h('button', { className: 'primary', onclick }, name);
  const button = (name, onclick) => h('button', { onclick }, name);

  if (mine()) {
    if (!S.myId) return box(text('내 블로그 아이디를 먼저 적어주세요.'), main('아이디 적기', openAdd));
    return box(loading ? '글을 불러오는 중이에요.' : feed.get(S.myId)?.error || '글이 없어요.');
  }
  if (dbDown) {
    const canLogin = !$('userOpen').hidden && !me.user;
    return box(text(dbDown), main('다시 시도', start),
      canLogin ? button('로그인', () => openUser()) : button('설정 열기', openAdd));
  }
  if (!S.neighbors.length) {
    return box(text('서로이웃 그룹을 담으면 새 글이 여기에 모입니다.'), main('이웃 담기', openAdd),
      button('백업 불러오기', () => $('bLoad').click()));
  }
  if (tab !== 'todo') return box('이 조건에 해당하는 글이 없어요.');
  return box(loading ? '글을 불러오는 중이에요.' : '이 조건에 남은 글이 없어요. 기간을 넓히면 더 볼 수 있습니다.');
}

// ---------- 완료와 넘김 ----------
function setMark(key, st) {
  if (st) S.marks[key] = { status: st }; else delete S.marks[key];
  update('mark', { key, status: st });
}

const MARKED = { done: '완료로 옮겼어요.', skip: '넘김으로 옮겼어요.' };
function mark(p, st) {
  const before = visible();
  const i = before.findIndex((x) => x.key === p.key);
  const prev = S.marks[p.key]?.status || null;
  setMark(p.key, st);
  select(i < 0 ? null : before[i + 1] || before[i - 1] || null); // 다음 글로 넘어간다
  toast(MARKED[st] || '남음으로 되돌렸어요.', '취소', () => { setMark(p.key, prev); select(p); });
}

// ---------- 새 글 받기 ----------
function feedScope() {
  if (mine()) return { mine: true };
  return blog.startsWith('g:') ? { group: blog.slice(2) } : {};
}

function keepBlogs(blogs) {
  for (const b of blogs) {
    feed.set(b.id, b);
    const n = S.neighbors.find((x) => x.id === b.id);
    if (n && b.name) n.name = b.name;
  }
}

function feedNote(d) {
  if (d.pending > 0) return `새 글 확인 중 ${d.total - d.pending} / ${d.total}명`;
  const now = new Date().toLocaleTimeString('ko-KR', { timeStyle: 'short' }) + ' 기준';
  if (d.counting) return now + ', 댓글 수 확인 중';
  return d.countError ? `${now}, 댓글 수를 받지 못했어요 (${d.countError})` : now;
}

let loadRun = 0;
async function loadFeed(force) {
  const run = ++loadRun; // 다른 그룹을 고르면 앞서 돌던 확인은 멈춘다
  const scope = feedScope();
  let since = 0, start = true;
  loading = true;
  $('refresh').disabled = true;
  render();
  watchReplies(force);
  try {
    for (;;) {
      const d = api.feed({ ...scope, since, start, force });
      keepBlogs(d.blogs);
      since = d.seq;
      start = false;
      loading = d.pending > 0;
      $('updated').textContent = feedNote(d);
      if (d.blogs.length || !loading) render();
      $('refresh').disabled = loading;
      if (!loading && !d.counting) break;
      await new Promise((ok) => setTimeout(ok, 500));
      if (run !== loadRun) return;
    }
  } catch {
    if (run !== loadRun) return;
    loading = false;
    $('updated').textContent = '불러오지 못했어요';
    toast('글을 불러오지 못했어요. 새로고침해 보세요.');
    render();
  }
  $('refresh').disabled = false;
}

// ---------- 버튼 ----------
let lastBlog = ''; // 내 블로그를 보기 전에 고른 이웃
function showView(toMine) {
  if (toMine === mine()) return;
  if (toMine) lastBlog = blog;
  blog = toMine ? ME : lastBlog;
  limit = PAGE;
  select(null);
  loadFeed();
}
$('vNb').onclick = () => showView(false);
$('vMe').onclick = () => showView(true);

$('q').oninput = $('days').onchange = () => {
  limit = PAGE;
  render();
};
$('blogSel').onchange = (e) => {
  blog = e.target.value;
  limit = PAGE;
  render();
  if (!blog || blog.startsWith('g:')) loadFeed();
};
$('refresh').onclick = async () => {
  if (mine()) resetOld();
  if (dbDown) return start();
  await pullState();
  loadFeed(true);
};
$('list').addEventListener('scroll', () => {
  const el = $('list');
  if (mine() && !old.error && el.scrollTop + el.clientHeight > el.scrollHeight - 300) loadOlder();
});

// 파비콘을 못 불러오면 직접 그린 아이콘으로 대신한다
function noFav() {
  $('fav').hidden = true;
  $('favAlt').hidden = false;
}
$('fav').onerror = noFav;
if ($('fav').complete && !$('fav').naturalWidth) noFav();
