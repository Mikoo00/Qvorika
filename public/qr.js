// QR Model 2, version 6-L, byte mode and mask 0. Version 6-L has two
// 68-byte data blocks with 18 Reed–Solomon parity bytes per block.
const SIZE = 41;
const DATA_LENGTH = 136;
const PARITY_LENGTH = 18;

function multiply(a, b) {
  let result = 0;
  while (b) {
    if (b & 1) result ^= a;
    b >>>= 1;
    a = (a << 1) ^ (a & 0x80 ? 0x11d : 0);
  }
  return result;
}

function parity(block) {
  let polynomial = [1];
  for (let root = 1, degree = 0; degree < PARITY_LENGTH; degree++, root = multiply(root, 2)) {
    const expanded = new Uint8Array(polynomial.length + 1);
    polynomial.forEach((value, i) => {
      expanded[i] ^= value;
      expanded[i + 1] ^= multiply(value, root);
    });
    polynomial = expanded;
  }
  const remainder = new Uint8Array(block.length + PARITY_LENGTH);
  remainder.set(block);
  for (let i = 0; i < block.length; i++) {
    const value = remainder[i];
    for (let j = 0; j < polynomial.length; j++) remainder[i + j] ^= multiply(value, polynomial[j]);
  }
  return remainder.slice(block.length);
}

export function qrMatrix(url) {
  const bytes = new TextEncoder().encode(url);
  if (bytes.length > DATA_LENGTH - 2) return null;
  const data = [0x40 | (bytes.length >>> 4)];
  let tail = bytes.length & 15;
  for (const byte of bytes) {
    data.push((tail << 4) | (byte >>> 4));
    tail = byte & 15;
  }
  data.push(tail << 4);
  for (let pad = 0; data.length < DATA_LENGTH; pad++) data.push(pad % 2 ? 0x11 : 0xec);
  const first = data.slice(0, DATA_LENGTH / 2);
  const second = data.slice(DATA_LENGTH / 2);
  const interleave = (a, b) => [...a].flatMap((value, i) => [value, b[i]]);
  const codewords = [...interleave(first, second), ...interleave(parity(first), parity(second))];

  const grid = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  const set = (x, y, value) => { if (x >= 0 && x < SIZE && y >= 0 && y < SIZE) grid[y][x] = Number(value); };
  for (let i = 0; i < SIZE; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [x, y] of [[3, 3], [SIZE - 4, 3], [3, SIZE - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const radius = Math.max(Math.abs(dx), Math.abs(dy));
      set(x + dx, y + dy, radius <= 1 || radius === 3);
    }
  }
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    set(34 + dx, 34 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  const formatBit = (i) => (0x77c4 >>> i) & 1; // L, mask 0, with BCH correction and format XOR.
  for (let i = 0; i < 6; i++) set(8, i, formatBit(i));
  set(8, 7, formatBit(6));
  set(8, 8, formatBit(7));
  set(7, 8, formatBit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, formatBit(i));
  for (let i = 0; i < 8; i++) set(SIZE - 1 - i, 8, formatBit(i));
  for (let i = 8; i < 15; i++) set(8, SIZE - 15 + i, formatBit(i));
  set(8, SIZE - 8, true);

  let index = 0;
  let upward = true;
  for (let right = SIZE - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let offset = 0; offset < SIZE; offset++) {
      const y = upward ? SIZE - 1 - offset : offset;
      for (let x = right; x > right - 2; x--) {
        if (grid[y][x] !== null) continue;
        const bit = ((codewords[index >>> 3] ?? 0) >>> (7 - (index & 7))) & 1;
        set(x, y, bit ^ Number((x + y) % 2 === 0));
        index++;
      }
    }
    upward = !upward;
  }
  return grid;
}

export function drawQr(canvas, url) {
  const grid = qrMatrix(url);
  if (!grid) return false;
  const scale = 5;
  canvas.width = canvas.height = (SIZE + 8) * scale;
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#12121c';
  grid.forEach((row, y) => row.forEach((bit, x) => {
    if (bit) context.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);
  }));
  return true;
}
