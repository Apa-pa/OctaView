import { collectPaneIds, countPanes, countVideoPanes, generateId } from '../shared/layout';
import type {
  CustomLayoutTemplateRecord,
  DeletePresetResult,
  ImportPresetResult,
  LoadPresetResult,
  PresetListItem,
  PresetRecord,
  SaveLayoutTemplateInput,
  SavePresetInput,
  SavePresetResult,
  StorageSummary,
  UpdatePresetPasscodeInput,
  UpdatePresetPasscodeResult,
  WorkspaceState
} from '../shared/types';
import {
  isValidPasscode,
  normalizeLayoutTemplateRecord,
  normalizePresetRecord,
  normalizeWorkspaceState
} from '../shared/validation';
import { getMediaBlob, registerMediaBlob } from './mediaRegistry';
import { hashPasscode, verifyPasscode } from './passcode';

const DB_NAME = 'octaview-web-db';
const DB_VERSION = 2;
const STORE_PRESETS = 'presets';
const STORE_TEMPLATES = 'templates';
const STORE_MEDIA_BLOBS = 'mediaBlobs';
const STORE_MEDIA_META = 'mediaMeta';

interface StoredMediaBlob {
  mediaKey: string;
  blob: Blob;
  fileName: string;
  mimeType: string;
  updatedAt: string;
}

/** 容量集計用の軽量メタデータ（Blob 本体は保持しない） */
interface StoredMediaMeta {
  mediaKey: string;
  size: number;
  fileName: string;
  updatedAt: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('このブラウザはIndexedDBに対応していません。'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PRESETS)) {
        db.createObjectStore(STORE_PRESETS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_TEMPLATES)) {
        db.createObjectStore(STORE_TEMPLATES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_MEDIA_BLOBS)) {
        db.createObjectStore(STORE_MEDIA_BLOBS, { keyPath: 'mediaKey' });
      }
      if (!db.objectStoreNames.contains(STORE_MEDIA_META)) {
        db.createObjectStore(STORE_MEDIA_META, { keyPath: 'mediaKey' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('データベースの初期化に失敗しました。'));
    };
  });

  return dbPromise;
}

/**
 * テスト用にデータベース接続をリセットする
 */
export async function resetStorageConnection(): Promise<void> {
  if (!dbPromise) return;
  try {
    const db = await dbPromise;
    db.close();
  } catch {
    // すでに閉じている場合は無視
  }
  dbPromise = null;
}

function idbRequestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB操作に失敗しました。'));
  });
}

function waitTransactionComplete(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('トランザクションに失敗しました。'));
    tx.onabort = () => reject(tx.error ?? new Error('トランザクションが中断されました。'));
  });
}

function formatStorageError(error: unknown, fallback: string): string {
  if (error instanceof DOMException && error.name === 'QuotaExceededError') {
    return '端末の保存容量上限に達したため保存できませんでした。動画数を減らすか不要なプリセットを削除してください。';
  }
  if (error instanceof Error && error.message.toLowerCase().includes('quota')) {
    return '端末の保存容量上限に達したため保存できませんでした。動画数を減らすか不要なプリセットを削除してください。';
  }
  return error instanceof Error ? error.message : fallback;
}

/**
 * ワークスペース内の全メディアキーを収集する（ワイプ画像も含む）
 */
function collectWorkspaceMediaKeys(state: WorkspaceState): Set<string> {
  const keys = new Set<string>();
  for (const paneId of collectPaneIds(state.layout)) {
    const pane = state.panes[paneId];
    if (!pane) continue;
    for (const item of pane.items) {
      if (item.mediaKey) {
        keys.add(item.mediaKey);
      }
    }
  }
  for (const overlay of state.overlays) {
    if (overlay.mediaKey) {
      keys.add(overlay.mediaKey);
    }
  }
  return keys;
}

/**
 * どのプリセットからも参照されなくなった孤立 Blob を IndexedDB から自動削除する
 */
