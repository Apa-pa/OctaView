import { describe, expect, it } from 'vitest';
import {
  isSupportedMediaFile,
  isValidPasscode,
  naturalCompare,
  normalizeLayoutTemplateRecord,
  normalizePresetRecord,
  normalizeWorkspaceState
} from '../src/shared/validation';

describe('validation', () => {
  it('数値を含むファイル名を自然順で比較する', () => {
    const list = ['img10.jpg', 'img2.jpg', 'img1.jpg'];
    list.sort(naturalCompare);
    expect(list).toEqual(['img1.jpg', 'img2.jpg', 'img10.jpg']);
  });

  it('拡張子とMIMEタイプ（.mov / .m4v含む）を判定できる', () => {
    expect(isSupportedMediaFile('photo.HEIC', 'image/heic', 'image')).toBe(true);
    expect(isSupportedMediaFile('clip.mov', '', 'video')).toBe(true);
    expect(isSupportedMediaFile('clip.m4v', 'video/x-m4v', 'video')).toBe(true);
    expect(isSupportedMediaFile('doc.pdf', 'application/pdf', 'image')).toBe(false);
    expect(isSupportedMediaFile('photo.png', 'image/png', 'video')).toBe(false);
  });

  it('パスコードの4桁数字チェックが機能する', () => {
    expect(isValidPasscode('1234')).toBe(true);
    expect(isValidPasscode('0000')).toBe(true);
    expect(isValidPasscode('123')).toBe(false);
    expect(isValidPasscode('12345')).toBe(false);
    expect(isValidPasscode('12a4')).toBe(false);
  });

  it('不正なワークスペース入力でも安全なデフォルトへ修復される', () => {
    const normalized = normalizeWorkspaceState(null);
    expect(normalized.activePaneId).toBeTruthy();
    expect(Object.keys(normalized.panes).length).toBeGreaterThan(0);
  });

  it('旧形式 filePath を持つプリセットJSONも mediaKey に変換して読み込める', () => {
    const record = normalizePresetRecord({
      name: '移行テスト',
      state: {
        layout: { type: 'leaf', paneId: 'p1' },
        panes: {
          p1: {
            id: 'p1',
            kind: 'image',
            items: [
              {
                id: 'i1',
                filePath: 'C:\\photos\\sample.png',
                fileName: 'sample.png',
                transform: { scale: 2, panX: 0.1, panY: 0 }
              }
            ]
          }
        },
        activePaneId: 'p1'
      }
    });

    expect(record).not.toBeNull();
    expect(record?.state.panes.p1.items[0].mediaKey).toBe('C:\\photos\\sample.png');
    expect(record?.state.panes.p1.items[0].transform.scale).toBe(2);
  });

  it('カスタムレイアウトテンプレートの動画窓上限（3）を強制する', () => {
    const tmpl = normalizeLayoutTemplateRecord({
      name: '動画4個テスト',
      layout: {
        type: 'split',
        id: 's1',
        direction: 'vertical',
        ratio: 0.5,
        first: {
          type: 'split',
          id: 's2',
          direction: 'horizontal',
          ratio: 0.5,
          first: { type: 'leaf', paneId: 'p1' },
          second: { type: 'leaf', paneId: 'p2' }
        },
        second: {
          type: 'split',
          id: 's3',
          direction: 'horizontal',
          ratio: 0.5,
          first: { type: 'leaf', paneId: 'p3' },
          second: { type: 'leaf', paneId: 'p4' }
        }
      },
      panes: {
        p1: { kind: 'video' },
        p2: { kind: 'video' },
        p3: { kind: 'video' },
        p4: { kind: 'video' }
      }
    });

    expect(tmpl).not.toBeNull();
    expect(tmpl?.panes.p1.kind).toBe('video');
    expect(tmpl?.panes.p2.kind).toBe('video');
    expect(tmpl?.panes.p3.kind).toBe('video');
    expect(tmpl?.panes.p4.kind).toBe('image');
  });

  it('プリセット内の動画A-Bループ区間を正規化・逆順修復する', () => {
    const record = normalizePresetRecord({
      name: 'ABループテスト',
      state: {
        layout: { type: 'leaf', paneId: 'v1' },
        panes: {
          v1: {
            id: 'v1',
            kind: 'video',
            items: [
              {
                id: 'm1',
                mediaKey: 'file:demo.mp4:100:1',
                fileName: 'demo.mp4',
                transform: { scale: 1, panX: 0, panY: 0 },
                loopRange: { startSec: 25, endSec: 10, enabled: true }
              },
              {
                id: 'm2',
                mediaKey: 'file:demo2.mp4:100:2',
                fileName: 'demo2.mp4',
                transform: { scale: 1, panX: 0, panY: 0 },
                loopRange: { startSec: 5, endSec: 5.02, enabled: true }
              }
            ]
          }
        },
        activePaneId: 'v1'
      }
    });

    expect(record?.state.panes.v1.items[0].loopRange).toEqual({
      startSec: 10,
      endSec: 25,
      enabled: true
    });
    expect(record?.state.panes.v1.items[1].loopRange).toEqual({
      startSec: 5,
      endSec: 5.02,
      enabled: false
    });
  });

  it('overlays 未指定の旧プリセットは空配列として後方互換読み込みされ、4件以上は3件に丸められる', () => {
    const legacy = normalizeWorkspaceState({
      layout: { type: 'leaf', paneId: 'p1' },
      panes: { p1: { kind: 'image', items: [] } },
      activePaneId: 'p1'
    });
    expect(legacy.overlays).toEqual([]);

    const overflow = normalizeWorkspaceState({
      layout: { type: 'leaf', paneId: 'p1' },
      panes: { p1: { kind: 'image', items: [] } },
      activePaneId: 'p1',
      overlays: [
        { id: 'dup', mediaKey: 'k1', fileName: 'a.png', shape: 'circle' },
        { id: 'dup', mediaKey: 'k2', fileName: 'b.jpg', shape: 'ellipse' },
        { id: 'bad', mediaKey: 'kbad', fileName: 'not-image.mp4', shape: 'rect' },
        { id: 'o3', mediaKey: 'k3', fileName: 'c.webp', shape: 'rect' },
        { id: 'o4', mediaKey: 'k4', fileName: 'd.gif', shape: 'circle' }
      ]
    });
    expect(overflow.overlays).toHaveLength(3);
    expect(overflow.overlays.map((o) => o.fileName)).toEqual(['a.png', 'b.jpg', 'c.webp']);
    expect(new Set(overflow.overlays.map((o) => o.id)).size).toBe(3);
  });

  it('メディアアイテムの transform.rotation を保持・正規化し、未指定時は 0 になる', () => {
    const ws = normalizeWorkspaceState({
      layout: { type: 'leaf', paneId: 'p1' },
      panes: {
        p1: {
          kind: 'image',
          items: [
            {
              id: 'i1',
              mediaKey: 'k1',
              fileName: 'a.png',
              transform: { scale: 1.5, panX: 0, panY: 0, rotation: 90 }
            },
            {
              id: 'i2',
              mediaKey: 'k2',
              fileName: 'b.png',
              transform: { scale: 1, panX: 0, panY: 0, rotation: -90 }
            },
            {
              id: 'i3',
              mediaKey: 'k3',
              fileName: 'c.png',
              transform: { scale: 1, panX: 0, panY: 0 }
            }
          ]
        }
      },
      activePaneId: 'p1'
    });

    expect(ws.panes.p1.items[0].transform.rotation).toBe(90);
    expect(ws.panes.p1.items[1].transform.rotation).toBe(270);
    expect(ws.panes.p1.items[2].transform.rotation).toBe(0);
  });
});
