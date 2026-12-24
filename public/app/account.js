// 계정: 로그인, 회원가입, 비밀번호, OTP, 계정 관리
let me = { pc: true, user: '', admin: false, account: true }; // 이 PC인지, 누구로 로그인했는지, 계정이 하나라도 있는지

async function loadMe() {
  let info = null, why = '';
  try { info = await api.setup(); } catch (e) { why = dbWhy(e); }
  const json = api.mode() === 'json';
  $('keyBox').hidden = json && !moving;
  $(moving ? 'moveBox' : 'keyHome').append($('keyBox')); // 옮기는 동안에는 저장소 안에서 계정을 만든다
  // JSON이면 계정이 없으므로 업데이트도 로그인 없이 한다
  me = info && (!json || moving) ? info : { pc: info?.pc ?? true, user: '', admin: json, account: json };
  showMe(json ? '' : why);
}

// ---------- 그리기 ----------
function showMe(msg) {
  showLogin(msg);
  drawTabs();
  showUserIcon();
  showAdminOnly();
}

function showLogin(msg) {
  const first = !me.account && me.pc && !msg; // 이 PC에서 첫 계정을 만들 차례
  $('keyInfo').textContent = msg || meText(first);
  $('keyForm').hidden = !!me.user || (!me.account && !first);
  $('keyT').textContent = first ? '시스템 관리자 계정 만들기' : me.user ? '내 계정' : '로그인';
  $('keyGo').textContent = first ? '시스템 관리자 만들기' : '로그인';
  $('keyPass').autocomplete = first ? 'new-password' : 'current-password';
  $('keyOff').hidden = !me.user;
  $('lostOpen').hidden = !moving || first; // 옮기는 동안에는 탭이 없으므로 여기서 연다
}

function meText(first) {
  if (me.waiting) return `${me.user} (권한 대기). ${dbWhy({ why: 'waiting' })}`;
  if (me.user) {
    const local = me.ready && api.where() !== 'db';
    return `${me.user} (${me.admin ? '시스템 관리자' : '일반 계정'})`
      + (local ? '. 저장소 관리에서 MSSQL 목록 쓰기를 누르면 같은 목록을 볼 수 있습니다.' : '');
  }
  if (first) return '아직 계정이 없습니다. 처음 만드는 계정이 시스템 관리자가 됩니다. 비밀번호는 8자 이상으로 정해 주세요.';
  if (!me.account) return dbWhy({ why: 'noaccount' });
  return '업데이트와 저장 방식은 시스템 관리자만 바꿀 수 있습니다.';
}

function showUserIcon() {
  const icon = $('userOpen');
  const name = me.pending ? `계정 (권한 대기 ${me.pending}명)` : me.user ? `계정: ${me.user}` : '로그인';
  icon.hidden = api.mode() === 'json'; // JSON이면 계정이 없다
  icon.title = name;
  icon.setAttribute('aria-label', name);
  if (me.pending) icon.dataset.wait = me.pending; else delete icon.dataset.wait;
}

// 업데이트와 초기화는 시스템 관리자만 할 수 있다
function showAdminOnly() {
  $('upRun').disabled = !me.admin || !me.pc;
  $('upInfo').textContent = !me.pc ? '업데이트는 앱을 설치한 PC에서만 할 수 있습니다.'
    : !me.admin ? '시스템 관리자로 로그인하면 업데이트할 수 있습니다.'
    : 'GitHub에서 최신 소스를 받아 이 PC의 IIS에 반영합니다.';
  $('rsOpen').disabled = !me.admin;
  $('rsWhy').textContent = '이웃 목록과 완료 표시를 모두 지웁니다.' + (me.admin ? '' : ' 시스템 관리자만 할 수 있습니다.');
}

// ---------- 계정 창 ----------
// 탭 하나만 보여준다. 로그인 전에는 로그인, 회원가입, 비밀번호 찾기가, 로그인하면 자기 계정이 나온다
const USER_TABS = { me: 'keyHome', join: 'joinForm', lost: 'lostForm', pw: 'pwForm', otp: 'otpForm', acc: 'aMain' };
let userTab = 'me';

function usableTabs() {
  if (me.user) return me.admin ? ['me', 'pw', 'otp', 'acc'] : ['me', 'pw', 'otp'];
  if (moving) return ['lost'];
  return me.account ? ['me', 'join', 'lost'] : ['me'];
}

function drawTabs() {
  const usable = usableTabs();
  if (!usable.includes(userTab)) return setTab(usable[0]); // 로그인이나 로그아웃으로 없어진 탭
  $('userTabs').hidden = usable.length < 2;
  for (const b of $('userTabs').children) {
    b.hidden = !usable.includes(b.dataset.tab);
    b.setAttribute('aria-pressed', b.dataset.tab === userTab);
  }
  $('userTabs').querySelector('[data-tab=me]').textContent = me.user ? '내 계정' : '로그인';
  $('userTabs').querySelector('[data-tab=acc]').textContent = me.pending ? `계정 관리 (${me.pending})` : '계정 관리';
  for (const [name, id] of Object.entries(USER_TABS)) $(id).hidden = name !== userTab;
}

