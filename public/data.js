// 이웃 새 글의 데이터 쪽: 네이버 글 받기, 이웃 목록 저장. 화면(index, install, main.html)은 아래 api만 쓴다.
'use strict';
const api = (() => {
const CACHE_MS = 5 * 60 * 1000;
const ID_RE = /^[a-z0-9_-]{2,40}$/i;
const KEY_RE = /^[a-z0-9_-]{2,40}\/\d{1,20}$/i;

// ---------- 저장 ----------
// 이웃 목록과 완료 표시는 이 브라우저(localStorage)에 JSON으로 둔다. MSSQL을 고르면 DB(store.ashx)에 둔다
const STORE = 'friendpost';
const EMPTY = { myId: '', groups: [], neighbors: [], marks: {} };
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
// 백업 파일처럼 밖에서 온 데이터는 아는 모양만 받아들인다
function clean(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.neighbors)) throw new Error('이웃 목록 파일이 아니에요');
  const out = structuredClone(EMPTY);
  if (ID_RE.test(raw.myId || '')) out.myId = raw.myId;
  const names = [...(Array.isArray(raw.groups) ? raw.groups : []), ...raw.neighbors.map((n) => n?.group)];
  out.groups = [...new Set(names.map((g) => str(g, 30)).filter(Boolean))];
  const seen = new Set();
  for (const n of raw.neighbors) {
    if (typeof n?.id !== 'string' || !ID_RE.test(n.id) || seen.has(n.id.toLowerCase())) continue;
    seen.add(n.id.toLowerCase());
    out.neighbors.push({ id: n.id, name: str(n.name, 200), group: str(n.group, 30) });
  }
  for (const [key, m] of Object.entries(raw.marks || {})) {
    if (KEY_RE.test(key) && (m?.status === 'done' || m?.status === 'skip')) out.marks[key] = { status: m.status, at: Number(m.at) || 0 };
  }
  return out;
}
let state = structuredClone(EMPTY);
const WHERE = 'friendpost-store';
let where = localStorage.getItem(WHERE) === 'db' ? 'db' : 'browser';
let rev = null; // DB에서 마지막으로 받은 번호. 아직 받지 못했으면 null
let chain = Promise.resolve(); // DB 저장은 한 번에 하나씩 차례로 한다
// 다른 탭에서 바꾼 내용을 덮어쓰지 않도록, 고치기 직전에 항상 다시 읽는다
function load() {
  if (where === 'db') return true; // DB는 바꿀 때마다 번호를 확인하므로 받아 둔 것을 쓴다
  const text = localStorage.getItem(STORE);
  if (text) state = { ...structuredClone(EMPTY), ...JSON.parse(text) };
  return !!text;
}
function save() { localStorage.setItem(STORE, JSON.stringify(state)); }
async function db(method, query = '', body) {
  const fail = (code, why = '') => Object.assign(new Error('db ' + code), { db: true, code, why });
  let res;
  try {
    res = await fetch('store.ashx' + query, { method, body, headers: { 'X-FriendPost': '1', ...(body && { 'Content-Type': 'application/json' }) }, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(20000) });
  } catch { throw fail(0); }
  if (!res.ok) throw fail(res.status, await res.json().then((x) => x.error, () => ''));
  try { return await res.json(); } catch { throw fail(0); }
}
async function pull() {
  const d = await db('GET');
  state = d.data ? clean(d.data) : structuredClone(EMPTY);
  rev = d.rev;
}
const queued = (job) => { const p = chain.then(job); chain = p.catch(() => {}); return p; };
// 고친 내용을 저장한다. DB에서 그 사이 다른 브라우저가 먼저 바꿨으면 새로 받아 그 위에 다시 적용한다.
function change(fn) {
  if (where !== 'db') { load(); const r = fn(); save(); return r; }
  return queued(async () => {
    if (rev === null) await pull();
    for (let tries = 0; ; tries++) {
      const before = structuredClone(state);
      try {
        const r = fn();
        rev = (await db('POST', '?rev=' + rev, JSON.stringify(state))).rev;
        return r;
      } catch (e) {
        state = before;
        if (e.code !== 409 || tries > 4) throw e;
        await pull();
      }
    }
  });
}
// 저장 방식(json, mssql). 계정이나 DB 연결을 만들어 두었으면 MSSQL이다.
// 서버에 묻지 못하면 오류를 낸다. DB를 쓰던 화면은 옛 목록을 보여주지 않도록 MSSQL로 두고, 아니면 JSON으로 쓴다.
let mode = '';
async function setup() {
  let info;
  try { info = await db('GET', '?me'); } catch (e) { mode = where === 'db' ? 'mssql' : 'json'; throw e; }
  mode = info.account || info.ready ? 'mssql' : 'json';
  if (mode === 'json' && where === 'db') { // JSON으로 되돌린 경우. 나중에 다시 옮기면 새로 연결한다
    where = 'browser';
    rev = null;
    localStorage.setItem(WHERE, where);
    load();
  }
  return info;
}
async function init() {
  if (where !== 'db') load(); // 브라우저 저장은 설치 방식을 몰라도 바로 쓸 수 있다
  try { await setup(); } catch (e) { if (where === 'db') throw e; }
  if (where === 'db') await queued(pull); else load();
}
// 다른 브라우저에서 바꾼 내용이 있으면 받아 온다
async function refresh() {
  if (where !== 'db') return;
  await queued(pull);
}
// DB의 목록을 쓰기 시작한다. DB가 비어 있으면 이 브라우저의 목록을 옮기고, 이미 있으면 choose(DB 목록)에게 물어본다.
const use = (choose) => queued(async () => {
  if (where === 'db') return true;
  load();
  const mine = structuredClone(state);
  try {
    await pull();
    if (rev === 0) rev = (await db('POST', '?rev=0', JSON.stringify(state = mine))).rev;
    else if (mine.neighbors.length && !choose(state, mine)) throw null;
  } catch (e) { state = mine; rev = null; if (e) throw e; return false; }
  where = 'db';
  localStorage.setItem(WHERE, where);
  return true;
});