async function garbageCollectOrphanBlobs(db: IDBDatabase): Promise<void> {
  const presetsTx = db.transaction(STORE_PRESETS, 'readonly');
  const allPresetsRaw = await idbRequestToPromise(
    presetsTx.objectStore(STORE_PRESETS).getAll()
  );
  const referencedKeys = new Set<string>();
  for (const raw of allPresetsRaw) {
    const normalized = normalizePresetRecord(raw);
    if (!normalized) continue;
    for (const key of collectWorkspaceMediaKeys(normalized.state)) {
      referencedKeys.add(key);
    }
  }

  const blobTx = db.transaction([STORE_MEDIA_BLOBS, STORE_MEDIA_META], 'readwrite');
  const blobStore = blobTx.objectStore(STORE_MEDIA_BLOBS);
  const metaStore = blobTx.objectStore(STORE_MEDIA_META);
  const [blobKeys, metaKeys] = await Promise.all([
    idbRequestToPromise(blobStore.getAllKeys()),
    idbRequestToPromise(metaStore.getAllKeys())
  ]);
  const allKeys = new Set<string>([
    ...blobKeys.map((k) => String(k)),
    ...metaKeys.map((k) => String(k))
  ]);
  for (const key of allKeys) {
    if (!referencedKeys.has(key)) {
      blobStore.delete(key);
      metaStore.delete(key);
    }
  }
  await waitTransactionComplete(blobTx);
}

/**
 * ワークスペースに含まれるメディア Blob を IndexedDB へ保存する
 */
async function persistWorkspaceBlobs(db: IDBDatabase, state: WorkspaceState): Promise<void> {
  const itemsToSave: StoredMediaBlob[] = [];
  const seenKeys = new Set<string>();
  const now = new Date().toISOString();

  for (const paneId of collectPaneIds(state.layout)) {
    const pane = state.panes[paneId];
    if (!pane) continue;
    for (const item of pane.items) {
      if (!item.mediaKey || seenKeys.has(item.mediaKey)) continue;
      seenKeys.add(item.mediaKey);
      const blob = getMediaBlob(item.mediaKey);
      if (!blob) continue;
      itemsToSave.push({
        mediaKey: item.mediaKey,
        blob,
        fileName: item.fileName,
        mimeType: item.mimeType || blob.type || 'application/octet-stream',
        updatedAt: now
      });
    }
  }

  for (const overlay of state.overlays) {
    if (!overlay.mediaKey || seenKeys.has(overlay.mediaKey)) continue;
    seenKeys.add(overlay.mediaKey);
    const blob = getMediaBlob(overlay.mediaKey);
    if (!blob) continue;
    itemsToSave.push({
      mediaKey: overlay.mediaKey,
      blob,
      fileName: overlay.fileName,
      mimeType: overlay.mimeType || blob.type || 'image/png',
      updatedAt: now
    });
  }

  if (itemsToSave.length === 0) return;

  // 既に存在するキーは重複書き込みを避ける
  const checkTx = db.transaction(STORE_MEDIA_BLOBS, 'readonly');
  const checkStore = checkTx.objectStore(STORE_MEDIA_BLOBS);
  const existingKeys = new Set(
    (await idbRequestToPromise(checkStore.getAllKeys())).map((k) => String(k))
  );

  const pending = itemsToSave.filter((entry) => !existingKeys.has(entry.mediaKey));
  if (pending.length === 0) return;

  const writeTx = db.transaction([STORE_MEDIA_BLOBS, STORE_MEDIA_META], 'readwrite');
  const writeStore = writeTx.objectStore(STORE_MEDIA_BLOBS);
  const metaStore = writeTx.objectStore(STORE_MEDIA_META);
  for (const entry of pending) {
    writeStore.put(entry);
    const meta: StoredMediaMeta = {
      mediaKey: entry.mediaKey,
      size: entry.blob.size,
      fileName: entry.fileName,
      updatedAt: entry.updatedAt
    };
    metaStore.put(meta);
  }
  await waitTransactionComplete(writeTx);
}

