import {
  DEFAULT_OVERLAY_OPACITY,
  DEFAULT_OVERLAY_SIZE,
  IMAGE_EXTENSIONS,
  MAX_OVERLAYS,
  MAX_OVERLAY_OPACITY,
  MAX_OVERLAY_SIZE,
  MAX_SCALE,
  MIN_OVERLAY_OPACITY,
  MIN_OVERLAY_SIZE,
  MIN_SCALE
} from './constants';
import { generateId } from './layout';
import {
  DEFAULT_TRANSFORM,
  clampNumber,
  isQuarterTurnRotation,
  normalizeRotation
} from './transform';
import type { MediaTransform, OverlayShape, OverlayWipe, WorkspaceState } from './types';

/** ワイプ中心座標の最小・最大（画面外への完全消失を防ぐ） */
export const MIN_OVERLAY_POS = 0.04;
export const MAX_OVERLAY_POS = 0.96;

/** ワイプの最小ピクセル寸法 */
export const MIN_OVERLAY_PX = 48;

/** ワイプ新規作成時の入力 */
export interface CreateOverlayWipeInput {
  id?: string;
  mediaKey: string;
  fileName: string;
  mimeType?: string;
  fileSize?: number;
  shape?: OverlayShape;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  transform?: MediaTransform;
  opacity?: number;
  locked?: boolean;
  visible?: boolean;
}

/** ワイプ更新パッチ */
export type OverlayWipePatch = Partial<Omit<OverlayWipe, 'id'>>;

/** ワイプ追加結果 */
export interface OverlayMutationResult {
  ok: boolean;
  state: WorkspaceState;
  reason?: string;
  overlayId?: string;
}