// 서버가 알려준 이유를 화면에 보여줄 말로 바꾼다
const WHY = {
  setup: '설정의 저장소 관리에서 MSSQL 주소와 아이디, 비밀번호를 입력해 주세요.',
  remote: 'SQL 접속 정보는 앱을 설치한 PC에서만 바꿀 수 있어요.',
  noaccount: '아직 계정이 없어요. 앱을 설치한 PC에서 오른쪽 위의 사용자 아이콘을 눌러 시스템 관리자 계정을 먼저 만들어 주세요.',
  signin: '오른쪽 위의 사용자 아이콘을 눌러 로그인해 주세요.',
  admin: '시스템 관리자만 할 수 있어요.',
  short: '아이디를 적고, 비밀번호는 8자 이상으로 정해 주세요.',
  exists: '이미 있는 아이디예요.',
  many: '지금은 가입을 더 받을 수 없어요. 시스템 관리자에게 알려 주세요.',
  nouser: '없는 계정이에요. 목록을 다시 열어 주세요.',
  self: '지금 로그인한 자기 계정은 바꾸거나 지울 수 없어요.',
  waiting: '가입했어요. 시스템 관리자가 권한을 주면 이웃 목록을 볼 수 있어요.',
  wrong: '아이디나 비밀번호가 맞지 않아요.',
  wrongnow: '지금 비밀번호가 맞지 않아요.',
  badcode: 'OTP 번호가 맞지 않아요. 새로 바뀐 번호로 다시 해 보고, 휴대폰과 설치한 PC의 시계가 맞는지 확인해 주세요.',
  wrongotp: '아이디나 OTP 번호가 맞지 않거나, OTP를 등록하지 않은 계정이에요. 한 번 쓴 번호는 다시 쓸 수 없어요.',
  otplocked: 'OTP 번호를 여러 번 틀려서 막혔어요. 한 시간 뒤에 다시 해 주세요.',
  locked: '여러 번 틀려서 잠시 막혔어요. 10분 뒤에 다시 해 주세요.',
  changed: '다른 브라우저와 동시에 바꿨어요. 다시 해 주세요.',
  login: '아이디나 비밀번호가 맞지 않거나, SQL Server가 SQL 로그인을 받지 않아요.',
  permission: '이 아이디로는 데이터베이스를 열거나 만들 수 없어요. 권한을 확인해 주세요.',
  server: 'SQL Server에 연결하지 못했어요. 주소와 실행 상태를 확인해 주세요.',
  write: '접속은 됐지만 접속 정보를 저장하지 못했어요. iis-connect.bat을 다시 실행해 주세요.',
  empty: '빈칸을 모두 채워 주세요.',
};
const why = (e) => WHY[e.why] || (/^query \d+$/.test(e.why) ? `SQL Server에 연결은 됐지만 목록을 읽거나 저장하지 못했어요. (SQL 오류 번호 ${e.why.slice(6)})` : '') || (e.code === 404 ? 'IIS의 ASP.NET 4.8 기능이 필수입니다. Windows 기능 켜기/끄기 → 인터넷 정보 서비스 → World Wide Web 서비스 → 응용 프로그램 개발 기능에서 켠 뒤 다시 해 주세요.' : 'MSSQL 저장 기능이 응답하지 않아요.');