/**
 * プリセットレコードを一覧表示用のサマリーへ変換する
 * 保護中プリセットはメディア件数や窓構成を含めない
 */
export function toPresetListItem(record: PresetRecord): PresetListItem {
  const hasPasscode = Boolean(record.passcodeHash);
  if (hasPasscode) {
    return {
      id: record.id,
      name: record.name,
      updatedAt: record.updatedAt,
      hasPasscode: true
    };
  }

  const paneIds = collectPaneIds(record.state.layout);
  let imageMediaCount = 0;
  let videoMediaCount = 0;
  for (const id of paneIds) {
    const pane = record.state.panes[id];
    if (!pane) continue;
    if (pane.kind === 'video') {
      videoMediaCount += pane.items.length;
    } else {
      imageMediaCount += pane.items.length;
    }
  }

  return {
    id: record.id,
    name: record.name,
    updatedAt: record.updatedAt,
    hasPasscode: false,
    paneCount: countPanes(record.state.layout),
    videoPaneCount: countVideoPanes(record.state.panes, record.state.layout),
    imageMediaCount,
    videoMediaCount,
    overlayCount: record.state.overlays.length
  };
}

/**
 * 保存済みプリセットレコード全件を読み込む（内部用）
 */
async function loadPresetRecords(): Promise<PresetRecord[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_PRESETS, 'readonly');
  const rawList = await idbRequestToPromise(tx.objectStore(STORE_PRESETS).getAll());
  const results: PresetRecord[] = [];
  for (const raw of rawList) {
    const normalized = normalizePresetRecord(raw);
    if (normalized) {
      results.push(normalized);
    }
  }
  return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * プリセット一覧サマリーを返す
 */
export async function listPresetItems(): Promise<PresetListItem[]> {
  try {
    const records = await loadPresetRecords();
    return records.map(toPresetListItem);
  } catch {
    return [];
  }
}

/**
 * プリセットを新規保存または上書き保存する（メディア Blob も IndexedDB へ永続化）
 */
export async function savePresetRecord(input: SavePresetInput): Promise<SavePresetResult> {
  try {
    const db = await openDb();
    const current = await loadPresetRecords();
    const now = new Date().toISOString();
    const targetId = input.id && input.id.trim() ? input.id.trim() : '';
    const existing = targetId ? current.find((p) => p.id === targetId) : undefined;
    const normalizedState = normalizeWorkspaceState(input.state);

    let record: PresetRecord;
    if (existing) {
      if (
        existing.passcodeHash &&
        !(await verifyPasscode(input.currentPasscode, existing.passcodeHash))
      ) {
        return { ok: false, error: 'パスコードが正しくありません。' };
      }

      record = {
        id: existing.id,
        name: input.name.trim() || '無題のプリセット',
        updatedAt: now,
        state: normalizedState,
        ...(existing.passcodeHash ? { passcodeHash: existing.passcodeHash } : {})
      };
    } else {
      let passcodeHash: PresetRecord['passcodeHash'];
      if (input.passcode !== undefined && input.passcode !== '') {
        if (!isValidPasscode(input.passcode)) {
          return { ok: false, error: 'パスコードは4桁の数字で入力してください。' };
        }
        passcodeHash = await hashPasscode(input.passcode);
      }

      record = {
        id: targetId || generateId('preset'),
        name: input.name.trim() || '無題のプリセット',
        updatedAt: now,
        state: normalizedState,
        ...(passcodeHash ? { passcodeHash } : {})
      };
    }

    // メディア Blob を先に永続化し、成功後にプリセットレコードを書き込む
    await persistWorkspaceBlobs(db, record.state);

    const tx = db.transaction(STORE_PRESETS, 'readwrite');
    tx.objectStore(STORE_PRESETS).put(record);
    await waitTransactionComplete(tx);

    // 上書き等で参照がなくなった孤立 Blob を整理
    if (existing) {
      await garbageCollectOrphanBlobs(db);
    }

    return { ok: true, preset: toPresetListItem(record) };
  } catch (error) {
    return {
      ok: false,
      error: formatStorageError(error, 'プリセットの保存に失敗しました。')
    };
  }
}

