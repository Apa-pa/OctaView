import { describe, expect, it } from 'vitest';
import {
  resolveActiveLoopBounds,
  roundTimeSec,
  setLoopPointA,
  setLoopPointB
} from '../src/shared/videoLoop';

describe('videoLoop', () => {
  it('秒数を0.01秒単位へ安全に丸める', () => {
    expect(roundTimeSec(12.345)).toBe(12.35);
    expect(roundTimeSec(-3)).toBe(0);
    expect(roundTimeSec(Number.NaN)).toBe(0);
  });

  it('A点・B点を順に設定すると有効なA-Bループになる', () => {
    const afterA = setLoopPointA(undefined, 10.25);
    expect(afterA).toEqual({ startSec: 10.25, endSec: null, enabled: false });

    const afterB = setLoopPointB(afterA, 25.5);
    expect(afterB.ok).toBe(true);
    if (afterB.ok) {
      expect(afterB.range).toEqual({ startSec: 10.25, endSec: 25.5, enabled: true });
    }
  });

  it('A点未設定でB点を設定した場合は0秒〜B点で有効になる', () => {
    const res = setLoopPointB(undefined, 15);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.range).toEqual({ startSec: 0, endSec: 15, enabled: true });
    }
  });

  it('B点をA点より前に設定すると自動で入れ替えて有効化する', () => {
    const res = setLoopPointB({ startSec: 20, endSec: null, enabled: false }, 8);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.range).toEqual({ startSec: 8, endSec: 20, enabled: true });
    }
  });

  it('A点とB点が0.1秒未満の場合はB点設定を拒否する', () => {
    const res = setLoopPointB({ startSec: 10, endSec: null, enabled: false }, 10.05);
    expect(res.ok).toBe(false);
    const fromZero = setLoopPointB(undefined, 0.05);
    expect(fromZero.ok).toBe(false);
  });

  it('既存B点より後ろにA点を動かすとB点がリセットされる', () => {
    const next = setLoopPointA({ startSec: 5, endSec: 10, enabled: true }, 12);
    expect(next).toEqual({ startSec: 12, endSec: null, enabled: false });

    const kept = setLoopPointA({ startSec: 5, endSec: 10, enabled: true }, 7);
    expect(kept).toEqual({ startSec: 7, endSec: 10, enabled: true });
  });

  it('resolveActiveLoopBounds は有効時のみduration内にクランプして返す', () => {
    expect(
      resolveActiveLoopBounds({ startSec: 5, endSec: 100, enabled: true }, 30)
    ).toEqual({ startSec: 5, endSec: 30 });
    expect(
      resolveActiveLoopBounds({ startSec: 5, endSec: null, enabled: true }, 30)
    ).toEqual({ startSec: 5, endSec: 30 });
    expect(
      resolveActiveLoopBounds({ startSec: 5, endSec: 15, enabled: false }, 30)
    ).toBeNull();
    expect(
      resolveActiveLoopBounds({ startSec: 10, endSec: 10.05, enabled: true }, 30)
    ).toBeNull();
    expect(
      resolveActiveLoopBounds({ startSec: 5, endSec: 15, enabled: true }, 0)
    ).toBeNull();
  });
});
