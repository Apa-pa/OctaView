import { describe, expect, it } from 'vitest';
import {
  derivePbkdf2Fallback,
  hashPasscode,
  verifyPasscode
} from '../src/services/passcode';

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

describe('passcode', () => {
  it('4桁パスコードのハッシュ化と検証ができる', async () => {
    const hashed = await hashPasscode('2468');
    expect(hashed.algorithm).toBe('pbkdf2-sha256');
    expect(hashed.salt).toHaveLength(32);
    expect(hashed.hash).toHaveLength(64);

    expect(await verifyPasscode('2468', hashed)).toBe(true);
    expect(await verifyPasscode('1357', hashed)).toBe(false);
    expect(await verifyPasscode('24', hashed)).toBe(false);
  });

  it('不正な形式のパスコードは拒否する', async () => {
    await expect(hashPasscode('abcd')).rejects.toThrow();
    await expect(hashPasscode('123')).rejects.toThrow();
  });

  it('純TypeScriptフォールバックとWeb CryptoのPBKDF2出力が完全一致する', async () => {
    const salt = hexToBytes('00112233445566778899aabbccddeeff');
    const iterations = 10000;
    const fallbackBytes = derivePbkdf2Fallback('4829', salt, iterations, 32);

    const keyMaterial = await globalThis.crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode('4829'),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    const subtleBits = await globalThis.crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: salt as unknown as BufferSource,
        iterations
      },
      keyMaterial,
      256
    );
    const subtleHex = bytesToHex(new Uint8Array(subtleBits));

    expect(bytesToHex(fallbackBytes)).toBe(subtleHex);
  });
});