/**
 * 指定プリセットを読み込み、IndexedDB 内のメディア Blob をランタイムレジストリへ復元する
 */
export async function loadPresetRecord(
  id: string,
  passcode?: string
): Promise<LoadPresetResult> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PRESETS, 'readonly');
    const raw = await idbRequestToPromise(tx.objectStore(STORE_PRESETS).get(id));
    const target = normalizePresetRecord(raw);
    if (!target) {
      return { ok: false, error: '指定されたプリセットが見つかりません。' };
    }

    if (
      target.passcodeHash &&
      !(await verifyPasscode(passcode, target.passcodeHash))
    ) {
      return { ok: false, error: 'パスコードが正しくありません。' };
    }

    // 参照されているメディアキーを IndexedDB から読み込みレジストリへ復元
    const allKeys = collectWorkspaceMediaKeys(target.state);
    let missingCount = 0;

    if (allKeys.size > 0) {
      const blobTx = db.transaction(STORE_MEDIA_BLOBS, 'readonly');
      const blobStore = blobTx.objectStore(STORE_MEDIA_BLOBS);
      const loadedKeys = new Set<string>();

      await Promise.all(
        Array.from(allKeys).map(async (key) => {
          const entry = (await idbRequestToPromise(
            blobStore.get(key)
          )) as StoredMediaBlob | undefined;
          if (entry && entry.blob) {
            registerMediaBlob(key, entry.blob);
            loadedKeys.add(key);
          }
        })
      );

      // 各アイテムおよびワイプ単位で欠損件数をカウント（ランタイムにすでにある場合も許容）
      for (const paneId of collectPaneIds(target.state.layout)) {
        const pane = target.state.panes[paneId];
        if (!pane) continue;
        for (const item of pane.items) {
          if (!loadedKeys.has(item.mediaKey) && !getMediaBlob(item.mediaKey)) {
            missingCount += 1;
          }
        }
      }
      for (const overlay of target.state.overlays) {
        if (!loadedKeys.has(overlay.mediaKey) && !getMediaBlob(overlay.mediaKey)) {
          missingCount += 1;
        }
      }
    }

    return {
      ok: true,
      preset: {
        id: target.id,
        name: target.name,
        updatedAt: target.updatedAt,
        state: target.state
      },
      missingCount
    };
  } catch (error) {
    return {
      ok: false,
      error: formatStorageError(error, 'プリセットの読み込みに失敗しました。')
    };
  }
}

/**
 * プリセットを削除し、孤立 Blob を自動整理したうえで更新後の一覧を返す
 */
export async function deletePresetRecord(id: string): Promise<DeletePresetResult> {
  try {
    const db = await openDb();
    const checkTx = db.transaction(STORE_PRESETS, 'readonly');
    const existing = await idbRequestToPromise(checkTx.objectStore(STORE_PRESETS).get(id));
    if (!existing) {
      return { ok: false, error: '指定されたプリセットが見つかりません。' };
    }

    const delTx = db.transaction(STORE_PRESETS, 'readwrite');
    delTx.objectStore(STORE_PRESETS).delete(id);
    await waitTransactionComplete(delTx);

    await garbageCollectOrphanBlobs(db);

    const nextList = await listPresetItems();
    return { ok: true, presets: nextList };
  } catch (error) {
    return {
      ok: false,
      error: formatStorageError(error, 'プリセットの削除に失敗しました。')
    };
  }
}

/**
 * 保存済みプリセットのパスコードを設定・変更・解除する
 */
