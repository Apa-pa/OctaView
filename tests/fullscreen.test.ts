import { describe, expect, it, vi } from 'vitest';
import {
  getIsFullscreen,
  isFullscreenSupported,
  isIosDevice,
  isStandalonePwa,
  toggleDocumentFullscreen
} from '../src/services/fullscreen';

function createMockWindow(options: {
  standalone?: boolean;
  displayModes?: string[];
}): Window {
  const modeSet = new Set(options.displayModes ?? []);
  return {
    navigator: {
      standalone: options.standalone
    },
    matchMedia: (query: string) => ({
      matches: Array.from(modeSet).some((mode) => query.includes(mode)),
      media: query
    })
  } as unknown as Window;
}

describe('fullscreen', () => {
  describe('isStandalonePwa', () => {
    it('navigator.standalone が true の場合は true を返す', () => {
      const win = createMockWindow({ standalone: true });
      expect(isStandalonePwa(win)).toBe(true);
    });

    it('display-mode が standalone または fullscreen の場合は true を返す', () => {
      expect(isStandalonePwa(createMockWindow({ displayModes: ['standalone'] }))).toBe(true);
      expect(isStandalonePwa(createMockWindow({ displayModes: ['fullscreen'] }))).toBe(true);
    });

    it('通常ブラウザ環境では false を返す', () => {
      expect(isStandalonePwa(createMockWindow({ standalone: false, displayModes: [] }))).toBe(
        false
      );
    });
  });

  describe('isIosDevice', () => {
    it('iPhone / iPad の UA および iPadOS デスクトップモードで true を返す', () => {
      expect(
        isIosDevice({
          userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
          platform: 'iPhone',
          maxTouchPoints: 5
        } as Navigator)
      ).toBe(true);

      expect(
        isIosDevice({
          userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)',
          platform: 'iPad',
          maxTouchPoints: 5
        } as Navigator)
      ).toBe(true);

      expect(
        isIosDevice({
          userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
          platform: 'MacIntel',
          maxTouchPoints: 5
        } as Navigator)
      ).toBe(true);
    });

    it('Windows / Android では false を返す', () => {
      expect(
        isIosDevice({
          userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
          platform: 'Win32',
          maxTouchPoints: 0
        } as Navigator)
      ).toBe(false);

      expect(
        isIosDevice({
          userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9)',
          platform: 'Linux armv8l',
          maxTouchPoints: 5
        } as Navigator)
      ).toBe(false);
    });
  });

  describe('isFullscreenSupported', () => {
    it('標準 API または WebKit API が有効なら true を返す', () => {
      const standardDoc = {
        fullscreenEnabled: true,
        documentElement: { requestFullscreen: vi.fn() }
      } as unknown as Document;
      expect(isFullscreenSupported(standardDoc)).toBe(true);

      const webkitDoc = {
        webkitFullscreenEnabled: true,
        documentElement: { webkitRequestFullscreen: vi.fn() }
      } as unknown as Document;
      expect(isFullscreenSupported(webkitDoc)).toBe(true);
    });

    it('fullscreenEnabled が false または API 未実装（iPhone 相当）なら false を返す', () => {
      const disabledDoc = {
        fullscreenEnabled: false,
        documentElement: { requestFullscreen: vi.fn() }
      } as unknown as Document;
      expect(isFullscreenSupported(disabledDoc)).toBe(false);

      const disabledWithWebkitDoc = {
        fullscreenEnabled: false,
        webkitFullscreenEnabled: true,
        documentElement: { webkitRequestFullscreen: vi.fn() }
      } as unknown as Document;
      expect(isFullscreenSupported(disabledWithWebkitDoc)).toBe(false);

      const iosLikeDoc = {
        documentElement: {}
      } as unknown as Document;
      expect(isFullscreenSupported(iosLikeDoc)).toBe(false);
    });
  });

  describe('toggleDocumentFullscreen', () => {
    it('非対応環境では unsupported: true を返す', async () => {
      const iosLikeDoc = {
        documentElement: {}
      } as unknown as Document;

      await expect(toggleDocumentFullscreen(iosLikeDoc)).resolves.toEqual({
        ok: false,
        isFullscreen: false,
        unsupported: true
      });
    });

    it('対応環境でフルスクリーンの開始と解除ができる', async () => {
      const requestFullscreen = vi.fn().mockResolvedValue(undefined);
      const exitFullscreen = vi.fn().mockResolvedValue(undefined);
      const doc = {
        fullscreenEnabled: true,
        fullscreenElement: null as Element | null,
        exitFullscreen,
        documentElement: { requestFullscreen }
      } as unknown as Document;

      const enterRes = await toggleDocumentFullscreen(doc);
      expect(requestFullscreen).toHaveBeenCalledTimes(1);
      expect(enterRes).toEqual({ ok: true, isFullscreen: true });

      (doc as { fullscreenElement: Element | null }).fullscreenElement =
        {} as Element;
      expect(getIsFullscreen(doc)).toBe(true);

      const exitRes = await toggleDocumentFullscreen(doc);
      expect(exitFullscreen).toHaveBeenCalledTimes(1);
      expect(exitRes).toEqual({ ok: true, isFullscreen: false });
    });

    it('requestFullscreen が拒否された場合は failedToEnter: true を返す', async () => {
      const requestFullscreen = vi.fn().mockRejectedValue(new Error('not allowed'));
      const doc = {
        fullscreenEnabled: true,
        fullscreenElement: null,
        documentElement: { requestFullscreen }
      } as unknown as Document;

      await expect(toggleDocumentFullscreen(doc)).resolves.toEqual({
        ok: false,
        isFullscreen: false,
        failedToEnter: true
      });
    });
  });
});
