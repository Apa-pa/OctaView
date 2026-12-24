// ランタイム中のメディア Blob と ObjectURL を一元管理するレジストリ

interface MediaEntry {
  blob: Blob;
  objectUrl: string;
}

const registry = new Map<string, MediaEntry>();

/**
 * File オブジェクトから決定的なメディアキーを生成する
 * 同一ファイル（名前・サイズ・最終更新日時が一致）の重複登録を防止する
 */
export function createFileMediaKey(file: File): string {
  const safeName = file.name.trim() || 'media';
  return `file:${safeName}:${file.size}:${file.lastModified}`;
}

/**
 * Blob をレジストリへ登録し、表示用の ObjectURL を返す
 * 既に同じキーが登録済みの場合は既存 URL を再利用する
 */
export function registerMediaBlob(mediaKey: string, blob: Blob): string {
  const existing = registry.get(mediaKey);
  if (existing) {
    return existing.objectUrl;
  }
  const objectUrl =
    typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
      ? URL.createObjectURL(blob)
      : `blob:mock/${encodeURIComponent(mediaKey)}`;
  registry.set(mediaKey, { blob, objectUrl });
  return objectUrl;
}

/**
 * 指定キーの表示用 ObjectURL を取得する
 */
export function getMediaUrl(mediaKey: string): string | null {
  return registry.get(mediaKey)?.objectUrl ?? null;
}

/**
 * 指定キーの元 Blob を取得する（IndexedDB 永続化用）
 */
export function getMediaBlob(mediaKey: string): Blob | null {
  return registry.get(mediaKey)?.blob ?? null;
}

/**
 * 指定キーがレジストリに登録済みか判定する
 */
export function hasMedia(mediaKey: string): boolean {
  return registry.has(mediaKey);
}

/**
 * 現在ワークスペースで使用されていない ObjectURL を解放し、メモリリークを防ぐ
 */
export function clearUnusedMedia(activeKeys: Set<string>): void {
  for (const [key, entry] of registry.entries()) {
    if (!activeKeys.has(key)) {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(entry.objectUrl);
      }
      registry.delete(key);
    }
  }
}

/**
 * レジストリ内の全エントリを解放・初期化する（主にテスト用）
 */
export function resetMediaRegistry(): void {
  for (const entry of registry.values()) {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(entry.objectUrl);
    }
  }
  registry.clear();
}