export async function updatePresetPasscode(
  input: UpdatePresetPasscodeInput
): Promise<UpdatePresetPasscodeResult> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PRESETS, 'readonly');
    const raw = await idbRequestToPromise(tx.objectStore(STORE_PRESETS).get(input.id));
    const target = normalizePresetRecord(raw);
    if (!target) {
      return { ok: false, error: '指定されたプリセットが見つかりません。' };
    }

    if (
      target.passcodeHash &&
      !(await verifyPasscode(input.currentPasscode, target.passcodeHash))
    ) {
      return { ok: false, error: '現在のパスコードが正しくありません。' };
    }

    let nextRecord: PresetRecord;
    if (input.newPasscode === null || input.newPasscode === '') {
      const { passcodeHash: _removed, ...rest } = target;
      nextRecord = rest;
    } else {
      if (!isValidPasscode(input.newPasscode)) {
        return { ok: false, error: '新しいパスコードは4桁の数字で入力してください。' };
      }
      nextRecord = {
        ...target,
        passcodeHash: await hashPasscode(input.newPasscode)
      };
    }

    const writeTx = db.transaction(STORE_PRESETS, 'readwrite');
    writeTx.objectStore(STORE_PRESETS).put(nextRecord);
    await waitTransactionComplete(writeTx);

    const nextList = await listPresetItems();
    return { ok: true, presets: nextList };
  } catch (error) {
    return {
      ok: false,
      error: formatStorageError(error, 'パスコードの更新に失敗しました。')
    };
  }
}

/**
 * エクスポート用にプリセットレコード本体を取得する（パスコード保護時は検証を行う）
 */
export async function getPresetForExport(
  id: string,
  passcode?: string
): Promise<{ ok: boolean; preset?: PresetRecord; error?: string }> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PRESETS, 'readonly');
    const raw = await idbRequestToPromise(tx.objectStore(STORE_PRESETS).get(id));
    const target = normalizePresetRecord(raw);
    if (!target) {
      return { ok: false, error: '指定されたプリセットが見つかりません。' };
    }

    if (
      target.passcodeHash &&
      !(await verifyPasscode(passcode, target.passcodeHash))
    ) {
      return { ok: false, error: 'パスコードが正しくありません。' };
    }

    return { ok: true, preset: target };
  } catch (error) {
    return {
      ok: false,
      error: formatStorageError(error, 'エクスポート対象の取得に失敗しました。')
    };
  }
}

/**
 * JSONテキストからプリセットを読み込み、新規IDで保存する
 */
export async function importPresetFromJson(rawText: string): Promise<ImportPresetResult> {
  try {
    const parsed: unknown = JSON.parse(rawText);
    const normalized = normalizePresetRecord(parsed);
    if (!normalized) {
      return { ok: false, error: '有効なプリセットJSONではありません。' };
    }

    const record: PresetRecord = {
      id: generateId('preset'),
      name: normalized.name,
      updatedAt: new Date().toISOString(),
      state: normalized.state,
      ...(normalized.passcodeHash ? { passcodeHash: normalized.passcodeHash } : {})
    };

    const db = await openDb();
    const tx = db.transaction(STORE_PRESETS, 'readwrite');
    tx.objectStore(STORE_PRESETS).put(record);
    await waitTransactionComplete(tx);

    return { ok: true, preset: toPresetListItem(record) };
  } catch (error) {
    return {
      ok: false,
      error: formatStorageError(error, 'JSONの読み込みに失敗しました。')
    };
  }
}

/**
 * カスタムレイアウトテンプレート一覧を読み込む
 */
export async function listLayoutTemplates(): Promise<CustomLayoutTemplateRecord[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_TEMPLATES, 'readonly');
    const rawList = await idbRequestToPromise(tx.objectStore(STORE_TEMPLATES).getAll());
    const results: CustomLayoutTemplateRecord[] = [];
    for (const raw of rawList) {
      const normalized = normalizeLayoutTemplateRecord(raw);
      if (normalized) {
        results.push(normalized);
      }
    }
    return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch {
    return [];
  }
}

/**
 * カスタムレイアウトテンプレートを新規保存または上書き保存する（メディア情報は除外）
 */