/** ステージ上のピクセル単位ボックス */
export interface OverlayBoxPx {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** ワイプ枠内に隙間なくカバー表示する実アスペクト比画像サイズ */
export interface OverlayImageLayout {
  imgWidth: number;
  imgHeight: number;
  contentRatioX: number;
  contentRatioY: number;
}

/** ワイプ内部画像のパン許容上限（枠サイズ比率） */
export interface OverlayPanBounds {
  maxPanX: number;
  maxPanY: number;
}

/**
 * ワイプ枠と元画像サイズ・回転角度から、見切れずにカバー表示できる全体画像サイズを算出する
 */
export function computeOverlayImageLayout(
  naturalWidth: number,
  naturalHeight: number,
  boxWidth: number,
  boxHeight: number,
  rotation?: unknown
): OverlayImageLayout | null {
  if (
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    !Number.isFinite(boxWidth) ||
    !Number.isFinite(boxHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0 ||
    boxWidth <= 0 ||
    boxHeight <= 0
  ) {
    return null;
  }

  const quarter = isQuarterTurnRotation(rotation);
  const effW = quarter ? naturalHeight : naturalWidth;
  const effH = quarter ? naturalWidth : naturalHeight;
  const coverScale = Math.max(boxWidth / effW, boxHeight / effH);

  return {
    imgWidth: naturalWidth * coverScale,
    imgHeight: naturalHeight * coverScale,
    contentRatioX: (effW * coverScale) / boxWidth,
    contentRatioY: (effH * coverScale) / boxHeight
  };
}

/**
 * 拡大率と画像カバー比率から、画像の端まで移動できるパン許容範囲を算出する
 */
export function computeOverlayPanBounds(
  scale: number,
  contentRatioX: number,
  contentRatioY: number
): OverlayPanBounds {
  const s = clampNumber(scale, MIN_SCALE, MAX_SCALE);
  return {
    maxPanX: Math.max(0, (Math.max(contentRatioX, 1) * s - 1) / 2) + 0.45,
    maxPanY: Math.max(0, (Math.max(contentRatioY, 1) * s - 1) / 2) + 0.45
  };
}

/**
 * ワイプ用の transform を安全な範囲へクランプする
 * bounds 未指定時（データ保存・正規化時）は細長い画像も端まで動かせる幅広な上限を許容する
 */
export function clampOverlayTransform(
  transform: MediaTransform,
  bounds?: OverlayPanBounds
): MediaTransform {
  const scale = clampNumber(transform.scale, MIN_SCALE, MAX_SCALE);
  const maxPanX = bounds ? bounds.maxPanX : (scale - 1) / 2 + 5.0;
  const maxPanY = bounds ? bounds.maxPanY : (scale - 1) / 2 + 5.0;
  return {
    scale: Math.round(scale * 1000) / 1000,
    panX: Math.round(clampNumber(transform.panX, -maxPanX, maxPanX) * 10000) / 10000,
    panY: Math.round(clampNumber(transform.panY, -maxPanY, maxPanY) * 10000) / 10000,
    rotation: normalizeRotation(transform.rotation)
  };
}

/**
 * ワイプ内のドラッグ移動量をパンへ加算する（動的バウンド・回転保持対応）
 */
export function panOverlayByDelta(
  current: MediaTransform,
  deltaX: number,
  deltaY: number,
  boxWidth: number,
  boxHeight: number,
  bounds?: OverlayPanBounds
): MediaTransform {
  const safeW = Math.max(boxWidth, 1);
  const safeH = Math.max(boxHeight, 1);
  return clampOverlayTransform(
    {
      scale: current.scale,
      panX: current.panX + deltaX / safeW,
      panY: current.panY + deltaY / safeH,
      rotation: normalizeRotation(current.rotation)
    },
    bounds
  );
}

/**
 * ワイプ内のカーソル位置固定点ズームを行う（動的バウンド・回転保持対応）
 */
export function zoomOverlayAtPoint(
  current: MediaTransform,
  nextScale: number,
  cursorNormX: number,
  cursorNormY: number,
  bounds?: OverlayPanBounds
): MediaTransform {
  const clampedCurrentScale = clampNumber(current.scale, MIN_SCALE, MAX_SCALE);
  const clampedNextScale = clampNumber(nextScale, MIN_SCALE, MAX_SCALE);
  const rotation = normalizeRotation(current.rotation);

  if (clampedNextScale === clampedCurrentScale) {
    return clampOverlayTransform({ ...current, rotation }, bounds);
  }

  const cx = clampNumber(cursorNormX, 0, 1) - 0.5;
  const cy = clampNumber(cursorNormY, 0, 1) - 0.5;
  const ratio = clampedNextScale / clampedCurrentScale;

  const nextPanX = cx - (cx - current.panX) * ratio;
  const nextPanY = cy - (cy - current.panY) * ratio;

  return clampOverlayTransform(
    {
      scale: clampedNextScale,
      panX: nextPanX,
      panY: nextPanY,
      rotation
    },
    bounds
  );
}

/**
 * ワイプ内画像を90度回転させ、拡大率を維持したまま位置を中央へリセットする
 */
export function rotateOverlayTransform(
  current: MediaTransform,
  deltaDeg: 90 | -90
): MediaTransform {
  const nextRotation = normalizeRotation(normalizeRotation(current.rotation) + deltaDeg);
  return clampOverlayTransform({
    scale: current.scale,
    panX: 0,
    panY: 0,
    rotation: nextRotation
  });
}

/** 対応画像判定（循環import回避のためローカル定義） */
function isSupportedImageFileLocal(fileName: string, mimeType?: string): boolean {
  if (typeof mimeType === 'string' && mimeType.toLowerCase().startsWith('image/')) {
    return true;
  }
  const idx = fileName.lastIndexOf('.');
  if (idx < 0) return false;
  const ext = fileName.slice(idx).toLowerCase();
  return (IMAGE_EXTENSIONS as readonly string[]).includes(ext);
}

/**
 * 形状文字列を安全な OverlayShape へ正規化する
 */
export function normalizeOverlayShape(raw: unknown): OverlayShape {
  if (raw === 'circle' || raw === 'ellipse' || raw === 'rect') {
    return raw;
  }
  return 'circle';
}

/**
 * ワイプ中心座標を安全な範囲へクランプする
 */
export function clampOverlayPosition(value: number): number {
  return Math.round(clampNumber(value, MIN_OVERLAY_POS, MAX_OVERLAY_POS) * 10000) / 10000;
}

/**
 * ワイプサイズ比率を安全な範囲へクランプする
 */
export function clampOverlaySize(value: number): number {
  return Math.round(clampNumber(value, MIN_OVERLAY_SIZE, MAX_OVERLAY_SIZE) * 10000) / 10000;
}

/**
 * ワイプ不透明度を安全な範囲へクランプする
 */
export function clampOverlayOpacity(value: number): number {
  return Math.round(clampNumber(value, MIN_OVERLAY_OPACITY, MAX_OVERLAY_OPACITY) * 1000) / 1000;
}

/**
 * 入力値からクランプ済みの OverlayWipe を生成する
 */
export function createOverlayWipe(input: CreateOverlayWipeInput): OverlayWipe {
  const rawTransform = input.transform ?? DEFAULT_TRANSFORM;
  const overlay: OverlayWipe = {
    id: input.id && input.id.trim() ? input.id : generateId('overlay'),
    mediaKey: input.mediaKey,
    fileName: input.fileName,
    shape: normalizeOverlayShape(input.shape),
    x: clampOverlayPosition(typeof input.x === 'number' ? input.x : 0.5),
    y: clampOverlayPosition(typeof input.y === 'number' ? input.y : 0.5),
    width: clampOverlaySize(
      typeof input.width === 'number' ? input.width : DEFAULT_OVERLAY_SIZE
    ),
    height: clampOverlaySize(
      typeof input.height === 'number' ? input.height : DEFAULT_OVERLAY_SIZE
    ),
    transform: clampOverlayTransform(rawTransform),
    opacity: clampOverlayOpacity(
      typeof input.opacity === 'number' ? input.opacity : DEFAULT_OVERLAY_OPACITY
    ),
    locked: input.locked === true,
    visible: input.visible !== false
  };

  if (typeof input.mimeType === 'string' && input.mimeType) {
    overlay.mimeType = input.mimeType;
  }
  if (typeof input.fileSize === 'number' && Number.isFinite(input.fileSize) && input.fileSize >= 0) {
    overlay.fileSize = input.fileSize;
  }

  return overlay;
}

/**
 * ワークスペースへオーバーレイワイプを1件追加する（上限 MAX_OVERLAYS）
 */
export function addOverlayWipe(
  state: WorkspaceState,
  input: CreateOverlayWipeInput
): OverlayMutationResult {
  if (state.overlays.length >= MAX_OVERLAYS) {
    return {
      ok: false,
      state,
      reason: `ワイプは最大 ${MAX_OVERLAYS} 個までです。`
    };
  }
  const created = createOverlayWipe(input);
  return {
    ok: true,
    overlayId: created.id,
    state: {
      ...state,
      overlays: [...state.overlays, created]
    }
  };
}

/**
 * 指定IDのオーバーレイワイプをクランプしつつ部分更新する
 */
export function updateOverlayWipe(
  state: WorkspaceState,
  overlayId: string,
  patch: OverlayWipePatch
): WorkspaceState {
  let changed = false;
  const nextOverlays = state.overlays.map((overlay) => {
    if (overlay.id !== overlayId) return overlay;
    changed = true;

    const next: OverlayWipe = {
      ...overlay,
      mediaKey:
        typeof patch.mediaKey === 'string' && patch.mediaKey.trim()
          ? patch.mediaKey
          : overlay.mediaKey,
      fileName:
        typeof patch.fileName === 'string' && patch.fileName.trim()
          ? patch.fileName
          : overlay.fileName,
      shape: patch.shape !== undefined ? normalizeOverlayShape(patch.shape) : overlay.shape,
      x: patch.x !== undefined ? clampOverlayPosition(patch.x) : overlay.x,
      y: patch.y !== undefined ? clampOverlayPosition(patch.y) : overlay.y,
      width: patch.width !== undefined ? clampOverlaySize(patch.width) : overlay.width,
      height: patch.height !== undefined ? clampOverlaySize(patch.height) : overlay.height,
      transform:
        patch.transform !== undefined ? clampOverlayTransform(patch.transform) : overlay.transform,
      opacity:
        patch.opacity !== undefined ? clampOverlayOpacity(patch.opacity) : overlay.opacity,
      locked: patch.locked !== undefined ? Boolean(patch.locked) : overlay.locked,
      visible: patch.visible !== undefined ? Boolean(patch.visible) : overlay.visible
    };

    if ('mimeType' in patch) {
      if (typeof patch.mimeType === 'string' && patch.mimeType) {
        next.mimeType = patch.mimeType;
      } else {
        delete next.mimeType;
      }
    }
    if ('fileSize' in patch) {
      if (typeof patch.fileSize === 'number' && Number.isFinite(patch.fileSize) && patch.fileSize >= 0) {
        next.fileSize = patch.fileSize;
      } else {
        delete next.fileSize;
      }
    }

    return next;
  });

  return changed ? { ...state, overlays: nextOverlays } : state;
}

/**
 * 指定IDのオーバーレイワイプを削除する
 */
export function removeOverlayWipe(state: WorkspaceState, overlayId: string): WorkspaceState {
  const nextOverlays = state.overlays.filter((overlay) => overlay.id !== overlayId);
  if (nextOverlays.length === state.overlays.length) return state;
  return { ...state, overlays: nextOverlays };
}

/**
 * 指定IDのオーバーレイワイプを配列末尾（最前面）へ移動する
 */
export function bringOverlayToFront(state: WorkspaceState, overlayId: string): WorkspaceState {
  const idx = state.overlays.findIndex((overlay) => overlay.id === overlayId);
  if (idx < 0 || idx === state.overlays.length - 1) return state;
  const target = state.overlays[idx];
  const rest = [...state.overlays.slice(0, idx), ...state.overlays.slice(idx + 1)];
  return { ...state, overlays: [...rest, target] };
}

/**
 * すべてのオーバーレイワイプのロック状態を一括設定する
 */
export function setAllOverlaysLocked(state: WorkspaceState, locked: boolean): WorkspaceState {
  if (state.overlays.length === 0) return state;
  return {
    ...state,
    overlays: state.overlays.map((overlay) => ({ ...overlay, locked }))
  };
}

/**
 * すべてのオーバーレイワイプの表示状態を一括設定する
 */
export function setAllOverlaysVisible(state: WorkspaceState, visible: boolean): WorkspaceState {
  if (state.overlays.length === 0) return state;
  return {
    ...state,
    overlays: state.overlays.map((overlay) => ({ ...overlay, visible }))
  };
}

/**
 * ステージサイズからワイプの描画位置・サイズ（ピクセル）を算出する
 * circle の場合は短辺基準で 1:1 の正方形を維持する
 */
export function computeOverlayBoxPx(
  overlay: OverlayWipe,
  stageWidth: number,
  stageHeight: number
): OverlayBoxPx {
  const safeW = Math.max(stageWidth, 1);
  const safeH = Math.max(stageHeight, 1);

  let width: number;
  let height: number;
  if (overlay.shape === 'circle') {
    const side = Math.max(MIN_OVERLAY_PX, Math.min(safeW, safeH) * overlay.width);
    width = side;
    height = side;
  } else {
    width = Math.max(MIN_OVERLAY_PX, safeW * overlay.width);
    height = Math.max(MIN_OVERLAY_PX, safeH * overlay.height);
  }

  const centerX = overlay.x * safeW;
  const centerY = overlay.y * safeH;

  return {
    left: centerX - width / 2,
    top: centerY - height / 2,
    width,
    height
  };
}

/**
 * 形状変更時に見た目の大きさが急に跳ねないようサイズ比率を再計算する
 */
export function computeSizePatchForShapeChange(
  overlay: OverlayWipe,
  nextShape: OverlayShape,
  stageWidth: number,
  stageHeight: number
): { shape: OverlayShape; width: number; height: number } {
  const currentBox = computeOverlayBoxPx(overlay, stageWidth, stageHeight);
  const safeW = Math.max(stageWidth, 1);
  const safeH = Math.max(stageHeight, 1);

  if (nextShape === 'circle') {
    const minSide = Math.min(safeW, safeH);
    const currentShort = Math.min(currentBox.width, currentBox.height);
    const ratio = clampOverlaySize(currentShort / minSide);
    return {
      shape: 'circle',
      width: ratio,
      height: ratio
    };
  }

  return {
    shape: nextShape,
    width: clampOverlaySize(currentBox.width / safeW),
    height: clampOverlaySize(currentBox.height / safeH)
  };
}

/**
 * 保存・読込された生データを安全な OverlayWipe へ正規化する（不正・非画像は null）
 */
export function normalizeOverlayWipe(raw: unknown): OverlayWipe | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.mediaKey !== 'string' || obj.mediaKey.trim() === '') return null;
  if (typeof obj.fileName !== 'string' || obj.fileName.trim() === '') return null;

