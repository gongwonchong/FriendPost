// 내 글의 댓글 가운데 답글을 달지 않은 것이 몇 개인지 보여준다. 설정의 기타에서 켰을 때만 확인한다
const RECHECK_MS = 60 * 60 * 1000;
const repliesOn = () => localStorage.getItem('replies') === 'on';

// 확인한 결과: 글 -> { n: 그때의 댓글 수, left: 답글 안 단 댓글 수, at: 확인한 시각 }. 같은 글을 다시 묻지 않게 브라우저에 남긴다
const replyMemo = JSON.parse(localStorage.getItem('replyMemo') || '{}');
const replyFails = new Set(); // 확인하지 못한 글
let failsInRow = 0;
let replyWhy = ''; // 확인하지 못한 까닭
let replyBusy = false;

const leftOf = (p) => (repliesOn() && p.comments && replyMemo[p.key]?.left) || 0;
// 댓글 수가 바뀐 글은 바로, 답글 안 단 댓글이 남아 있던 글은 한 시간이 지나면 다시 확인한다
function needsCheck(p) {
  if (!p.comments || replyFails.has(p.key)) return false;
  const was = replyMemo[p.key];
  return was?.n !== p.comments || (was.left > 0 && Date.now() - was.at > RECHECK_MS);
}

// ---------- 확인하기 ----------
async function watchReplies(force) {
  if (force) { // 새로고침하면 실패한 글과 답글이 남은 글을 바로 다시 본다
    replyFails.clear();
    failsInRow = 0;
    for (const was of Object.values(replyMemo)) was.at = 0;
  }
  if (replyBusy || !repliesOn() || !S.myId) return;
  replyBusy = true;
  try {
    await loadMine(force);
    // 잇따라 세 번 실패하면 네이버가 막은 것일 수 있으므로 새로고침할 때까지 멈춘다
    while (repliesOn() && failsInRow < 3) {
      const next = myPosts().find(needsCheck);
      if (!next) break;
      showReplies();
      await checkPost(next);
    }
  } finally {
    replyBusy = false;
    showReplies();
  }
}

// 이웃 글을 보는 중에도 내 글의 댓글 수를 받아 둔다
async function loadMine(force) {
  let since = 0, start = true;
  for (;;) {
    const d = api.feed({ mine: true, since, start, force });
    keepBlogs(d.blogs);
    since = d.seq;
    start = false;
    if (!d.pending && !d.counting) return;
    await new Promise((ok) => setTimeout(ok, 500));
  }
}

async function checkPost(p) {
  try {
    replyMemo[p.key] = { n: p.comments, left: await api.unanswered(p), at: Date.now() };
    localStorage.setItem('replyMemo', JSON.stringify(replyMemo));
    failsInRow = 0;
  } catch (e) {
    replyFails.add(p.key);
    failsInRow++;
    replyWhy = e.message;
  }
  // 목록 전체를 다시 그리지 않고 이 글의 줄만 바꾼다
  [...$('list').children].find((row) => row.dataset.key === p.key)?.replaceWith(postRow(p));
}

// 댓글창에서 답글을 달고 돌아왔으면 그 글을 바로 다시 확인한다
addEventListener('focus', () => {
  if (!mine() || !current || !leftOf(current)) return;
  replyMemo[current.key].at = 0;
  watchReplies();
});

// ---------- 그리기 ----------
// 내 블로그 아이콘의 숫자와, 목록 아래의 진행 상황
function showReplies() {
  const posts = repliesOn() ? myPosts() : [];
  const left = posts.reduce((sum, p) => sum + leftOf(p), 0);
  labelIcon($('vMe'), left ? `내 블로그 (답글 안 단 댓글 ${left}개)` : '내 블로그', left);
  $('replyNote').textContent = mine() && repliesOn() ? replyNote(posts.filter(needsCheck).length) : '';
}
function replyNote(waiting) {
  if (replyBusy && waiting) return `답글 확인 중, 글 ${waiting}개 남음`;
  return replyFails.size ? replyWhy : '';
}