export async function saveLayoutTemplateRecord(
  input: SaveLayoutTemplateInput
): Promise<CustomLayoutTemplateRecord> {
  const candidate = normalizeLayoutTemplateRecord({
    id: input.id && input.id.trim() ? input.id.trim() : generateId('tmpl'),
    name: input.name.trim() || '無題のテンプレート',
    updatedAt: new Date().toISOString(),
    layout: input.layout,
    panes: input.panes
  });

  if (!candidate) {
    throw new Error('有効なレイアウトテンプレートを作成できませんでした。');
  }

  const db = await openDb();
  const tx = db.transaction(STORE_TEMPLATES, 'readwrite');
  tx.objectStore(STORE_TEMPLATES).put(candidate);
  await waitTransactionComplete(tx);
  return candidate;
}

/**
 * カスタムレイアウトテンプレートを削除し、更新後の一覧を返す
 */
export async function deleteLayoutTemplateRecord(
  id: string
): Promise<CustomLayoutTemplateRecord[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_TEMPLATES, 'readwrite');
  tx.objectStore(STORE_TEMPLATES).delete(id);
  await waitTransactionComplete(tx);
  return listLayoutTemplates();
}

/**
 * DB v1 の既存 mediaBlobs から軽量メタデータ（mediaMeta）を1回だけバックフィルする
 */
async function backfillMediaMetaFromBlobs(db: IDBDatabase): Promise<StoredMediaMeta[]> {
  const entries: StoredMediaMeta[] = [];
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_MEDIA_BLOBS, 'readonly');
    const req = tx.objectStore(STORE_MEDIA_BLOBS).openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      const value = cursor.value as Partial<StoredMediaBlob>;
      if (value && typeof value.mediaKey === 'string') {
        entries.push({
          mediaKey: value.mediaKey,
          size: value.blob && typeof value.blob.size === 'number' ? value.blob.size : 0,
          fileName: typeof value.fileName === 'string' ? value.fileName : '',
          updatedAt:
            typeof value.updatedAt === 'string' ? value.updatedAt : new Date().toISOString()
        });
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error ?? new Error('メタデータ移行に失敗しました。'));
  });

  if (entries.length > 0) {
    const writeTx = db.transaction(STORE_MEDIA_META, 'readwrite');
    const metaStore = writeTx.objectStore(STORE_MEDIA_META);
    for (const meta of entries) {
      metaStore.put(meta);
    }
    await waitTransactionComplete(writeTx);
  }
  return entries;
}

/**
 * 端末内ストレージ（IndexedDB）の使用状況サマリーを取得する
 * Blob 本体は読み込まず、軽量な mediaMeta ストアのみで高速に集計する
 */
export async function getStorageSummary(): Promise<StorageSummary> {
  try {
    const db = await openDb();
    const tx = db.transaction([STORE_PRESETS, STORE_MEDIA_META, STORE_MEDIA_BLOBS], 'readonly');
    const [presetCount, metaList, blobCount] = await Promise.all([
      idbRequestToPromise(tx.objectStore(STORE_PRESETS).count()),
      idbRequestToPromise(tx.objectStore(STORE_MEDIA_META).getAll()),
      idbRequestToPromise(tx.objectStore(STORE_MEDIA_BLOBS).count())
    ]);

    let resolvedMeta = metaList as StoredMediaMeta[];
    // DB v1 から移行直後で mediaMeta が空の場合のみ1回だけバックフィルする
    if (resolvedMeta.length === 0 && blobCount > 0) {
      resolvedMeta = await backfillMediaMetaFromBlobs(db);
    }

    let totalBytes = 0;
    for (const entry of resolvedMeta) {
      if (entry && typeof entry.size === 'number' && Number.isFinite(entry.size)) {
        totalBytes += entry.size;
      }
    }

    return {
      presetCount,
      mediaBlobCount: resolvedMeta.length,
      totalBytes
    };
  } catch {
    return {
      presetCount: 0,
      mediaBlobCount: 0,
      totalBytes: 0
    };
  }
}
