import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TRANSFORM,
  clampTransform,
  computeVisibleMediaCropRect,
  panByDelta,
  toCssTransform,
  zoomAtPoint
} from '../src/shared/transform';

describe('transform', () => {
  it('初期状態では transform に none を返す', () => {
    expect(toCssTransform(DEFAULT_TRANSFORM)).toBe('none');
  });

  it('倍率とパン位置を安全な範囲へクランプする', () => {
    const clamped = clampTransform({ scale: 20, panX: 100, panY: -100 });
    expect(clamped.scale).toBe(8);
    expect(clamped.panX).toBe(3.95);
    expect(clamped.panY).toBe(-3.95);
  });

  it('中心点基準でズームしたときパンが維持される', () => {
    const next = zoomAtPoint(DEFAULT_TRANSFORM, 2, 0.5, 0.5);
    expect(next.scale).toBe(2);
    expect(next.panX).toBe(0);
    expect(next.panY).toBe(0);
  });

  it('端を固定点にしてズームすると固定点方向へオフセットが調整される', () => {
    const next = zoomAtPoint(DEFAULT_TRANSFORM, 2, 1, 0.5);
    expect(next.scale).toBe(2);
    expect(next.panX).toBe(-0.5);
    expect(next.panY).toBe(0);
  });

  it('ピクセル差分をコンテナ比率パンへ変換する', () => {
    const next = panByDelta({ scale: 2, panX: 0, panY: 0 }, 50, -25, 200, 100);
    expect(next.panX).toBe(0.25);
    expect(next.panY).toBe(-0.25);
  });

  it('等倍表示時の可視切り抜き矩形が元解像度全体になる', () => {
    const rect = computeVisibleMediaCropRect(1920, 1080, 800, 600, DEFAULT_TRANSFORM);
    expect(rect).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
  });

  it('2倍ズーム中央表示時の可視切り抜き矩形が中央の半分になる', () => {
    const rect = computeVisibleMediaCropRect(1000, 500, 1000, 500, {
      scale: 2,
      panX: 0,
      panY: 0
    });
    expect(rect).toEqual({ x: 250, y: 125, width: 500, height: 250 });
  });
});