// ---------- 설치 ----------
// 앱을 설치한 PC에서 저장 방식을 아직 정하지 않았으면 install.html을 거친다. 다른 기기는 바로 main.html을 쓴다.
const ASKED = 'friendpost-asked';
async function needInstall() {
  if (localStorage.getItem(ASKED) || where === 'db') return false;
  try { const info = await setup(); return info.pc && !info.ready; } catch { return /^(.+\.)?localhost$|^127\.0\.0\.1$/.test(location.hostname); }
}
const installed = () => localStorage.setItem(ASKED, '1');
// 업데이트한 뒤 브라우저에 남은 옛 화면이 열리지 않도록, 새것인지 확인하고 넘어간다
async function go(page) {
  await fetch(page, { cache: 'no-cache' }).catch(() => {});
  location.replace(page);
}

// ---------- 네이버에서 받기 ----------
// 브라우저는 네이버를 직접 읽을 수 없어(CORS) IIS가 아래에 쓰는 주소만 대신 받아 준다. 앱 폴더 기준 주소라 폴더 이름이나 도메인이 바뀌어도 된다. 이 PC의 쿠키는 보내지 않는다.
async function naver(path, ms) {
  const res = await fetch('naver/' + path, { headers: { 'X-FriendPost': '1' }, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error('응답 ' + res.status);
  return res;
}

// ---------- RSS ----------
function decode(s) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== '#') return named[e.toLowerCase()] ?? m;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });
}
function tag(xml, name) {
  const m = xml.match(new RegExp(`<${name}>\\s*(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([\\s\\S]*?))\\s*</${name}>`));
  return m ? (m[1] ?? m[2] ?? '') : '';
}
function parseRss(xml) {
  const head = xml.split('<item>')[0];
  const posts = [];
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const link = (tag(item, 'guid') || tag(item, 'link')).match(/blog\.naver\.com\/([\w-]+)\/(\d+)/);
    if (!link) continue;
    const html = tag(item, 'description');
    const img = html.match(/<img[^>]+src="([^"]+)"/i)?.[1] || '';
    posts.push({
      key: `${link[1]}/${link[2]}`, blogId: link[1], logNo: link[2],
      title: decode(tag(item, 'title')).trim() || '(제목 없음)',
      category: decode(tag(item, 'category')).trim(),
      excerpt: decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim(),
      image: /^https:\/\/[\w.-]+\.pstatic\.net\//.test(img) ? decode(img) : '',
      date: Date.parse(tag(item, 'pubDate')) || 0,
    });
  }
  return { name: decode(tag(head, 'title')).trim(), posts };
}