function setTab(next) {
  userTab = next;
  clearSecrets();
  if (userTab === 'lost') $('lostUser').value = $('keyUser').value;
  if (userTab === 'pw') $('pwUser').value = me.user;
  if (userTab === 'otp') readyOtp();
  if (userTab === 'acc') acSend();
  drawTabs();
}

// 적은 비밀번호와 OTP 키를 화면에 남기지 않는다
function clearSecrets() {
  for (const name of ['join', 'lost', 'pw', 'otp']) {
    $(name + 'Form').reset();
    $(name + 'Err').textContent = '';
  }
  $('keyPass').value = '';
  $('otpKey').textContent = '';
  $('otpQr').width = 0;
  $('acInfo').textContent = '';
}

function focusTab() {
  const inputs = [...$(USER_TABS[userTab]).querySelectorAll('input')];
  inputs.find((i) => i.offsetParent)?.focus(); // 보이는 첫 칸
}

async function openUser(first) {
  setTab(first || 'me');
  $('userDlg').showModal();
  await loadMe();
  if (!first && userTab === 'me' && me.pending) setTab('acc'); // 기다리는 계정이 있으면 바로 보여준다
  focusTab();
}

$('userOpen').onclick = () => openUser();
$('lostOpen').onclick = () => openUser('lost');
$('userDone').onclick = () => $('userDlg').close();
$('userDlg').onclose = () => {
  if (!$('userDlg').open) setTab('me'); // 곧바로 다시 열었으면 그대로 둔다
};
$('userTabs').onclick = (e) => {
  if (!e.target.dataset.tab) return;
  setTab(e.target.dataset.tab);
  focusTab();
};

// ---------- 로그인과 로그아웃 ----------
$('keyForm').onsubmit = async (e) => {
  e.preventDefault();
  const info = { user: $('keyUser').value, password: $('keyPass').value };
  $('keyGo').disabled = true;
  try {
    await (me.account ? api.login(info) : api.first(info));
    moving = false;
    $('keyPass').value = '';
    await signedIn();
  } catch (err) {
    signInError(err);
  }
  $('keyGo').disabled = false;
};

// 로그인하면 바로 함께 쓰는 목록으로 바꾼다
async function signedIn() {
  if (dbDown) await start();
  await loadMe();
  if (api.where() === 'db') return showAgain();
  try {
    await useDb();
    await loadMe();
  } catch (err) {
    if (!me.pc || !me.admin || err.why !== 'setup') throw err;
    openDbForm(); // 아직 MSSQL에 연결하지 않았으면 이 PC에서는 접속 정보 칸이 나온다
  }
}
function openDbForm() {
  $('userDlg').close();
  if (!$('addDlg').open) openAdd();
  pane = 'store';
  renderGroups();
}
function signInError(err) {
  $('keyInfo').textContent = err.why === 'setup'
    ? '로그인했어요. 앱을 설치한 PC에서 MSSQL에 연결하면 같은 목록을 볼 수 있어요.'
    : dbWhy(err);
}

$('keyOff').onclick = async () => {
  try {
    await api.logout(me.pc);
    dbDown = '';
    await reloadState();
    resetOld();
    await loadMe();
    showAgain();
  } catch (err) {
    $('keyInfo').textContent = dbWhy(err);
  }
};

// ---------- 회원가입, 비밀번호 ----------
// 폼을 보내는 동안 버튼을 막고, 실패하면 까닭을 그 폼에 보여준다. name은 폼 이름의 앞부분이다
function onForm(name, work) {
  $(name + 'Form').onsubmit = async (e) => {
    e.preventDefault();
    $(name + 'Go').disabled = true;
    $(name + 'Err').textContent = '';
    try {
      await work();
    } catch (err) {
      $(name + 'Err').textContent = dbWhy(err);
    }
    $(name + 'Go').disabled = false;
  };
}

onForm('join', async () => {
  if ($('joinPass').value !== $('joinAgain').value) {
    $('joinErr').textContent = '비밀번호 확인이 서로 달라요.';
    return;
  }
  await api.join({ user: $('joinUser').value, password: $('joinPass').value });
  setTab('me');
  await loadMe();
  showStore();
});

onForm('pw', async () => {
  if ($('pwNext').value !== $('pwAgain').value) {
    $('pwErr').textContent = '새 비밀번호 확인이 서로 달라요.';
    return;
  }
  await api.password({ password: $('pwNow').value, next: $('pwNext').value });
  setTab('me');
  await loadMe();
  $('keyInfo').textContent = '비밀번호를 바꿨어요. 다른 기기에서는 새 비밀번호로 다시 로그인해 주세요.';
});

