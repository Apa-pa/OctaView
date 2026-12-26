import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getMediaUrl,
  registerMediaBlob,
  resetMediaRegistry
} from '../src/services/mediaRegistry';
import {
  deleteLayoutTemplateRecord,
  deletePresetRecord,
  getStorageSummary,
  importPresetFromJson,
  listLayoutTemplates,
  listPresetItems,
  loadPresetRecord,
  resetStorageConnection,
  saveLayoutTemplateRecord,
  savePresetRecord,
  updatePresetPasscode
} from '../src/services/storage';
import { createInitialWorkspace, extractLayoutBlueprint } from '../src/shared/layout';
import { addOverlayWipe } from '../src/shared/overlay';
import { DEFAULT_TRANSFORM } from '../src/shared/transform';

async function deleteTestDb(): Promise<void> {
  await resetStorageConnection();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase('octaview-web-db');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

describe('storage (IndexedDB)', () => {
  beforeEach(async () => {
    resetMediaRegistry();
    await deleteTestDb();
  });

  it('プリセット保存でBlobも永続化され、読み込み時にmediaRegistryへ復元される', async () => {
    const ws = createInitialWorkspace();
    const mediaKey = 'file:photo1.png:4:100';
    registerMediaBlob(mediaKey, new Blob(['test'], { type: 'image/png' }));
    ws.panes['pane-1'].items.push({
      id: 'item-1',
      mediaKey,
      fileName: 'photo1.png',
      mimeType: 'image/png',
      fileSize: 4,
      transform: { ...DEFAULT_TRANSFORM, scale: 1.5 }
    });

    const saved = await savePresetRecord({ name: 'テスト保存', state: ws });
    expect(saved.ok).toBe(true);
    expect(saved.preset?.imageMediaCount).toBe(1);

    // メモリ側レジストリを消してから読み込み、IndexedDB から復元されることを確認
    resetMediaRegistry();
    expect(getMediaUrl(mediaKey)).toBeNull();

    const loaded = await loadPresetRecord(saved.preset!.id);
    expect(loaded.ok).toBe(true);
    expect(loaded.missingCount).toBe(0);
    expect(getMediaUrl(mediaKey)).not.toBeNull();
  });

  it('パスコード保護・検証・変更・解除とサマリー隠蔽が機能する', async () => {
    const ws = createInitialWorkspace();
    const saved = await savePresetRecord({
      name: '秘密プリセット',
      state: ws,
      passcode: '1234'
    });
    expect(saved.ok).toBe(true);
    expect(saved.preset?.hasPasscode).toBe(true);
    expect(saved.preset?.paneCount).toBeUndefined();

    const wrongLoad = await loadPresetRecord(saved.preset!.id, '9999');
    expect(wrongLoad.ok).toBe(false);

    const okLoad = await loadPresetRecord(saved.preset!.id, '1234');
    expect(okLoad.ok).toBe(true);

    const changed = await updatePresetPasscode({
      id: saved.preset!.id,
      currentPasscode: '1234',
      newPasscode: '5678'
    });
    expect(changed.ok).toBe(true);

    const oldFail = await loadPresetRecord(saved.preset!.id, '1234');
    expect(oldFail.ok).toBe(false);

    const cleared = await updatePresetPasscode({
      id: saved.preset!.id,
      currentPasscode: '5678',
      newPasscode: null
    });
    expect(cleared.ok).toBe(true);
    expect(cleared.presets?.[0].hasPasscode).toBe(false);
  });

  it('プリセット保存・上書き・削除時にmediaMeta経由の容量集計と孤立Blob GCが機能する', async () => {
    const ws = createInitialWorkspace();
    const mediaKey1 = 'file:gc-test.jpg:5:200';
    registerMediaBlob(mediaKey1, new Blob(['hello'], { type: 'image/jpeg' }));
    ws.panes['pane-1'].items.push({
      id: 'item-gc-1',
      mediaKey: mediaKey1,
      fileName: 'gc-test.jpg',
      transform: { ...DEFAULT_TRANSFORM }
    });

    const saved = await savePresetRecord({ name: 'GC対象', state: ws });
    expect(saved.ok).toBe(true);
    expect(await getStorageSummary()).toEqual({
      presetCount: 1,
      mediaBlobCount: 1,
      totalBytes: 5
    });

    // 別メディアへ差し替えて上書きすると旧Blobと旧メタデータがGCされる
    const mediaKey2 = 'file:gc-test2.jpg:9:300';
    registerMediaBlob(mediaKey2, new Blob(['123456789'], { type: 'image/jpeg' }));
    ws.panes['pane-1'].items = [
      {
        id: 'item-gc-2',
        mediaKey: mediaKey2,
        fileName: 'gc-test2.jpg',
        transform: { ...DEFAULT_TRANSFORM }
      }
    ];

    const overwritten = await savePresetRecord({
      id: saved.preset!.id,
      name: 'GC対象',
      state: ws
    });
    expect(overwritten.ok).toBe(true);
    expect(await getStorageSummary()).toEqual({
      presetCount: 1,
      mediaBlobCount: 1,
      totalBytes: 9
    });

    const deleted = await deletePresetRecord(saved.preset!.id);
    expect(deleted.ok).toBe(true);
    expect(await getStorageSummary()).toEqual({
      presetCount: 0,
      mediaBlobCount: 0,
      totalBytes: 0
    });
    expect(await listPresetItems()).toHaveLength(0);
  });

  it('JSONインポートとカスタムレイアウトテンプレートのCRUDができる', async () => {
    const ws = createInitialWorkspace();
    const imported = await importPresetFromJson(
      JSON.stringify({ name: 'インポート品', state: ws })
    );
    expect(imported.ok).toBe(true);
    expect(imported.preset?.name).toBe('インポート品');

    const bp = extractLayoutBlueprint(ws);
    const tmpl = await saveLayoutTemplateRecord({ name: 'テンプレA', ...bp });
    expect((await listLayoutTemplates()).map((t) => t.id)).toContain(tmpl.id);

    const afterDelete = await deleteLayoutTemplateRecord(tmpl.id);
    expect(afterDelete).toHaveLength(0);
  });

  it('オーバーレイワイプ（動画切り抜きBlob含む）の保存・復元・overlayCount・GCが機能する', async () => {
    const wipeKey = 'overlay-capture:1700000000:abc123:demo_frame_00m05s00.png';
    registerMediaBlob(wipeKey, new Blob(['wipe-png'], { type: 'image/png' }));

    const ws = addOverlayWipe(createInitialWorkspace(), {
      mediaKey: wipeKey,
      fileName: 'demo_frame_00m05s00.png',
      mimeType: 'image/png',
      fileSize: 8,
      shape: 'circle'
    }).state;

    const saved = await savePresetRecord({ name: 'ワイプ込み', state: ws });
    expect(saved.ok).toBe(true);
    expect(saved.preset?.overlayCount).toBe(1);
    expect(await getStorageSummary()).toEqual({
      presetCount: 1,
      mediaBlobCount: 1,
      totalBytes: 8
    });

    // レジストリ初期化後にプリセットから復元できること
    resetMediaRegistry();
    expect(getMediaUrl(wipeKey)).toBeNull();

    const loaded = await loadPresetRecord(saved.preset!.id);
    expect(loaded.ok).toBe(true);
    expect(loaded.missingCount).toBe(0);
    expect(loaded.preset?.state.overlays).toHaveLength(1);
    expect(getMediaUrl(wipeKey)).not.toBeNull();

    // プリセット削除でワイプBlobもGCされること
    const deleted = await deletePresetRecord(saved.preset!.id);
    expect(deleted.ok).toBe(true);
    expect(await getStorageSummary()).toEqual({
      presetCount: 0,
      mediaBlobCount: 0,
      totalBytes: 0
    });
  });
});
