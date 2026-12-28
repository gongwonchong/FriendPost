// 여러 화면이 함께 쓰는 도구와 상태
const $ = (id) => document.getElementById(id);

// 태그를 만든다. '-'가 든 이름(aria-label 등)은 속성으로, 나머지는 프로퍼티로 넣는다
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.includes('-')) el.setAttribute(k, v); else el[k] = v;
  }
  el.append(...kids.filter((k) => k !== null && k !== undefined && k !== ''));
  return el;
}

// 오른쪽 위 아이콘의 이름과, 그 위에 얹는 숫자
function labelIcon(icon, name, count) {
  icon.title = name;
  icon.setAttribute('aria-label', name);
  if (count) icon.dataset.wait = count; else delete icon.dataset.wait;
}

let S = { myId: '', groups: [], neighbors: [], marks: {} }; // 저장된 이웃 목록
let dbDown = ''; // 저장 방식이 MSSQL인데 목록을 받지 못한 까닭
const dbWhy = api.why;

async function reloadState() {
  S = api.state();
}

// 목록을 고쳐 저장한다. 저장하지 못하면 알리고 null을 돌려준다
async function update(op, args) {
  try {
    return await api.update(op, args);
  } catch (e) {
    toast('저장하지 못했어요. ' + (e.db ? dbWhy(e) : '브라우저의 저장 공간이 막혀 있는지 확인해 주세요.'));
    return null;
  }
}

let toastTimer;
function hideToast() {
  $('toast').hidden = true;
}
function toast(msg, label, fn) {
  $('toast').replaceChildren(h('span', {}, msg));
  if (label) $('toast').append(h('button', { onclick: () => { hideToast(); fn(); } }, label));
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 6000);
}

const POPUP_BLOCKED = '팝업이 차단됐어요. 주소창 옆에서 이 페이지의 팝업을 허용해 주세요.';
