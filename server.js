// IIS 없이 Node.js로 열 때 쓰는 작은 서버: 화면 파일을 주고, IIS와 똑같이 네이버 주소 세 개만 중계한다
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PORT = Number(process.env.PORT) || 4780;
const base = (host) => process.env.NAVER_BASE || 'https://' + host; // NAVER_BASE는 점검용
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const FILES = { '/': ['index.html', 'text/html'], '/data.js': ['data.js', 'text/javascript'] };
const ROUTES = [
  [/^\/naver\/rss\/([a-z0-9_-]{2,40})\.xml$/i, (id) => base('rss.blog.naver.com') + `/${id}.xml`],
  [/^\/naver\/list\/([a-z0-9_-]{2,40})\/(\d{1,4})$/i, (id, page) => base('blog.naver.com') + `/PostTitleListAsync.naver?blogId=${id}&viewdate=&currentPage=${page}&categoryNo=0&parentCategoryNo=0&countPerPage=30`],
  [/^\/naver\/count\/([a-z0-9_-]{2,40})\/(\d{1,4})$/i, (id, page) => base('m.blog.naver.com') + `/api/blogs/${id}/post-list?categoryNo=0&itemCount=30&page=${page}`],
];
const HOSTS = [`localhost:${PORT}`, `127.0.0.1:${PORT}`, 'localhost']; // 마지막은 IIS(80번)를 거쳐 올 때

const server = http.createServer(async (req, res) => {
  const send = (code, type, body) => { res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(body); };
  // 다른 웹사이트가 이 서버를 몰래 호출하지 못하게 막는다
  const origin = req.headers.origin;
  if (!HOSTS.includes(req.headers.host) || (origin && !HOSTS.includes(origin.replace('http://', '')))) return send(403, 'text/plain', 'forbidden');
  if (req.method !== 'GET') return send(405, 'text/plain', 'GET only');
  const { pathname } = new URL(req.url, 'http://localhost');
  try {
    if (Object.hasOwn(FILES, pathname)) return send(200, FILES[pathname][1], fs.readFileSync(path.join(__dirname, 'public', FILES[pathname][0])));
    // 예전 버전의 이웃 목록을 브라우저로 한 번 옮길 때만 쓴다
    if (pathname === '/api/state' && fs.existsSync(DATA_FILE)) return send(200, 'application/json', fs.readFileSync(DATA_FILE));
    for (const [re, to] of ROUTES) {
      const m = pathname.match(re);
      if (!m) continue;
      const r = await fetch(to(...m.slice(1)), { signal: AbortSignal.timeout(25000) });
      return send(r.status, 'text/plain', Buffer.from(await r.arrayBuffer()));
    }
    send(404, 'text/plain', 'not found');
  } catch (e) {
    console.error(e.message);
    send(502, 'text/plain', 'bad gateway');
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