onForm('lost', async () => {
  if ($('lostNext').value !== $('lostAgain').value) {
    $('lostErr').textContent = '새 비밀번호 확인이 서로 달라요.';
    return;
  }
  await api.recover({ user: $('lostUser').value, code: $('lostCode').value, next: $('lostNext').value });
  moving = false;
  setTab('me');
  await signedIn().then(() => toast('새 비밀번호로 바꾸고 로그인했어요.'), signInError);
});

// ---------- OTP ----------
function readyOtp() {
  $('otpInfo').textContent = me.otp
    ? '해제하면 비밀번호를 잊었을 때 OTP로 다시 정할 수 없습니다.'
    : '비밀번호를 잊었을 때 휴대폰의 인증 앱(Google Authenticator, Microsoft Authenticator 등)으로 새로 정할 수 있습니다. 평소 로그인에는 묻지 않습니다.';
  $('otpGo').textContent = me.otp ? '해제하기' : '다음';
  $('otpStep').hidden = true;
  $('otpPassBox').hidden = false;
}

onForm('otp', async () => {
  if (me.otp) return stopOtp();
  return $('otpStep').hidden ? startOtp() : confirmOtp();
});

// 비밀번호를 확인하고 인증 앱에 넣을 키를 보여준다
async function startOtp() {
  const { secret } = await api.otp({ action: 'start', password: $('otpPass').value });
  const user = encodeURIComponent(me.user);
  const name = user.length > 100 ? 'FriendPost' : 'FriendPost:' + user;
  drawQr($('otpQr'), `otpauth://totp/${name}?secret=${secret}&issuer=FriendPost`);
  $('otpKey').textContent = secret.match(/.{4}/g).join(' ');
  $('otpPass').value = '';
  $('otpPassBox').hidden = true;
  $('otpStep').hidden = false;
  $('otpInfo').textContent = '인증 앱으로 QR을 찍고, 앱에 나온 번호를 넣으면 등록이 끝납니다. 이 키를 아는 사람은 비밀번호를 바꿀 수 있으니 남에게 보여주지 마세요.';
  $('otpGo').textContent = '등록하기';
  $('otpCode').focus();
}
async function confirmOtp() {
  await api.otp({ action: 'confirm', code: $('otpCode').value });
  await otpDone('OTP를 등록했어요. 비밀번호를 잊으면 계정 창의 비밀번호 찾기를 누르세요.');
}
async function stopOtp() {
  await api.otp({ action: 'off', password: $('otpPass').value });
  await otpDone('OTP를 해제했어요. 인증 앱에 남은 FriendPost 항목은 지워도 됩니다.');
}
async function otpDone(msg) {
  setTab('me');
  await loadMe();
  $('keyInfo').textContent = msg;
}

// ---------- 계정 관리 ----------
const ROLES = { wait: '권한 대기', user: '일반 계정', admin: '시스템 관리자' };

// 가입한 계정을 받아 보여준다. info를 주면 권한을 바꾸거나 지운 뒤에 받는다
async function acSend(info, done) {
  try {
    showAccounts(await api.accounts(info));
    $('acInfo').textContent = done || '';
    await loadMe();
  } catch (e) {
    if (info) await acSend(); // 바뀌지 않은 원래 권한을 다시 보여준다
    $('acInfo').textContent = dbWhy(e);
  }
}

function showAccounts(list) {
  $('acList').replaceChildren(...list.map((a) => (a.user === me.user ? myRow(a) : accountRow(a))));
}
// 자기 계정은 바꾸거나 지울 수 없다
function myRow(a) {
  const role = h('small', {}, ROLES[a.role] + ' (지금 로그인한 계정)');
  return h('div', { className: 'acc' }, h('span', {}, a.user, role));
}
function accountRow(a) {
  const options = Object.entries(ROLES).map(([value, name]) => h('option', { value }, name));
  const role = h('select', { 'aria-label': `${a.user} 권한`, onchange: () => changeRole(a, role) }, ...options);
  role.value = a.role;
  return h('div', { className: 'acc' }, h('span', {}, a.user), role,
    h('button', { onclick: () => removeAccount(a) }, '삭제'));
}
function changeRole(a, role) {
  const ask = `${a.user} 계정을 시스템 관리자로 바꿀까요? 업데이트, 계정 관리, 초기화까지 할 수 있게 됩니다.`;
  if (role.value === 'admin' && !confirm(ask)) {
    role.value = a.role;
    return;
  }
  acSend({ action: 'role', user: a.user, role: role.value }, `${a.user} 권한을 바꿨어요: ${ROLES[role.value]}`);
}
function removeAccount(a) {
  if (!confirm(`${a.user} 계정을 지울까요? 이 계정으로 로그인한 기기는 바로 로그아웃됩니다.`)) return;
  acSend({ action: 'remove', user: a.user }, `${a.user} 계정을 지웠어요.`);
}