// ---------- 댓글 수 ----------
// RSS에는 댓글 수가 없어 네이버 글 목록에서 받는다 (공식 API가 아니라 막히거나 바뀔 수 있다)
let countError = '';
let counting = false;
const toCount = (v) => (/^\d+$/.test(String(v ?? '')) ? Number(v) : null);
const reason = (e) => (e.name === 'TimeoutError' ? '응답이 늦음' : e.name === 'SyntaxError' ? '형식이 다름' : e.message);
async function titleList(id, page) {
  const res = await naver(`list/${id}/${page}`, 15000);
  // 응답에 JSON 문법에 없는 \' 가 섞여 있다
  const data = JSON.parse((await res.text()).replace(/\\'/g, "'"));
  if (!Array.isArray(data.postList)) throw new Error('목록 없음');
  return data;
}
async function mobileList(id, page) {
  const res = await naver(`count/${id}/${page}`, 20000);
  const data = await res.json();
  const items = data.result?.items ?? data.items;
  if (!Array.isArray(items)) throw new Error('목록 없음');
  return items;
}
// 네이버는 댓글이 없는 글의 개수를 빈칸으로 준다. 같은 쪽에 숫자가 하나라도 있으면 빈칸은 0이다
function countMap(pairs) {
  const known = pairs.some(([, n]) => n !== null);
  return new Map(known ? pairs.map(([no, n]) => [no, n ?? 0]) : pairs);
}
// 두 경로를 차례로 써 보고, 둘 다 안 되면 각각의 이유를 남긴다
async function readCounts(id, page) {
  const ways = [
    ['PC', async () => (await titleList(id, page)).postList.map((p) => [String(p.logNo), toCount(p.commentCount)])],
    ['모바일', async () => (await mobileList(id, page)).map((p) => [String(p.logNo), toCount(p.commentCnt ?? p.commentCount)])],
  ];
  const why = [];
  for (const [name, get] of ways) {
    try {
      const map = countMap(await get());
      if (map.size && ![...map.values()].some((n) => n !== null)) throw new Error('개수가 비어 있음');
      countError = '';
      return map;
    } catch (e) { why.push(`${name}: ${reason(e)}`); }
  }
  countError = why.join(', ');
  return new Map();
}
// 글 목록을 먼저 보여주고, 댓글 수는 받는 대로 덧붙인다
async function fillCounts(id) {
  if (counting) return;
  counting = true;
  try {
    const posts = feed.get(id).value.posts;
    for (let page = 1; posts.length && page <= (posts.length > 30 ? 2 : 1); page++) {
      const counts = await readCounts(posts[0].blogId, page);
      if (!counts.size) break;
      const f = feed.get(id);
      f.value.posts = f.value.posts.map((p) => (counts.has(p.logNo) ? { ...p, comments: counts.get(p.logNo) } : p));
      f.seq = ++seq;
    }
  } finally { counting = false; }
}

// 이웃이 많아도 기다리지 않도록, 뒤에서 차례로 받고 화면에는 받은 만큼 먼저 보여준다
const feed = new Map(); // 블로그 아이디 -> { seq, at, value }
let queue = [];
const active = new Set();
let seq = 0;
async function fetchBlog(id) {
  const old = feed.get(id)?.value;
  try {
    const res = await naver(`rss/${id}.xml`, 10000);
    const { name, posts } = parseRss(await res.text());
    const isMine = id === state.myId;
    const list = posts.slice(0, isMine ? 50 : 15);
    // 다시 받는 동안에도 직전 댓글 수를 보여준다
    if (isMine) for (const p of list) p.comments = old?.posts.find((x) => x.logNo === p.logNo)?.comments;
    return name
      ? { id, name, posts: list, error: '' }
      : { id, name: '', posts: [], error: 'RSS를 공개하지 않았거나 없는 블로그예요' };
  } catch (e) {
    const why = e.name === 'TimeoutError' ? '응답이 너무 늦어요' : e.message.startsWith('응답') ? `네이버에서 받지 못했어요 (${e.message})` : '연결하지 못했어요';
    // 실패해도 직전에 받아 둔 글은 계속 보여준다
    return { id, name: old?.name || '', posts: old?.posts || [], error: why, failed: true };
  }
}
function pump() {
  while (active.size < 4 && queue.length) {
    const id = queue.shift();
    active.add(id);
    fetchBlog(id).then((value) => {
      active.delete(id);
      feed.set(id, { seq: ++seq, at: Date.now(), value });
      if (id === state.myId && !value.failed) fillCounts(id); // 댓글 수는 내 글에만 필요하다
      load();
      const n = state.neighbors.find((x) => x.id === id);
      if (n && value.name && n.name !== value.name) {
        Promise.resolve().then(() => change(() => { const x = state.neighbors.find((y) => y.id === id); if (x) x.name = value.name; })).catch(() => {}); // 이름은 다음에 다시 저장된다
      }
      pump();
    });
  }
}
// group이 없으면 담아 둔 이웃 전체, start면 오래된 것을 새로 받기 시작한다
function readFeed({ mine, group = null, since, start, force }) {
  const ids = mine ? [state.myId].filter(Boolean) : state.neighbors.filter((n) => group === null || (n.group || '') === group).map((n) => n.id);
  if (start) {
    const stale = ids.filter((id) => {
      const f = feed.get(id);
      const keep = f?.value.failed || force ? 30 * 1000 : CACHE_MS;
      return !active.has(id) && (!f || Date.now() - f.at > keep);
    });
    const first = new Set(stale);
    queue = [...stale, ...queue.filter((id) => !first.has(id))];
    pump();
  }
  const waiting = new Set([...queue, ...active]);
  return {
    blogs: ids.map((id) => feed.get(id)).filter((f) => f && f.seq > since).map((f) => f.value),
    countError: mine ? countError : '', counting: !!mine && counting, seq, total: ids.length, pending: ids.filter((id) => waiting.has(id)).length,
  };
}

// ---------- 내 블로그의 오래된 글 ----------
// RSS는 최근 글만 주므로, 그 뒤는 블로그 글 목록이 쓰는 주소로 받는다 (공식 API가 아니라 바뀔 수 있다)
function listDate(text) {
  const ago = text.match(/(\d+)\s*(분|시간)\s*전/);
  if (ago) return Date.now() - ago[1] * (ago[2] === '분' ? 6e4 : 36e5);
  const d = text.match(/(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})/);
  return d ? new Date(+d[1], d[2] - 1, +d[3]).getTime() : 0;
}
function listTitle(raw) {
  try { return decode(decodeURIComponent(String(raw).replace(/\+/g, ' '))); } catch { return String(raw); }
}
async function myPosts(page) {
  const id = state.myId;
  if (!id) throw new Error('내 블로그 아이디가 없어요');
  const size = 30;
  let data;
  try { data = await titleList(id, page); } catch (e) { throw new Error(`오래된 글을 받지 못했어요 (${reason(e)})`); }
  const posts = data.postList.filter((p) => /^\d+$/.test(p.logNo)).map((p) => ({
    key: `${id}/${p.logNo}`, blogId: id, logNo: String(p.logNo), title: listTitle(p.title).trim() || '(제목 없음)',
    category: '', excerpt: '', image: '', date: listDate(String(p.addDate || '')),
    comments: toCount(p.commentCount),
  }));
  const listed = countMap(posts.map((p) => [p.logNo, p.comments]));
  for (const p of posts) p.comments = listed.get(p.logNo);
  if (posts.length && posts.every((p) => p.comments === null)) {
    try {
      const counts = countMap((await mobileList(id, page)).map((p) => [String(p.logNo), toCount(p.commentCnt ?? p.commentCount)]));
      for (const p of posts) p.comments = counts.get(p.logNo) ?? null;
    } catch { /* 개수가 없어도 글은 보여준다. 이유는 최근 글 쪽에서 알려준다 */ }
  }
  const total = Number(data.totalCount) || 0;
  return { id, posts, done: !posts.length || (total ? page * size >= total : posts.length < size) };
}

// ---------- 답글 안 단 댓글 ----------
// 댓글 목록도 공식 API가 아니라 막히거나 바뀔 수 있다. 설정에서 켰을 때만 화면(replies.js)이 부른다
// 네이버에 몰아서 묻지 않도록 0.5초씩 쉬며 하나씩 받는다
async function slowly(path) {
  await new Promise((ok) => setTimeout(ok, 500));
  return (await naver(path, 15000)).json();
}
const blogNos = new Map(); // 블로그 아이디 -> 댓글 목록 주소에 쓰는 블로그 번호
async function blogNo({ blogId, logNo }) {
  if (!blogNos.has(blogId)) {
    const no = toCount((await slowly(`info/${blogId}/${logNo}`)).result?.blogNo);
    if (!no) throw new Error('블로그 번호 없음');
    blogNos.set(blogId, no);
  }
  return blogNos.get(blogId);
}
// 글 하나의 댓글과 답글을 한 줄로 이어 돌려준다. 댓글이 아주 많으면 최근 200개까지만 본다
async function comments(post) {
  const no = await blogNo(post);
  const all = [];
  for (let page = 1, pages = 1; page <= Math.min(pages, 4); page++) {
    const data = await slowly(`comments/${no}/${post.logNo}/${page}`);
    const list = data.result?.commentList;
    if (!data.success || !Array.isArray(list)) throw new Error(`네이버 응답 ${data.code ?? '없음'} ${data.message ?? ''}`.trim());
    pages = data.result.pageModel?.totalPages || 1;
    all.push(...list.flatMap((c) => [c, ...(c.replyList || [])]));
  }
  return all;
}
// 남이 쓴 댓글 가운데 내가 답글을 달지 않은 것의 수
async function unanswered(post) {
  let all;
  try { all = await comments(post); } catch (e) { throw new Error(`답글 여부를 확인하지 못했어요 (${reason(e)})`); }
  const byMe = (c) => [state.myId, post.blogId].some((id) => same(id, c.profileUserId || ''));
  // 누가 썼는지 나오지 않는 답글(비밀 답글)은 내 답글로 보고, 답글이 많아 다 오지 않았으면 답한 것으로 본다
  const answered = (c) => {
    const replies = all.filter((r) => r.replyLevel > 1 && r.parentCommentNo === c.commentNo);
    return replies.some((r) => !r.deleted && (!r.profileUserId || byMe(r))) || c.replyCount > replies.length;
  };
  return all.filter((c) => c.replyLevel === 1 && !c.deleted && !byMe(c) && !answered(c)).length;
}

// ---------- 변경 ----------
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
function groupName(name) {
  const s = String(name ?? '').trim().slice(0, 30);
  if (s && !state.groups.includes(s)) throw new Error('없는 그룹');
  return s;
}
const ops = {
  addNeighbors({ ids, group }) {
    const g = groupName(group);
    const count = { added: 0, same: 0, other: 0 };
    for (const id of ids) {
      if (!ID_RE.test(id) || (state.myId && same(id, state.myId))) continue;
      const old = state.neighbors.find((n) => same(n.id, id));
      if (!old) { state.neighbors.push({ id, name: '', group: g }); count.added++; }
      else if ((old.group || '') === g) count.same++;
      else count.other++; // 다른 그룹에 있는 이웃은 멋대로 옮기지 않는다
    }
    return count;
  },
  moveNeighbors({ ids, group }) {
    const g = groupName(group);
    for (const n of state.neighbors) if (ids.includes(n.id)) n.group = g;
  },
  removeNeighbors({ ids }) {
    state.neighbors = state.neighbors.filter((n) => !ids.includes(n.id));
    queue = queue.filter((id) => !ids.includes(id));
  },
  addGroup({ name }) {
    const s = String(name).trim().slice(0, 30);
    if (!s) throw new Error('빈 이름');
    if (!state.groups.includes(s)) state.groups.push(s);
    return { name: s };
  },
  removeGroup({ name }) {
    if (state.neighbors.some((n) => n.group === name)) throw new Error('비어 있지 않은 그룹');
    state.groups = state.groups.filter((g) => g !== name);
  },
  myId({ id }) {
    if (!ID_RE.test(id)) throw new Error('bad id');
    state.myId = id;
    state.neighbors = state.neighbors.filter((n) => !same(n.id, id));
  },
  mark({ key, status }) {
    if (!KEY_RE.test(key)) throw new Error('bad key');
    if (status === 'done' || status === 'skip') state.marks[key] = { status, at: Date.now() };
    else delete state.marks[key];
  },
};

return {
  init,
  state: () => { load(); return structuredClone(state); },
  update: (op, args) => change(() => ops[op](args) || {}),
  where: () => where,
  use,
  mode: () => mode,
  setup,
  why,
  needInstall,
  installed,
  go,
  first: (info) => db('POST', '?first', JSON.stringify(info)), // 처음 만드는 계정은 시스템 관리자가 된다
  join: (info) => db('POST', '?join', JSON.stringify(info)), // 회원가입. 권한은 시스템 관리자가 준다
  accounts: (info) => (info ? db('POST', '?accounts', JSON.stringify(info)) : db('GET', '?accounts')),
  password: (info) => db('POST', '?password', JSON.stringify(info)), // 본인 비밀번호 바꾸기
  otp: (info) => db('POST', '?otp', JSON.stringify(info)), // 인증 앱 등록과 해제
  recover: (info) => db('POST', '?recover', JSON.stringify(info)), // 비밀번호를 잊었을 때 OTP로 새로 정하기
  login: (info) => db('POST', '?login', JSON.stringify(info)), // 비밀번호는 남기지 않고, 서버가 준 로그인 표시만 쿠키에 남는다
  // 다른 기기(pc=false)에서 로그아웃하면 자기 브라우저에 있던 목록으로 돌아간다. 이 PC는 계속 같은 목록을 쓴다.
  logout: (pc) => queued(async () => {
    await db('POST', '?logout');
    if (pc || where !== 'db') return;
    rev = null;
    where = 'browser';
    localStorage.setItem(WHERE, where);
    state = structuredClone(EMPTY);
    load();
  }),
  dbConfig: () => db('GET', '?config'),
  // 접속해 보고 되면 서버에 저장한다. 비밀번호는 브라우저에 남기지 않는다.
  dbConnect: (info) => queued(async () => {
    await db('POST', '?connect', JSON.stringify(info));
    if (where !== 'db') return;
    const mine = rev === null ? null : structuredClone(state);
    await pull();
    if (rev === 0 && mine) rev = (await db('POST', '?rev=0', JSON.stringify(state = mine))).rev; // 비어 있는 새 DB면 쓰던 목록을 옮긴다
  }),
  refresh,
  feed: readFeed,
  myPosts,
  unanswered,
  // 이웃 목록과 완료 표시를 모두 지운다
  reset: () => queued(async () => {
    if (where === 'db') rev = (await db('POST', '?reset')).rev;
    state = structuredClone(EMPTY);
    if (where !== 'db') save();
  }),
  restore(raw) { const next = clean(raw); return change(() => { state = structuredClone(next); }); },
};
})();
