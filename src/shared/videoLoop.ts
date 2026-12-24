import { clampNumber } from './transform';
import type { VideoLoopRange } from './types';

/** A-Bループ区間の最小長さ（秒） */
export const MIN_LOOP_SPAN_SEC = 0.1;

/**
 * 秒数を 0.01 秒単位に丸める（負値・非有限数は 0）
 */
export function roundTimeSec(sec: number): number {
  if (!Number.isFinite(sec) || sec < 0) return 0;
  return Math.round(sec * 100) / 100;
}

/**
 * 有効な A-B ループ区間を動画長（duration）に対して解決する
 * 無効・未設定・区間不足の場合は null を返す
 */
export function resolveActiveLoopBounds(
  loopRange: VideoLoopRange | undefined,
  duration: number
): { startSec: number; endSec: number } | null {
  if (!loopRange || !loopRange.enabled) return null;
  if (!Number.isFinite(duration) || duration <= 0) return null;
  if (loopRange.startSec === null && loopRange.endSec === null) return null;

  const startSec = clampNumber(loopRange.startSec ?? 0, 0, duration);
  const endSec = clampNumber(loopRange.endSec ?? duration, 0, duration);

  if (endSec - startSec < MIN_LOOP_SPAN_SEC) {
    return null;
  }

  return { startSec, endSec };
}

/**
 * 現在位置を A点（開始位置）として設定した新しい VideoLoopRange を返す
 */
export function setLoopPointA(
  current: VideoLoopRange | undefined,
  timeSec: number
): VideoLoopRange {
  const a = roundTimeSec(timeSec);
  if (
    current &&
    current.endSec !== null &&
    a + MIN_LOOP_SPAN_SEC <= current.endSec
  ) {
    return {
      startSec: a,
      endSec: current.endSec,
      enabled: true
    };
  }
  return {
    startSec: a,
    endSec: null,
    enabled: false
  };
}

/**
 * 現在位置を B点（終了位置）として設定した新しい VideoLoopRange を返す
 * A点より手前を指定した場合は自動で A/B を入れ替えて有効化する
 */
export function setLoopPointB(
  current: VideoLoopRange | undefined,
  timeSec: number
):
  | { ok: true; range: VideoLoopRange }
  | { ok: false; reason: string } {
  const b = roundTimeSec(timeSec);

  if (!current || current.startSec === null) {
    if (b < MIN_LOOP_SPAN_SEC) {
      return {
        ok: false,
        reason: 'A点とB点は0.1秒以上離して設定してください。'
      };
    }
    return {
      ok: true,
      range: {
        startSec: 0,
        endSec: b,
        enabled: true
      }
    };
  }

  const a = current.startSec;
  if (Math.abs(b - a) < MIN_LOOP_SPAN_SEC) {
    return {
      ok: false,
      reason: 'A点とB点は0.1秒以上離して設定してください。'
    };
  }

  if (b < a) {
    return {
      ok: true,
      range: {
        startSec: b,
        endSec: a,
        enabled: true
      }
    };
  }

  return {
    ok: true,
    range: {
      startSec: a,
      endSec: b,
      enabled: true
    }
  };
}