  const mimeType = typeof obj.mimeType === 'string' ? obj.mimeType : undefined;
  if (!isSupportedImageFileLocal(obj.fileName, mimeType)) return null;

  const rawTransform =
    obj.transform && typeof obj.transform === 'object'
      ? (obj.transform as Record<string, unknown>)
      : {};

  return createOverlayWipe({
    id: typeof obj.id === 'string' && obj.id ? obj.id : undefined,
    mediaKey: obj.mediaKey,
    fileName: obj.fileName,
    mimeType,
    fileSize: typeof obj.fileSize === 'number' ? obj.fileSize : undefined,
    shape: normalizeOverlayShape(obj.shape),
    x: typeof obj.x === 'number' ? obj.x : 0.5,
    y: typeof obj.y === 'number' ? obj.y : 0.5,
    width: typeof obj.width === 'number' ? obj.width : DEFAULT_OVERLAY_SIZE,
    height: typeof obj.height === 'number' ? obj.height : DEFAULT_OVERLAY_SIZE,
    transform: {
      scale: typeof rawTransform.scale === 'number' ? rawTransform.scale : DEFAULT_TRANSFORM.scale,
      panX: typeof rawTransform.panX === 'number' ? rawTransform.panX : DEFAULT_TRANSFORM.panX,
      panY: typeof rawTransform.panY === 'number' ? rawTransform.panY : DEFAULT_TRANSFORM.panY,
      rotation: normalizeRotation(rawTransform.rotation)
    },
    opacity: typeof obj.opacity === 'number' ? obj.opacity : DEFAULT_OVERLAY_OPACITY,
    locked: obj.locked === true,
    visible: obj.visible !== false
  });
}
