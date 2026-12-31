import {
  DEFAULT_FADE_MS,
  DEFAULT_INTERVAL_SEC,
  IMAGE_EXTENSIONS,
  MAX_FADE_MS,
  MAX_INTERVAL_SEC,
  MAX_OVERLAYS,
  MAX_PANES,
  MAX_SPLIT_RATIO,
  MAX_VIDEO_PANES,
  MIN_FADE_MS,
  MIN_INTERVAL_SEC,
  MIN_SPLIT_RATIO,
  PASSCODE_REGEX,
  VIDEO_EXTENSIONS
} from './constants';
import {
  collectPaneIds,
  createDefaultPane,
  createInitialWorkspace,
  generateId
} from './layout';
import { normalizeOverlayWipe } from './overlay';
import { DEFAULT_TRANSFORM, clampNumber, clampTransform, normalizeRotation } from './transform';
import type {
  CustomLayoutTemplateRecord,
  LayoutNode,
  MediaItem,
  MediaKind,
  OverlayWipe,
  PaneBlueprint,
  PaneState,
  PasscodeHash,
  PresetRecord,
  VideoLoopRange,
  WorkspaceState
} from './types';
import { MIN_LOOP_SPAN_SEC, roundTimeSec } from './videoLoop';

const naturalCollator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' });

/**
 * 数値自然順比較
 */
export function naturalCompare(a: string, b: string): number {
  return naturalCollator.compare(a, b);
}

/**
 * ファイルパス・ファイル名から拡張子（小文字）を取得する
 */
export function getLowerExtension(filePath: string): string {
  const idx = filePath.lastIndexOf('.');
  if (idx < 0) return '';
  return filePath.slice(idx).toLowerCase();
}

/**
 * 指定されたメディア種別に対応するファイル拡張子か判定する
 */
export function isSupportedMediaPath(filePath: string, kind?: MediaKind): boolean {
  const ext = getLowerExtension(filePath);
  if (kind === 'image') {
    return (IMAGE_EXTENSIONS as readonly string[]).includes(ext);
  }
  if (kind === 'video') {
    return (VIDEO_EXTENSIONS as readonly string[]).includes(ext);
  }
  return (
    (IMAGE_EXTENSIONS as readonly string[]).includes(ext) ||
    (VIDEO_EXTENSIONS as readonly string[]).includes(ext)
  );
}

/**
 * ファイル名とMIMEタイプから対応メディアか判定する（MIME優先＋拡張子フォールバック）
 */
export function isSupportedMediaFile(
  fileName: string,
  mimeType: string | undefined,
  kind?: MediaKind
): boolean {
  const normalizedMime = (mimeType ?? '').trim().toLowerCase();
  if (normalizedMime) {
    if (normalizedMime.startsWith('image/')) {
      return kind === undefined || kind === 'image';
    }
    if (normalizedMime.startsWith('video/')) {
      return kind === undefined || kind === 'video';
    }
  }
  return isSupportedMediaPath(fileName, kind);
}

/**
 * パスからファイル名部分を取り出す（Windows/POSIX両対応）
 */
export function extractFileName(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

/**
 * 動画アイテムのA-Bループ区間を正規化する（不正・両方未設定は undefined）
 */
export function normalizeVideoLoopRange(raw: unknown): VideoLoopRange | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;

  let startSec: number | null =
    typeof obj.startSec === 'number' && Number.isFinite(obj.startSec) && obj.startSec >= 0
      ? roundTimeSec(obj.startSec)
      : null;
  let endSec: number | null =
    typeof obj.endSec === 'number' && Number.isFinite(obj.endSec) && obj.endSec >= 0
      ? roundTimeSec(obj.endSec)
      : null;

  if (startSec === null && endSec === null) {
    return undefined;
  }

  let enabled = obj.enabled === true;
  if (startSec !== null && endSec !== null) {
    if (startSec > endSec) {
      const tmp = startSec;
      startSec = endSec;
      endSec = tmp;
    }
    if (endSec - startSec < MIN_LOOP_SPAN_SEC) {
      enabled = false;
    }
  }

  return { startSec, endSec, enabled };
}

