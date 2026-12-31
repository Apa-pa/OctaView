import { describe, expect, it } from 'vitest';
import { MAX_OVERLAYS } from '../src/shared/constants';
import { createInitialWorkspace } from '../src/shared/layout';
import {
  addOverlayWipe,
  bringOverlayToFront,
  computeOverlayBoxPx,
  computeOverlayImageLayout,
  computeOverlayPanBounds,
  computeSizePatchForShapeChange,
  normalizeOverlayWipe,
  panOverlayByDelta,
  removeOverlayWipe,
  rotateOverlayTransform,
  setAllOverlaysLocked,
  setAllOverlaysVisible,
  updateOverlayWipe
} from '../src/shared/overlay';

describe('オーバーレイワイプロジック (Web版 overlay.ts)', () => {
  it('最大3個まで追加でき、4個目は拒否される', () => {
    let state = createInitialWorkspace();

    for (let i = 1; i <= MAX_OVERLAYS; i += 1) {
      const res = addOverlayWipe(state, {
        mediaKey: `file:wipe${i}.png:10:${i}`,
        fileName: `wipe${i}.png`
      });
      expect(res.ok).toBe(true);
      expect(res.overlayId).toBeTruthy();
      state = res.state;
    }

    expect(state.overlays).toHaveLength(3);

    const fourth = addOverlayWipe(state, {
      mediaKey: 'file:wipe4.png:10:4',
      fileName: 'wipe4.png'
    });
    expect(fourth.ok).toBe(false);
    expect(fourth.reason).toContain('3');
    expect(fourth.state.overlays).toHaveLength(3);
  });

  it('位置・サイズ・不透明度・内部transformが安全にクランプされる', () => {
    const base = createInitialWorkspace();
    const added = addOverlayWipe(base, {
      mediaKey: 'file:a.jpg:10:1',
      fileName: 'a.jpg',
      x: 5,
      y: -3,
      width: 2,
      height: 0.01,
      opacity: 0.01
    });
    const overlay = added.state.overlays[0];
    expect(overlay.x).toBe(0.96);
    expect(overlay.y).toBe(0.04);
    expect(overlay.width).toBe(0.9);
    expect(overlay.height).toBe(0.08);
    expect(overlay.opacity).toBe(0.15);

    const updated = updateOverlayWipe(added.state, overlay.id, {
      opacity: 9,
      transform: { scale: 99, panX: 0, panY: 0 }
    });
    expect(updated.overlays[0].opacity).toBe(1.0);
    expect(updated.overlays[0].transform.scale).toBe(8.0);
  });

  it('最前面移動・削除・一括ロック・一括表示切替が正しく動作する', () => {
    let state = createInitialWorkspace();
    const r1 = addOverlayWipe(state, { id: 'o1', mediaKey: 'k1', fileName: '1.png' });
    const r2 = addOverlayWipe(r1.state, { id: 'o2', mediaKey: 'k2', fileName: '2.png' });
    const r3 = addOverlayWipe(r2.state, { id: 'o3', mediaKey: 'k3', fileName: '3.png' });
    state = r3.state;

    state = bringOverlayToFront(state, 'o1');
    expect(state.overlays.map((o) => o.id)).toEqual(['o2', 'o3', 'o1']);

    const sameRef = bringOverlayToFront(state, 'o1');
    expect(sameRef).toBe(state);

    state = setAllOverlaysLocked(state, true);
    expect(state.overlays.every((o) => o.locked)).toBe(true);

    state = setAllOverlaysVisible(state, false);
    expect(state.overlays.every((o) => !o.visible)).toBe(true);

    state = removeOverlayWipe(state, 'o2');
    expect(state.overlays.map((o) => o.id)).toEqual(['o3', 'o1']);
  });

  it('computeOverlayBoxPx は非正方形ステージでも正円(circle)を1:1で維持する', () => {
    const circle = normalizeOverlayWipe({
      id: 'c1',
      mediaKey: 'kc',
      fileName: 'a.webp',
      shape: 'circle',
      x: 0.5,
      y: 0.5,
      width: 0.3,
      height: 0.5
    })!;

    const box = computeOverlayBoxPx(circle, 1600, 900);
    expect(box.width).toBeCloseTo(270);
    expect(box.height).toBeCloseTo(270);

    const toRect = computeSizePatchForShapeChange(circle, 'rect', 1600, 900);
    expect(toRect.shape).toBe('rect');
    expect(toRect.width * 1600).toBeCloseTo(270, 0);
    expect(toRect.height * 900).toBeCloseTo(270, 0);
  });

  it('normalizeOverlayWipe は非対応拡張子・空キーを拒否し不正形状をcircleへ修復する', () => {
    expect(normalizeOverlayWipe({ mediaKey: '', fileName: 'a.png' })).toBeNull();
    expect(normalizeOverlayWipe({ mediaKey: 'k', fileName: 'video.mp4' })).toBeNull();
    expect(normalizeOverlayWipe({ mediaKey: 'k', fileName: 'note.txt' })).toBeNull();

    const normalized = normalizeOverlayWipe({
      mediaKey: 'k-ok',
      fileName: 'photo.avif',
      shape: 'star',
      x: 0.2,
      y: 0.8,
      locked: 'yes',
      visible: undefined
    });
    expect(normalized).not.toBeNull();
    expect(normalized?.shape).toBe('circle');
    expect(normalized?.locked).toBe(false);
    expect(normalized?.visible).toBe(true);
    expect(normalized?.transform.rotation).toBe(0);

    const rotated = normalizeOverlayWipe({
      mediaKey: 'k-rot',
      fileName: 'photo.avif',
      transform: { scale: 1.5, panX: 0.2, panY: -0.1, rotation: 270 }
    });
    expect(rotated?.transform.rotation).toBe(270);
  });

  it('computeOverlayImageLayout は横長/縦長画像を見切れず全体カバーする寸法と回転後サイズを返す', () => {
    const landscape = computeOverlayImageLayout(1920, 1080, 300, 300, 0);
    expect(landscape).not.toBeNull();
    expect(landscape!.imgHeight).toBeCloseTo(300, 2);
    expect(landscape!.imgWidth).toBeCloseTo(533.333, 2);
    expect(landscape!.contentRatioX).toBeGreaterThan(1);

    const portrait = computeOverlayImageLayout(1080, 2400, 300, 300, 0);
    expect(portrait).not.toBeNull();
    expect(portrait!.imgWidth).toBeCloseTo(300, 2);
    expect(portrait!.imgHeight).toBeCloseTo(666.667, 2);
    expect(portrait!.contentRatioY).toBeGreaterThan(1);

    const rotated = computeOverlayImageLayout(1920, 1080, 400, 200, 90);
    expect(rotated).not.toBeNull();
    expect(rotated!.imgWidth).toBeCloseTo(1920 * (400 / 1080), 2);
    expect(rotated!.imgHeight).toBeCloseTo(400, 2);
  });

  it('細長い画像でも動的パン上限と updateOverlayWipe により端まで移動でき、回転後も保持される', () => {
    const layout = computeOverlayImageLayout(1000, 3000, 300, 300, 0)!;
    const bounds = computeOverlayPanBounds(1, layout.contentRatioX, layout.contentRatioY);
    expect(bounds.maxPanY).toBeGreaterThan(1.4);

    const panned = panOverlayByDelta(
      { scale: 1, panX: 0, panY: 0, rotation: 0 },
      0,
      360,
      300,
      300,
      bounds
    );
    expect(panned.panY).toBeCloseTo(1.2, 4);

    const base = createInitialWorkspace();
    const added = addOverlayWipe(base, { mediaKey: 'k-tall', fileName: 'tall.png' });
    const overlayId = added.state.overlays[0].id;
    const updated = updateOverlayWipe(added.state, overlayId, { transform: panned });
    expect(updated.overlays[0].transform.panY).toBeCloseTo(1.2, 4);

    const rotated = rotateOverlayTransform(updated.overlays[0].transform, 90);
    expect(rotated.rotation).toBe(90);
    expect(rotated.panX).toBe(0);
    expect(rotated.panY).toBe(0);
  });
});
