import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildFrameFileName, saveCapturedFrameBlob } from '../src/services/filePicker';

describe('動画スクショ保存機能 (filePicker.ts)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('buildFrameFileName は禁止文字を置換し、負数やNaNも安全に整形する', () => {
    expect(buildFrameFileName('clip:01/test?.mp4', 65.43)).toBe(
      'clip_01_test__frame_01m05s43.png'
    );
    expect(buildFrameFileName('movie.webm', -5)).toBe('movie_frame_00m00s00.png');
    expect(buildFrameFileName('movie.webm', Number.NaN)).toBe('movie_frame_00m00s00.png');
    expect(buildFrameFileName('noext', 3.07)).toBe('noext_frame_00m03s07.png');
  });

  it('PC環境ではダウンロードリンク経由で保存し、ObjectURLは10秒後に解放される', async () => {
    vi.useFakeTimers();

    const clicked: string[] = [];
    const appended: unknown[] = [];
    const removed: unknown[] = [];
    const fakeLink = {
      href: '',
      download: '',
      rel: '',
      click: vi.fn(() => clicked.push(fakeLink.download))
    };

    const createObjectURL = vi.fn(() => 'blob:fake-png');
    const revokeObjectURL = vi.fn();

    vi.stubGlobal('window', {
      matchMedia: vi.fn(() => ({ matches: false })),
      setTimeout: globalThis.setTimeout
    });
    vi.stubGlobal('navigator', { maxTouchPoints: 0 });
    vi.stubGlobal('document', {
      createElement: vi.fn(() => fakeLink),
      body: {
        appendChild: vi.fn((el: unknown) => appended.push(el)),
        removeChild: vi.fn((el: unknown) => removed.push(el))
      }
    });
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });

    const blob = new Blob(['png-bytes'], { type: 'image/png' });
    const res = await saveCapturedFrameBlob(blob, 'sample.mp4', 12.34);

    expect(res).toEqual({
      ok: true,
      fileName: 'sample_frame_00m12s34.png',
      method: 'download'
    });
    expect(clicked).toEqual(['sample_frame_00m12s34.png']);
    expect(appended).toHaveLength(1);
    expect(removed).toHaveLength(1);

    // 1.5秒時点ではまだ解放されない
    vi.advanceTimersByTime(1500);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    // 10秒経過で解放される
    vi.advanceTimersByTime(8500);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:fake-png');
  });

  it('タッチ端末ではWeb Share APIを優先し、キャンセル時はcanceled: trueを返す', async () => {
    const share = vi.fn(async () => undefined);
    const canShare = vi.fn(() => true);

    vi.stubGlobal('window', {
      matchMedia: vi.fn(() => ({ matches: true })),
      setTimeout: globalThis.setTimeout
    });
    vi.stubGlobal('navigator', { maxTouchPoints: 5, share, canShare });

    const blob = new Blob(['png'], { type: 'image/png' });
    const okRes = await saveCapturedFrameBlob(blob, 'iphone.mov', 4.5);
    expect(okRes).toEqual({
      ok: true,
      fileName: 'iphone_frame_00m04s50.png',
      method: 'share'
    });
    expect(share).toHaveBeenCalledTimes(1);

    share.mockRejectedValueOnce(new DOMException('cancel', 'AbortError'));
    const canceledRes = await saveCapturedFrameBlob(blob, 'iphone.mov', 4.5);
    expect(canceledRes).toEqual({
      ok: false,
      fileName: 'iphone_frame_00m04s50.png',
      method: 'share',
      canceled: true
    });
  });

  it('タッチ端末でWeb Share APIが失敗した場合はダウンロードへフォールバックする', async () => {
    vi.useFakeTimers();

    const share = vi.fn(async () => {
      throw new Error('share failed');
    });
    const canShare = vi.fn(() => true);
    const fakeLink = {
      href: '',
      download: '',
      rel: '',
      click: vi.fn()
    };

    vi.stubGlobal('window', {
      matchMedia: vi.fn(() => ({ matches: true })),
      setTimeout: globalThis.setTimeout
    });
    vi.stubGlobal('navigator', { maxTouchPoints: 5, share, canShare });
    vi.stubGlobal('document', {
      createElement: vi.fn(() => fakeLink),
      body: {
        appendChild: vi.fn(),
        removeChild: vi.fn()
      }
    });
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:fallback'),
      revokeObjectURL: vi.fn()
    });

    const blob = new Blob(['png'], { type: 'image/png' });
    const res = await saveCapturedFrameBlob(blob, 'tablet.mp4', 1.25);

    expect(share).toHaveBeenCalledTimes(1);
    expect(fakeLink.click).toHaveBeenCalledTimes(1);
    expect(res).toEqual({
      ok: true,
      fileName: 'tablet_frame_00m01s25.png',
      method: 'download'
    });
  });
});