function normalizeMediaItem(raw: unknown): MediaItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  // JSON互換性のため、mediaKey が無い場合は旧形式の filePath へフォールバックする
  const rawKey =
    typeof obj.mediaKey === 'string' && obj.mediaKey.trim() !== ''
      ? obj.mediaKey
      : typeof obj.filePath === 'string' && obj.filePath.trim() !== ''
        ? obj.filePath
        : '';
  if (!rawKey) return null;

  const fileName =
    typeof obj.fileName === 'string' && obj.fileName
      ? obj.fileName
      : extractFileName(rawKey);

  const rawTransform =
    obj.transform && typeof obj.transform === 'object'
      ? (obj.transform as Record<string, unknown>)
      : {};

  const transform = clampTransform({
    scale: typeof rawTransform.scale === 'number' ? rawTransform.scale : DEFAULT_TRANSFORM.scale,
    panX: typeof rawTransform.panX === 'number' ? rawTransform.panX : DEFAULT_TRANSFORM.panX,
    panY: typeof rawTransform.panY === 'number' ? rawTransform.panY : DEFAULT_TRANSFORM.panY,
    rotation: normalizeRotation(rawTransform.rotation)
  });

  const item: MediaItem = {
    id: typeof obj.id === 'string' && obj.id ? obj.id : generateId('item'),
    mediaKey: rawKey,
    fileName,
    transform
  };

  if (typeof obj.mimeType === 'string' && obj.mimeType.trim() !== '') {
    item.mimeType = obj.mimeType.trim();
  }
  if (typeof obj.fileSize === 'number' && Number.isFinite(obj.fileSize) && obj.fileSize >= 0) {
    item.fileSize = Math.floor(obj.fileSize);
  }
  const loopRange = normalizeVideoLoopRange(obj.loopRange);
  if (loopRange) {
    item.loopRange = loopRange;
  }

  return item;
}

function normalizePaneState(id: string, raw: unknown, forceImage: boolean): PaneState {
  const fallback = createDefaultPane('image', id);
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;

  const rawKind: MediaKind = obj.kind === 'video' ? 'video' : 'image';
  const kind: MediaKind = forceImage ? 'image' : rawKind;

  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const items: MediaItem[] = [];
  for (const entry of rawItems) {
    const normalized = normalizeMediaItem(entry);
    if (
      normalized &&
      isSupportedMediaFile(normalized.fileName, normalized.mimeType, kind)
    ) {
      items.push(normalized);
    }
  }

  const rawIndex = typeof obj.currentIndex === 'number' ? Math.floor(obj.currentIndex) : 0;
  const currentIndex = items.length > 0 ? clampNumber(rawIndex, 0, items.length - 1) : 0;

  return {
    id,
    kind,
    items,
    currentIndex,
    intervalSec:
      typeof obj.intervalSec === 'number'
        ? clampNumber(obj.intervalSec, MIN_INTERVAL_SEC, MAX_INTERVAL_SEC)
        : DEFAULT_INTERVAL_SEC,
    transition: obj.transition === 'fade' ? 'fade' : 'instant',
    fadeDurationMs:
      typeof obj.fadeDurationMs === 'number'
        ? clampNumber(obj.fadeDurationMs, MIN_FADE_MS, MAX_FADE_MS)
        : DEFAULT_FADE_MS,
    isPlaying: typeof obj.isPlaying === 'boolean' ? obj.isPlaying : true,
    muted: typeof obj.muted === 'boolean' ? obj.muted : true,
    volume: typeof obj.volume === 'number' ? clampNumber(obj.volume, 0, 1) : 0.8,
    loopList: typeof obj.loopList === 'boolean' ? obj.loopList : true,
    playbackRate:
      typeof obj.playbackRate === 'number' ? clampNumber(obj.playbackRate, 0.25, 4.0) : 1.0
  };
}

