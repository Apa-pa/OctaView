import { MAX_SCALE, MIN_SCALE } from './constants';
import type { MediaTransform } from './types';

/** デフォルトの表示位置・倍率 */
export const DEFAULT_TRANSFORM: MediaTransform = {
  scale: 1,
  panX: 0,
  panY: 0
};

/**
 * 数値と許容範囲を使って値をクランプする
 */
export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(value, min), max);
}

/**
 * ズーム倍率とパン位置を安全な範囲に収める
 * 拡大率が 1.0 のときも少し位置をずらせるよう余白 0.45 を許容する
 */
export function clampTransform(transform: MediaTransform): MediaTransform {
  const scale = clampNumber(transform.scale, MIN_SCALE, MAX_SCALE);
  const maxPan = (scale - 1) / 2 + 0.45;
  return {
    scale: Math.round(scale * 1000) / 1000,
    panX: Math.round(clampNumber(transform.panX, -maxPan, maxPan) * 10000) / 10000,
    panY: Math.round(clampNumber(transform.panY, -maxPan, maxPan) * 10000) / 10000
  };
}

/**
 * カーソル／ピンチ中心位置（コンテナ左上を 0,0、右下を 1,1 とする正規化座標）を固定点としてズームする
 */
export function zoomAtPoint(
  current: MediaTransform,
  nextScale: number,
  cursorNormX: number,
  cursorNormY: number
): MediaTransform {
  const clampedCurrentScale = clampNumber(current.scale, MIN_SCALE, MAX_SCALE);
  const clampedNextScale = clampNumber(nextScale, MIN_SCALE, MAX_SCALE);

  if (clampedNextScale === clampedCurrentScale) {
    return clampTransform(current);
  }

  // コンテナ中心を原点とした座標へ変換
  const cx = clampNumber(cursorNormX, 0, 1) - 0.5;
  const cy = clampNumber(cursorNormY, 0, 1) - 0.5;
  const ratio = clampedNextScale / clampedCurrentScale;

  const nextPanX = cx - (cx - current.panX) * ratio;
  const nextPanY = cy - (cy - current.panY) * ratio;

  return clampTransform({
    scale: clampedNextScale,
    panX: nextPanX,
    panY: nextPanY
  });
}

/**
 * ピクセル単位のドラッグ移動量をコンテナサイズ基準の比率パンに変換して加算する
 */
export function panByDelta(
  current: MediaTransform,
  deltaX: number,
  deltaY: number,
  containerWidth: number,
  containerHeight: number
): MediaTransform {
  const safeW = Math.max(containerWidth, 1);
  const safeH = Math.max(containerHeight, 1);
  return clampTransform({
    scale: current.scale,
    panX: current.panX + deltaX / safeW,
    panY: current.panY + deltaY / safeH
  });
}

/**
 * MediaTransform を CSS の transform 文字列に変換する
 * 等倍かつ中央（初期状態）のときは不要なGPU合成レイヤー化を避けるため 'none' を返す
 */
export function toCssTransform(transform: MediaTransform): string {
  const t = clampTransform(transform);
  if (t.scale === 1 && t.panX === 0 && t.panY === 0) {
    return 'none';
  }
  return `translate(${t.panX * 100}%, ${t.panY * 100}%) scale(${t.scale})`;
}

/** 元メディア解像度上の切り抜き矩形（ピクセル単位） */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * 現在のステージサイズとズーム・パン設定から、元メディア解像度上の可視切り抜き領域（余白・黒帯除外）を計算する
 */
export function computeVisibleMediaCropRect(
  mediaWidth: number,
  mediaHeight: number,
  stageWidth: number,
  stageHeight: number,
  transform: MediaTransform
): CropRect | null {
  if (
    !Number.isFinite(mediaWidth) ||
    !Number.isFinite(mediaHeight) ||
    !Number.isFinite(stageWidth) ||
    !Number.isFinite(stageHeight) ||
    mediaWidth <= 0 ||
    mediaHeight <= 0 ||
    stageWidth <= 0 ||
    stageHeight <= 0
  ) {
    return null;
  }

  const t = clampTransform(transform);
  // object-fit: contain による初期フィット倍率と現在の実効倍率
  const fitScale = Math.min(stageWidth / mediaWidth, stageHeight / mediaHeight);
  const effectiveScale = fitScale * t.scale;

  // ステージの可視範囲 [0, stageWidth] x [0, stageHeight] を元メディア座標系へ逆変換
  const rawLeft = mediaWidth / 2 + ((-0.5 - t.panX) * stageWidth) / effectiveScale;
  const rawRight = mediaWidth / 2 + ((0.5 - t.panX) * stageWidth) / effectiveScale;
  const rawTop = mediaHeight / 2 + ((-0.5 - t.panY) * stageHeight) / effectiveScale;
  const rawBottom = mediaHeight / 2 + ((0.5 - t.panY) * stageHeight) / effectiveScale;

  // 映像部分のみを残す（黒帯・余白を除外する）ため元メディア範囲にクリップ
  const left = Math.round(clampNumber(rawLeft, 0, mediaWidth));
  const right = Math.round(clampNumber(rawRight, 0, mediaWidth));
  const top = Math.round(clampNumber(rawTop, 0, mediaHeight));
  const bottom = Math.round(clampNumber(rawBottom, 0, mediaHeight));

  const width = right - left;
  const height = bottom - top;

  if (width <= 0 || height <= 0) {
    return null;
  }

  return {
    x: left,
    y: top,
    width,
    height
  };
}
