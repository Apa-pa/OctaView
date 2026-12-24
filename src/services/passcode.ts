import { PASSCODE_ITERATIONS } from '../shared/constants';
import type { PasscodeHash } from '../shared/types';
import { isValidPasscode, normalizePasscodeHash } from '../shared/validation';

const KEY_LENGTH_BYTES = 32;
const SALT_BYTES = 16;

// SHA-256 の初期ハッシュ値とラウンド定数（純JSフォールバック用）
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

/**
 * 純 TypeScript による SHA-256 実装（非セキュアHTTP環境用フォールバック）
 */
function sha256(message: Uint8Array): Uint8Array {
  const len = message.length;
  const bitLen = len * 8;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(message);
  padded[len] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

/**
 * HMAC-SHA256 計算（純 TypeScript フォールバック用）
 */
function hmacSha256(key: Uint8Array, data: Uint8Array): Uint8Array {
  const blockSize = 64;
  const k = key.length > blockSize ? sha256(key) : key;
  const keyBlock = new Uint8Array(blockSize);
  keyBlock.set(k);

  const inner = new Uint8Array(blockSize + data.length);
  const outer = new Uint8Array(blockSize + 32);

  for (let i = 0; i < blockSize; i += 1) {
    inner[i] = keyBlock[i] ^ 0x36;
    outer[i] = keyBlock[i] ^ 0x5c;
  }
  inner.set(data, blockSize);
  const innerHash = sha256(inner);
  outer.set(innerHash, blockSize);
  return sha256(outer);
}

/**
 * 非セキュアコンテキスト（LAN上の http://192.168.x.x 等）向け
 * 純 TypeScript 製 PBKDF2-HMAC-SHA256 実装（Web Crypto API と完全同一出力）
 */
export function derivePbkdf2Fallback(
  password: string,
  salt: Uint8Array,
  iterations: number,
  dkLen: number = KEY_LENGTH_BYTES
): Uint8Array {
  const encoder = new TextEncoder();
  const passBytes = encoder.encode(password);
  const hLen = 32;
  const blockCount = Math.ceil(dkLen / hLen);
  const dk = new Uint8Array(dkLen);

  for (let blockIdx = 1; blockIdx <= blockCount; blockIdx += 1) {
    const saltWithIndex = new Uint8Array(salt.length + 4);
    saltWithIndex.set(salt);
    new DataView(saltWithIndex.buffer).setUint32(salt.length, blockIdx, false);

    let u = hmacSha256(passBytes, saltWithIndex);
    const t = new Uint8Array(u);

    for (let i = 1; i < iterations; i += 1) {
      u = hmacSha256(passBytes, u);
      for (let j = 0; j < hLen; j += 1) {
        t[j] ^= u[j];
      }
    }

    const offset = (blockIdx - 1) * hLen;
    const copyLen = Math.min(hLen, dkLen - offset);
    dk.set(t.subarray(0, copyLen), offset);
  }

  return dk;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function generateSaltBytes(): Uint8Array {
  const salt = new Uint8Array(SALT_BYTES);
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(salt);
    return salt;
  }
  // 極端な旧環境向けフォールバック
  for (let i = 0; i < salt.length; i += 1) {
    salt[i] = Math.floor(Math.random() * 256);
  }
  return salt;
}

async function deriveKeyBytes(
  passcode: string,
  salt: Uint8Array,
  iterations: number
): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const encoder = new TextEncoder();
    const keyMaterial = await subtle.importKey(
      'raw',
      encoder.encode(passcode),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    const bits = await subtle.deriveBits(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: salt as unknown as BufferSource,
        iterations
      },
      keyMaterial,
      KEY_LENGTH_BYTES * 8
    );
    return new Uint8Array(bits);
  }

  return derivePbkdf2Fallback(passcode, salt, iterations, KEY_LENGTH_BYTES);
}

/**
 * 4桁の数字パスコードをランダムソルト付き PBKDF2-SHA256 ハッシュへ変換する
 */
export async function hashPasscode(passcode: string): Promise<PasscodeHash> {
  if (!isValidPasscode(passcode)) {
    throw new Error('パスコードは4桁の数字で入力してください。');
  }
  const salt = generateSaltBytes();
  const derived = await deriveKeyBytes(passcode, salt, PASSCODE_ITERATIONS);
  return {
    algorithm: 'pbkdf2-sha256',
    iterations: PASSCODE_ITERATIONS,
    salt: bytesToHex(salt),
    hash: bytesToHex(derived)
  };
}

/**
 * 入力されたパスコードが保存済みハッシュと一致するかタイミングセーフに検証する
 */
export async function verifyPasscode(
  passcode: unknown,
  stored: PasscodeHash
): Promise<boolean> {
  if (!isValidPasscode(passcode)) {
    return false;
  }
  const normalized = normalizePasscodeHash(stored);
  if (!normalized) {
    return false;
  }
  const salt = hexToBytes(normalized.salt);
  const derived = await deriveKeyBytes(passcode, salt, normalized.iterations);
  const expected = hexToBytes(normalized.hash);
  return timingSafeEqual(derived, expected);
}
