import { clampNumber } from './transform';

/** 矢印キー（← / →）の標準シーク刻み（秒） */
export const VIDEO_SEEK_STEP_SEC = 1;

/** Shift + 矢印キー（← / →）のシーク刻み（秒） */
export const VIDEO_SEEK_FAST_STEP_SEC = 2;

/** ショートカット入力除外の対象外とする <input> の type 一覧 */
const NON_TEXT_INPUT_TYPES = new Set([
  'range',
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset'
]);

/** 動画ステージで扱うキーボードショートカットのアクション */
export type VideoShortcutAction =
  | { type: 'step-frame'; direction: -1 | 1 }
  | { type: 'seek-seconds'; deltaSec: number }
  | { type: 'capture-frame' }
  | { type: 'set-loop-a' }
  | { type: 'set-loop-b' }
  | { type: 'clear-loop' };

/** 判定に必要な最小限のキーボードイベント情報 */
export interface KeyboardEventLike {
  key: string;
  code: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

/** 動画ショートカット判定時のフォーカス・状態オプション */
export interface VideoShortcutOptions {
  isSeekSliderFocused: boolean;
  isVolumeSliderFocused: boolean;
  hasLoopPoints: boolean;
}

interface TargetElementLike {
  tagName?: unknown;
  type?: unknown;
  isContentEditable?: unknown;
}

/**
 * テキスト／数値入力欄など、グローバルショートカットを無効化すべき要素か判定する
 * range / checkbox / radio / button などの非テキスト系 <input> は除外しない
 */
export function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') {
    return false;
  }
  const el = target as TargetElementLike;
  if (el.isContentEditable === true) {
    return true;
  }
  const tagName = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tagName === 'TEXTAREA' || tagName === 'SELECT') {
    return true;
  }
  if (tagName === 'INPUT') {
    const inputType = typeof el.type === 'string' ? el.type.toLowerCase() : 'text';
    return !NON_TEXT_INPUT_TYPES.has(inputType);
  }
  return false;
}

/**
 * 対象要素がスライダー（<input type="range">）か判定する
 */
export function isRangeInputTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') {
    return false;
  }
  const el = target as TargetElementLike;
  const tagName = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  const inputType = typeof el.type === 'string' ? el.type.toLowerCase() : '';
  return tagName === 'INPUT' && inputType === 'range';
}

/**
 * 動画窓がアクティブなときのキーボードイベントから実行すべきアクションを解決する
 * - IME ON や日本語キーボード環境でも動作するよう Comma / Period / KeyS は e.code も併用する
 * - [ / ] / \ は JIS/US 配列で物理コードが異なるため e.key（＋全角候補）のみで判定する
 */
export function resolveVideoShortcutAction(
  event: KeyboardEventLike,
  options: VideoShortcutOptions
): VideoShortcutAction | null {
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return null;
  }

  // シークバー選択中のみ ↑ / ↓ で1フレームコマ送り
  if (options.isSeekSliderFocused) {
    if (event.key === 'ArrowUp' || event.code === 'ArrowUp') {
      return { type: 'step-frame', direction: 1 };
    }
    if (event.key === 'ArrowDown' || event.code === 'ArrowDown') {
      return { type: 'step-frame', direction: -1 };
    }
  }

  // 音量スライダー選択中はブラウザ標準の音量調整を優先し、矢印キーを横取りしない
  if (!options.isVolumeSliderFocused) {
    const stepSec = event.shiftKey ? VIDEO_SEEK_FAST_STEP_SEC : VIDEO_SEEK_STEP_SEC;
    if (event.key === 'ArrowLeft' || event.code === 'ArrowLeft') {
      return { type: 'seek-seconds', deltaSec: -stepSec };
    }
    if (event.key === 'ArrowRight' || event.code === 'ArrowRight') {
      return { type: 'seek-seconds', deltaSec: stepSec };
    }
  }

  if (!event.shiftKey) {
    if (event.code === 'Comma' || event.key === ',' || event.key === '、') {
      return { type: 'step-frame', direction: -1 };
    }
    if (event.code === 'Period' || event.key === '.' || event.key === '。') {
      return { type: 'step-frame', direction: 1 };
    }
    if (event.code === 'KeyS' || event.key.toLowerCase() === 's') {
      return { type: 'capture-frame' };
    }
  }

  // A-Bループ操作（JIS/US配列で e.code が異なるため e.key ベースで判定）
  if (event.key === '[' || event.key === '「') {
    return { type: 'set-loop-a' };
  }
  if (event.key === ']' || event.key === '」') {
    return { type: 'set-loop-b' };
  }
  if (
    (event.key === '\\' ||
      event.key === '¥' ||
      event.key === '￥' ||
      event.key === '＼') &&
    options.hasLoopPoints
  ) {
    return { type: 'clear-loop' };
  }

  return null;
}

/**
 * 基準時刻と増減秒数から、動画長（duration）内にクランプした次のシーク時刻を計算する
 */
export function computeNextSeekTime(
  baseTime: number,
  deltaSec: number,
  duration: number
): number {
  if (!Number.isFinite(duration) || duration <= 0) {
    return 0;
  }
  const safeBase = Number.isFinite(baseTime) ? baseTime : 0;
  return clampNumber(safeBase + deltaSec, 0, duration);
}
