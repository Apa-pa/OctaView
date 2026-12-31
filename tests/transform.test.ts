import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TRANSFORM,
  clampTransform,
  computeVisibleMediaCropRect,
  normalizeRotation,
  panByDelta,
  resetTransformForDoubleClick,
  rotateTransform,
  toCssPanScaleTransform,
  toCssRotationTransform,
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

  it('normalizeRotation は 0/90/180/270・負数・360・不正値を正しく正規化する', () => {
    expect(normalizeRotation(0)).toBe(0);
    expect(normalizeRotation(90)).toBe(90);
    expect(normalizeRotation(180)).toBe(180);
    expect(normalizeRotation(270)).toBe(270);
    expect(normalizeRotation(-90)).toBe(270);
    expect(normalizeRotation(360)).toBe(0);
    expect(normalizeRotation(undefined)).toBe(0);
    expect(normalizeRotation('invalid')).toBe(0);
  });

  it('rotateTransform / resetTransformForDoubleClick / CSS変換が正しく動作する', () => {
    const zoomed = { scale: 2, panX: 0.3, panY: -0.2, rotation: 0 as const };
    const r90 = rotateTransform(zoomed, 90);
    expect(r90).toEqual({ scale: 2, panX: 0, panY: 0, rotation: 90 });
    expect(rotateTransform(DEFAULT_TRANSFORM, -90).rotation).toBe(270);

    expect(toCssPanScaleTransform({ scale: 1, panX: 0, panY: 0, rotation: 90 })).toBe('none');
    expect(toCssRotationTransform({ scale: 1, panX: 0, panY: 0, rotation: 90 })).toBe('rotate(90deg)');
    expect(toCssTransform({ scale: 1.5, panX: 0.2, panY: -0.1, rotation: 270 })).toBe(
      'translate(20%, -10%) scale(1.5) rotate(270deg)'
    );

    const adjusted = resetTransformForDoubleClick({
      scale: 2,
      panX: 0.1,
      panY: -0.1,
      rotation: 90
    });
    expect(adjusted).toEqual({ scale: 1, panX: 0, panY: 0, rotation: 90 });
    expect(resetTransformForDoubleClick(adjusted)).toEqual({
      scale: 1,
      panX: 0,
      panY: 0,
      rotation: 0
    });
  });

  it('computeVisibleMediaCropRect は 90°/270° 回転時に縦横入れ替わった解像度で切り抜く', () => {
    const full = computeVisibleMediaCropRect(1920, 1080, 540, 960, {
      scale: 1,
      panX: 0,
      panY: 0,
      rotation: 90
    });
    expect(full).toEqual({ x: 0, y: 0, width: 1080, height: 1920 });

    const zoomed2x = computeVisibleMediaCropRect(1920, 1080, 540, 960, {
      scale: 2,
      panX: 0,
      panY: 0,
      rotation: 270
    });
    expect(zoomed2x).toEqual({ x: 270, y: 480, width: 540, height: 960 });
  });
});