function normalizeLayoutNode(
  raw: unknown,
  seenIds: Set<string>,
  remainingSlots: { count: number }
): LayoutNode | null {
  if (!raw || typeof raw !== 'object' || remainingSlots.count <= 0) return null;
  const obj = raw as Record<string, unknown>;

  if (obj.type === 'leaf') {
    if (typeof obj.paneId !== 'string' || !obj.paneId || seenIds.has(obj.paneId)) {
      return null;
    }
    seenIds.add(obj.paneId);
    remainingSlots.count -= 1;
    return { type: 'leaf', paneId: obj.paneId };
  }

  if (obj.type === 'split') {
    const first = normalizeLayoutNode(obj.first, seenIds, remainingSlots);
    const second = normalizeLayoutNode(obj.second, seenIds, remainingSlots);
    if (!first && !second) return null;
    if (!first) return second;
    if (!second) return first;

    return {
      type: 'split',
      id: typeof obj.id === 'string' && obj.id ? obj.id : generateId('split'),
      direction: obj.direction === 'vertical' ? 'vertical' : 'horizontal',
      ratio:
        typeof obj.ratio === 'number'
          ? clampNumber(obj.ratio, MIN_SPLIT_RATIO, MAX_SPLIT_RATIO)
          : 0.5,
      first,
      second
    };
  }

  return null;
}

/**
 * 保存データやインポートデータを安全な WorkspaceState に正規化する
 * 窓上限(8)・動画窓上限(3)・各種数値範囲の逸脱を修復する
 */
export function normalizeWorkspaceState(raw: unknown): WorkspaceState {
  if (!raw || typeof raw !== 'object') {
    return createInitialWorkspace();
  }
  const obj = raw as Record<string, unknown>;
  const seenIds = new Set<string>();
  const remainingSlots = { count: MAX_PANES };
  const layout = normalizeLayoutNode(obj.layout, seenIds, remainingSlots);

  if (!layout) {
    return createInitialWorkspace();
  }

  const paneIds = collectPaneIds(layout);
  const rawPanes =
    obj.panes && typeof obj.panes === 'object'
      ? (obj.panes as Record<string, unknown>)
      : {};

  const panes: Record<string, PaneState> = {};
  let videoCount = 0;

  for (const id of paneIds) {
    const rawPane = rawPanes[id];
    const wantsVideo =
      rawPane && typeof rawPane === 'object' && (rawPane as Record<string, unknown>).kind === 'video';
    const forceImage = Boolean(wantsVideo && videoCount >= MAX_VIDEO_PANES);
    const normalizedPane = normalizePaneState(id, rawPane, forceImage);
    if (normalizedPane.kind === 'video') {
      videoCount += 1;
    }
    panes[id] = normalizedPane;
  }

  const activePaneId =
    typeof obj.activePaneId === 'string' && panes[obj.activePaneId]
      ? obj.activePaneId
      : paneIds[0];

  const overlays: OverlayWipe[] = [];
  if (Array.isArray(obj.overlays)) {
    const seenOverlayIds = new Set<string>();
    for (const rawOverlay of obj.overlays) {
      if (overlays.length >= MAX_OVERLAYS) break;
      const normalizedOverlay = normalizeOverlayWipe(rawOverlay);
      if (!normalizedOverlay) continue;
      const id = seenOverlayIds.has(normalizedOverlay.id)
        ? generateId('overlay')
        : normalizedOverlay.id;
      seenOverlayIds.add(id);
      overlays.push(
        id === normalizedOverlay.id ? normalizedOverlay : { ...normalizedOverlay, id }
      );
    }
  }

  return {
    layout,
    panes,
    activePaneId,
    overlays
  };
}

/**
 * パスコードが4桁の半角数字であるか検証する
 */
export function isValidPasscode(passcode: unknown): passcode is string {
  return typeof passcode === 'string' && PASSCODE_REGEX.test(passcode);
}

/**
 * 保存済みパスコードハッシュの形式を正規化する（不正な場合は undefined）
 */
