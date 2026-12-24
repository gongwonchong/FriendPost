// QR 코드(바이트 모드, 오류 정정 L, 버전 1~9). OTP 키가 밖으로 나가지 않도록 외부 서비스 없이 직접 그린다.
// 버전마다: 전체 코드워드, 블록당 오류 정정 코드워드, 블록 수, 정렬 무늬 위치
const QR_VERSIONS = [
  [26, 7, 1, []],
  [44, 10, 1, [6, 18]],
  [70, 15, 1, [6, 22]],
  [100, 20, 1, [6, 26]],
  [134, 26, 1, [6, 30]],
  [172, 18, 2, [6, 34]],
  [196, 20, 2, [6, 22, 38]],
  [242, 24, 2, [6, 24, 42]],
  [292, 30, 2, [6, 26, 46]],
];

// 점의 표를 돌려준다. 1이면 검은 점이다
function qr(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const version = QR_VERSIONS.findIndex(([all, ec, n]) => all - ec * n >= bytes.length + 2) + 1;
  if (!version) throw new Error('QR에 담기에는 너무 길다');
  const [all, ec, blocks, align] = QR_VERSIONS[version - 1];
  const size = 17 + 4 * version;
  const m = Array.from({ length: size }, () => Array(size).fill(null));
  qrPatterns(m, align);
  qrFormat(m, version);
  qrFill(m, qrWords(bytes, all - ec * blocks, ec, blocks));
  return m;
}

// ---------- 담을 내용 ----------
// 내용과 오류 정정 코드워드를 블록 순서로 섞는다
function qrWords(bytes, room, ec, blocks) {
  const data = qrData(bytes, room);
  const parts = Array.from({ length: blocks }, (_, i) => data.slice(i * room / blocks, (i + 1) * room / blocks));
  const gen = qrGenerator(ec);
  const mix = (list) => list[0].flatMap((_, i) => list.map((p) => p[i]));
  return [...mix(parts), ...mix(parts.map((p) => qrFix(p, gen)))];
}
// 모드 0100, 길이 8비트, 내용, 끝 0000, 나머지는 EC 11로 채운다
function qrData(bytes, room) {
  const nibbles = [4, bytes.length >> 4, bytes.length & 15, ...bytes.flatMap((b) => [b >> 4, b & 15]), 0];
  const data = [];
  for (let i = 0; i < nibbles.length; i += 2) data.push(nibbles[i] << 4 | nibbles[i + 1]);
  for (let i = 0; data.length < room; i++) data.push(i % 2 ? 0x11 : 0xec);
  return data;
}

// ---------- 오류 정정 ----------
// GF(256), 0x11d에서의 곱셈
function gfMul(a, b) {
  let r = 0;
  for (; b; b >>= 1) {
    if (b & 1) r ^= a;
    a = a << 1 ^ (a & 128 ? 0x11d : 0);
  }
  return r;
}
function qrGenerator(ec) {
  let gen = [1];
  for (let i = 0, x = 1; i < ec; i++, x = gfMul(x, 2)) {
    gen = [...gen, 0].map((g, k) => g ^ (k ? gfMul(gen[k - 1], x) : 0));
  }
  return gen;
}
function qrFix(part, gen) {
  const rem = [...part, ...Array(gen.length - 1).fill(0)];
  for (let i = 0; i < part.length; i++) {
    const f = rem[i];
    for (let k = 0; k < gen.length; k++) rem[i + k] ^= gfMul(gen[k], f);
  }
  return rem.slice(part.length);
}

// ---------- 무늬 ----------
function qrPut(m, r, c, on) {
  if (r >= 0 && c >= 0 && r < m.length && c < m.length) m[r][c] = on ? 1 : 0;
}
// 가운데에서 떨어진 칸 수가 white에 들면 흰 점인 네모를 그린다
function qrSquare(m, row, col, reach, white) {
  for (let y = -reach; y <= reach; y++) {
    for (let x = -reach; x <= reach; x++) {
      qrPut(m, row + y, col + x, !white.includes(Math.max(Math.abs(x), Math.abs(y))));
    }
  }
}
// 세 모서리의 큰 네모, 정렬용 작은 네모, 그 사이의 점선
function qrPatterns(m, align) {
  const size = m.length;
  for (const [r, c] of [[3, 3], [3, size - 4], [size - 4, 3]]) qrSquare(m, r, c, 4, [2, 4]);
  for (const r of align) {
    for (const c of align) if (m[r][c] === null) qrSquare(m, r, c, 2, [1]); // 모서리 무늬와 겹치는 자리는 뺀다
  }
  for (let i = 8; i < size - 8; i++) {
    qrPut(m, 6, i, i % 2 === 0);
    qrPut(m, i, 6, i % 2 === 0);
  }
}

// ---------- 형식 정보 ----------
function qrBch(value, bits, poly) {
  const top = (n) => 31 - Math.clz32(n);
  let r = value << bits;
  while (top(r) >= bits) r ^= poly << (top(r) - bits);
  return value << bits | r;
}
function qrFormat(m, version) {
  const size = m.length;
  const format = qrBch(1 << 3, 10, 0x537) ^ 0x5412; // 오류 정정 L, 마스크 0
  for (let i = 0; i < 15; i++) {
    const on = format >> i & 1;
    if (i < 8) {
      qrPut(m, i < 6 ? i : i + 1, 8, on);
      qrPut(m, 8, size - 1 - i, on);
    } else {
      qrPut(m, 8, i === 8 ? 7 : 14 - i, on);
      qrPut(m, size - 15 + i, 8, on);
    }
  }
  qrPut(m, size - 8, 8, 1);
  if (version < 7) return;
  const info = qrBch(version, 12, 0x1f25); // 버전 7부터는 버전 번호도 적는다
  for (let i = 0; i < 18; i++) {
    const a = Math.floor(i / 3), b = size - 11 + i % 3;
    qrPut(m, a, b, info >> i & 1);
    qrPut(m, b, a, info >> i & 1);
  }
}

// 오른쪽 아래부터 두 줄씩 위아래로 오가며 빈칸을 채운다
function qrFill(m, words) {
  const size = m.length;
  let n = 0;
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--; // 점선이 있는 줄은 건너뛴다
    for (let i = 0; i < size; i++) {
      const r = up ? size - 1 - i : i;
      for (const c of [right, right - 1]) {
        if (m[r][c] !== null) continue;
        const bit = words[n >> 3] >> (7 - (n & 7)) & 1;
        m[r][c] = bit ^ ((r + c) % 2 === 0 ? 1 : 0); // 마스크 0
        n++;
      }
    }
  }
}

function drawQr(canvas, text) {
  const m = qr(text), dot = 6, edge = 4;
  canvas.width = canvas.height = (m.length + edge * 2) * dot;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#000';
  m.forEach((row, r) => row.forEach((on, c) => {
    if (on) g.fillRect((c + edge) * dot, (r + edge) * dot, dot, dot);
  }));
}
