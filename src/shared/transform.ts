import { MAX_SCALE, MIN_SCALE } from './constants';
import type { MediaRotation, MediaTransform } from './types';

/** デフォルトの表示位置・倍率・回転 */
export const DEFAULT_TRANSFORM: MediaTransform = {
  scale: 1,
  panX: 0,
  panY: 0,
  rotation: 0
};

/**
 * 数値と許容範囲を使って値をクランプする
 */
export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(value, min), max);
}

/**
 * 回転角度を 0 / 90 / 180 / 270 のいずれかへ正規化する
 */
export function normalizeRotation(raw: unknown): MediaRotation {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return 0;
  }
  const snapped = ((Math.round(raw / 90) * 90) % 360 + 360) % 360;
  if (snapped === 90 || snapped === 180 || snapped === 270) {
    return snapped;
  }
  return 0;
}

/**
 * 90度または270度回転（縦横が入れ替わる回転）かどうかを判定する
 */
export function isQuarterTurnRotation(rotation: unknown): boolean {
  const normalized = normalizeRotation(rotation);
  return normalized === 90 || normalized === 270;
}

/**
 * ズーム倍率・パン位置・回転角度を安全な範囲に収める
 * 拡大率が 1.0 のときも少し位置をずらせるよう余白 0.45 を許容する
 */
export function clampTransform(transform: MediaTransform): MediaTransform {
  const scale = clampNumber(transform.scale, MIN_SCALE, MAX_SCALE);
  const maxPan = (scale - 1) / 2 + 0.45;
  return {
    scale: Math.round(scale * 1000) / 1000,
    panX: Math.round(clampNumber(transform.panX, -maxPan, maxPan) * 10000) / 10000,
    panY: Math.round(clampNumber(transform.panY, -maxPan, maxPan) * 10000) / 10000,
    rotation: normalizeRotation(transform.rotation)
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
  const rotation = normalizeRotation(current.rotation);

  if (clampedNextScale === clampedCurrentScale) {
    return clampTransform({ ...current, rotation });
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
    panY: nextPanY,
    rotation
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
    panY: current.panY + deltaY / safeH,
    rotation: normalizeRotation(current.rotation)
  });
}

/**
 * 現在の拡大率を保ちつつ、指定方向へ90度回転して位置を中央へリセットする
 */
export function rotateTransform(
  current: MediaTransform,
  deltaDeg: 90 | -90
): MediaTransform {
  const nextRotation = normalizeRotation(normalizeRotation(current.rotation) + deltaDeg);
  return clampTransform({
    scale: current.scale,
    panX: 0,
    panY: 0,
    rotation: nextRotation
  });
}

/**
 * ダブルクリック／ダブルタップ時のリセット処理
 * - ズームまたは位置が変更されていれば回転を維持したまま等倍・中央へ戻す
 * - すでに等倍・中央かつ回転中であれば回転も 0 度へ戻す
 */
export function resetTransformForDoubleClick(current: MediaTransform): MediaTransform {
  const t = clampTransform(current);
  if (t.scale !== 1 || t.panX !== 0 || t.panY !== 0) {
    return {
      scale: 1,
      panX: 0,
      panY: 0,
      rotation: normalizeRotation(t.rotation)
    };
  }
  return { ...DEFAULT_TRANSFORM };
}

/**
 * パン＆ズームのみを CSS の transform 文字列に変換する
 */
export function toCssPanScaleTransform(transform: MediaTransform): string {
  const t = clampTransform(transform);
  if (t.scale === 1 && t.panX === 0 && t.panY === 0) {
    return 'none';
  }
  return `translate(${t.panX * 100}%, ${t.panY * 100}%) scale(${t.scale})`;
}

/**
 * 回転のみを CSS の transform 文字列に変換する
 */
export function toCssRotationTransform(transform: MediaTransform): string {
  const rotation = normalizeRotation(transform.rotation);
  if (rotation === 0) {
    return 'none';
  }
  return `rotate(${rotation}deg)`;
}

/**
 * MediaTransform を CSS の transform 文字列に変換する
 * 等倍かつ中央かつ未回転（初期状態）のときは不要なGPU合成レイヤー化を避けるため 'none' を返す
 */
export function toCssTransform(transform: MediaTransform): string {
  const panScale = toCssPanScaleTransform(transform);
  const rotation = toCssRotationTransform(transform);
  if (panScale === 'none' && rotation === 'none') {
    return 'none';
  }
  if (panScale === 'none') {
    return rotation;
  }
  if (rotation === 'none') {
    return panScale;
  }
  return `${panScale} ${rotation}`;
}

/** 元メディア解像度上の切り抜き矩形（ピクセル単位） */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * 現在のステージサイズとズーム・パン・回転設定から、回転後メディア解像度上の可視切り抜き領域（余白・黒帯除外）を計算する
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
  const quarter = isQuarterTurnRotation(t.rotation);
  const effectiveMediaWidth = quarter ? mediaHeight : mediaWidth;
  const effectiveMediaHeight = quarter ? mediaWidth : mediaHeight;

  // object-fit: contain による初期フィット倍率と現在の実効倍率
  const fitScale = Math.min(stageWidth / effectiveMediaWidth, stageHeight / effectiveMediaHeight);
  const effectiveScale = fitScale * t.scale;

  // ステージの可視範囲 [0, stageWidth] x [0, stageHeight] を回転後メディア座標系へ逆変換
  const rawLeft = effectiveMediaWidth / 2 + ((-0.5 - t.panX) * stageWidth) / effectiveScale;
  const rawRight = effectiveMediaWidth / 2 + ((0.5 - t.panX) * stageWidth) / effectiveScale;
  const rawTop = effectiveMediaHeight / 2 + ((-0.5 - t.panY) * stageHeight) / effectiveScale;
  const rawBottom = effectiveMediaHeight / 2 + ((0.5 - t.panY) * stageHeight) / effectiveScale;

  // 映像部分のみを残す（黒帯・余白を除外する）ため回転後メディア範囲にクリップ
  const left = Math.round(clampNumber(rawLeft, 0, effectiveMediaWidth));
  const right = Math.round(clampNumber(rawRight, 0, effectiveMediaWidth));
  const top = Math.round(clampNumber(rawTop, 0, effectiveMediaHeight));
  const bottom = Math.round(clampNumber(rawBottom, 0, effectiveMediaHeight));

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