export function normalizePasscodeHash(raw: unknown): PasscodeHash | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (obj.algorithm !== 'pbkdf2-sha256') return undefined;
  if (
    typeof obj.iterations !== 'number' ||
    !Number.isInteger(obj.iterations) ||
    obj.iterations < 10000 ||
    obj.iterations > 1000000
  ) {
    return undefined;
  }
  if (typeof obj.salt !== 'string' || !/^[0-9a-f]{32}$/i.test(obj.salt)) return undefined;
  if (typeof obj.hash !== 'string' || !/^[0-9a-f]{64}$/i.test(obj.hash)) return undefined;
  return {
    algorithm: 'pbkdf2-sha256',
    iterations: obj.iterations,
    salt: obj.salt.toLowerCase(),
    hash: obj.hash.toLowerCase()
  };
}

/**
 * プリセットレコードの正規化（不正な場合は null）
 */
export function normalizePresetRecord(raw: unknown): PresetRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.name !== 'string' || obj.name.trim() === '') return null;
  if (!obj.state || typeof obj.state !== 'object') return null;

  const passcodeHash = normalizePasscodeHash(obj.passcodeHash);

  const record: PresetRecord = {
    id: typeof obj.id === 'string' && obj.id ? obj.id : generateId('preset'),
    name: obj.name.trim(),
    updatedAt:
      typeof obj.updatedAt === 'string' && obj.updatedAt
        ? obj.updatedAt
        : new Date().toISOString(),
    state: normalizeWorkspaceState(obj.state)
  };

  if (passcodeHash) {
    record.passcodeHash = passcodeHash;
  }

  return record;
}

function normalizePaneBlueprint(id: string, raw: unknown, forceImage: boolean): PaneBlueprint {
  const fallback = createDefaultPane('image', id);
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawKind: MediaKind = obj.kind === 'video' ? 'video' : 'image';
  const kind: MediaKind = forceImage ? 'image' : rawKind;

  return {
    id,
    kind,
    intervalSec:
      typeof obj.intervalSec === 'number'
        ? clampNumber(obj.intervalSec, MIN_INTERVAL_SEC, MAX_INTERVAL_SEC)
        : fallback.intervalSec,
    transition: obj.transition === 'fade' ? 'fade' : 'instant',
    fadeDurationMs:
      typeof obj.fadeDurationMs === 'number'
        ? clampNumber(obj.fadeDurationMs, MIN_FADE_MS, MAX_FADE_MS)
        : fallback.fadeDurationMs,
    muted: typeof obj.muted === 'boolean' ? obj.muted : fallback.muted,
    volume: typeof obj.volume === 'number' ? clampNumber(obj.volume, 0, 1) : fallback.volume,
    loopList: typeof obj.loopList === 'boolean' ? obj.loopList : fallback.loopList,
    playbackRate:
      typeof obj.playbackRate === 'number'
        ? clampNumber(obj.playbackRate, 0.25, 4.0)
        : fallback.playbackRate
  };
}

/**
 * カスタムレイアウトテンプレート（メディアなし）を安全な状態に正規化する
 */
export function normalizeLayoutTemplateRecord(raw: unknown): CustomLayoutTemplateRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.name !== 'string' || obj.name.trim() === '') return null;

  const seenIds = new Set<string>();
  const remainingSlots = { count: MAX_PANES };
  const layout = normalizeLayoutNode(obj.layout, seenIds, remainingSlots);
  if (!layout) return null;

  const rawPanes =
    obj.panes && typeof obj.panes === 'object'
      ? (obj.panes as Record<string, unknown>)
      : {};

  const panes: Record<string, PaneBlueprint> = {};
  let videoCount = 0;

  for (const id of collectPaneIds(layout)) {
    const rawPane = rawPanes[id];
    const wantsVideo =
      rawPane &&
      typeof rawPane === 'object' &&
      (rawPane as Record<string, unknown>).kind === 'video';
    const forceImage = Boolean(wantsVideo && videoCount >= MAX_VIDEO_PANES);
    const bp = normalizePaneBlueprint(id, rawPane, forceImage);
    if (bp.kind === 'video') {
      videoCount += 1;
    }
    panes[id] = bp;
  }

  return {
    id: typeof obj.id === 'string' && obj.id ? obj.id : generateId('tmpl'),
    name: obj.name.trim(),
    updatedAt:
      typeof obj.updatedAt === 'string' && obj.updatedAt
        ? obj.updatedAt
        : new Date().toISOString(),
    layout,
    panes
  };
}
