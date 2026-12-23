// 이웃 새 글 모아보기 - 내 PC에서만 도는 작은 서버 (설치할 패키지 없음)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PORT = Number(process.env.PORT) || 4780;
const RSS_BASE = process.env.RSS_BASE || 'https://rss.blog.naver.com';
const LIST_BASE = process.env.LIST_BASE || 'https://blog.naver.com';
const COUNT_BASE = process.env.COUNT_BASE || 'https://m.blog.naver.com';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const CACHE_MS = 5 * 60 * 1000;
const ID_RE = /^[a-z0-9_-]{2,40}$/i;
const KEY_RE = /^[a-z0-9_-]{2,40}\/\d{1,20}$/i;

// ---------- 저장 ----------
const EMPTY = {
  myId: '', groups: [], neighbors: [], marks: {},
};
function load() {
  if (!fs.existsSync(DATA_FILE)) return structuredClone(EMPTY);
  try {
    return { ...structuredClone(EMPTY), ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) };
  } catch {
    const backup = DATA_FILE + '.broken-' + Date.now();
    fs.renameSync(DATA_FILE, backup);
    console.error('data.json을 읽지 못해 따로 보관했습니다:', backup);
    return structuredClone(EMPTY);
  }
}
const state = load();
function save() {
  fs.writeFileSync(DATA_FILE + '.tmp', JSON.stringify(state, null, 2));
  fs.renameSync(DATA_FILE + '.tmp', DATA_FILE);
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
  const res = await fetch(`${LIST_BASE}/PostTitleListAsync.naver?blogId=${id}&viewdate=&currentPage=${page}&categoryNo=0&parentCategoryNo=0&countPerPage=30`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('응답 ' + res.status);
  // 응답에 JSON 문법에 없는 \' 가 섞여 있다
  const data = JSON.parse((await res.text()).replace(/\\'/g, "'"));
  if (!Array.isArray(data.postList)) throw new Error('목록 없음');
  return data;
}
async function mobileList(id, page) {
  const res = await fetch(`${COUNT_BASE}/api/blogs/${id}/post-list?categoryNo=0&itemCount=30&page=${page}`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error('응답 ' + res.status);
  const data = await res.json();
  const items = data.result?.items ?? data.items;
  if (!Array.isArray(items)) throw new Error('목록 없음');
  return items;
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
      const map = new Map(await get());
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

// 이웃이 많아도 기다리지 않도록, 뒤에서 차례로 받고 화면에는 받은 만큼 먼저 보낸다
const feed = new Map(); // 블로그 아이디 -> { seq, at, value }
let queue = [];
const active = new Set();
let seq = 0;
let saveTimer;
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 1000);
}
async function fetchBlog(id) {
  const old = feed.get(id)?.value;
  try {
    const res = await fetch(`${RSS_BASE}/${id}.xml`, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`네이버 응답 오류 (${res.status})`);
    const { name, posts } = parseRss(await res.text());
    const isMine = id === state.myId;
    const list = posts.slice(0, isMine ? 50 : 15);
    // 다시 받는 동안에도 직전 댓글 수를 보여준다
    if (isMine) for (const p of list) p.comments = old?.posts.find((x) => x.logNo === p.logNo)?.comments;
    return name
      ? { id, name, posts: list, error: '' }
      : { id, name: '', posts: [], error: 'RSS를 공개하지 않았거나 없는 블로그예요' };
  } catch (e) {
    const why = e.name === 'TimeoutError' ? '응답이 너무 늦어요' : e.message.startsWith('네이버') ? e.message : '연결하지 못했어요';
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
      const n = state.neighbors.find((x) => x.id === id);
      if (n && value.name && n.name !== value.name) { n.name = value.name; saveSoon(); }
      pump();
    });
  }
}
// group이 없으면 담아 둔 이웃 전체, start면 오래된 것을 새로 받기 시작한다
function readFeed({ mine, group, since, start, force }) {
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
  if (posts.length && posts.every((p) => p.comments === null)) {
    try {
      const counts = new Map((await mobileList(id, page)).map((p) => [String(p.logNo), toCount(p.commentCnt ?? p.commentCount)]));
      for (const p of posts) p.comments = counts.get(p.logNo) ?? null;
    } catch { /* 개수가 없어도 글은 보여준다. 이유는 최근 글 쪽에서 알려준다 */ }
  }
  const total = Number(data.totalCount) || 0;
  return { id, posts, done: !posts.length || (total ? page * size >= total : posts.length < size) };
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

// ---------- 서버 ----------
function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    if ((size += c.length) > 1e6) throw new Error('too large');
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
const HOSTS = [`localhost:${PORT}`, `127.0.0.1:${PORT}`, 'localhost']; // 마지막은 IIS(80번)를 거쳐 올 때

const server = http.createServer(async (req, res) => {
  // 다른 웹사이트가 이 서버를 몰래 호출하지 못하게 막는다
  const origin = req.headers.origin;
  if (!HOSTS.includes(req.headers.host) || (origin && !HOSTS.includes(origin.replace('http://', '')))) {
    return json(res, 403, { error: 'forbidden' });
  }
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(path.join(__dirname, 'public', 'index.html')));
    }
    if (req.method === 'GET' && url.pathname === '/api/state') return json(res, 200, state);
    if (req.method === 'GET' && url.pathname === '/api/feed') {
      const q = url.searchParams;
      return json(res, 200, readFeed({ mine: q.get('me') === '1', group: q.get('group'), since: Number(q.get('since')) || 0, start: q.get('start') === '1', force: q.get('force') === '1' }));
    }
    if (req.method === 'GET' && url.pathname === '/api/myposts') {
      const page = Math.min(5000, Math.max(1, parseInt(url.searchParams.get('page'), 10) || 1));
      return json(res, 200, await myPosts(page));
    }
    if (req.method === 'POST' && url.pathname === '/api/update') {
      if (!/^application\/json/.test(req.headers['content-type'] || '')) return json(res, 415, { error: 'json only' });
      const { op, ...args } = await readBody(req);
      if (!Object.hasOwn(ops, op)) return json(res, 400, { error: 'unknown op' });
      const result = ops[op](args) || {};
      save();
      return json(res, 200, result);
    }
    json(res, 404, { error: 'not found' });
  } catch (e) {
    console.error(e);
    json(res, 400, { error: e.message });
  }
});

const address = `http://localhost:${PORT}`;
function openBrowser() {
  if (process.argv.includes('--open') && process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', address], { detached: true, stdio: 'ignore' }).unref();
  }
}
server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  // 자동 실행일 때는 다른 창(start.bat)이 꺼지면 이어받도록 기다린다
  if (process.argv.includes('--background')) return void setTimeout(() => server.listen(PORT, '127.0.0.1'), 3000);
  console.log(`이미 실행 중인 것 같아요: ${address}`);
  openBrowser();
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`이웃 새 글 모아보기: ${address}\n이 창을 닫으면 종료됩니다.`);
  openBrowser();
});
