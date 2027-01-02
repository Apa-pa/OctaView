import { describe, expect, it } from 'vitest';
import {
  computeNextSeekTime,
  isEditableKeyboardTarget,
  isRangeInputTarget,
  resolveVideoShortcutAction,
  type KeyboardEventLike,
  type VideoShortcutOptions
} from '../src/shared/videoShortcuts';

function createKeyEvent(overrides: Partial<KeyboardEventLike>): KeyboardEventLike {
  return {
    key: '',
    code: '',
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    ...overrides
  };
}

function createOptions(overrides: Partial<VideoShortcutOptions> = {}): VideoShortcutOptions {
  return {
    isSeekSliderFocused: false,
    isVolumeSliderFocused: false,
    hasLoopPoints: false,
    ...overrides
  };
}

describe('videoShortcuts', () => {
  describe('isEditableKeyboardTarget', () => {
    it('range / checkbox などの非テキスト系inputや通常要素は除外しない', () => {
      expect(isEditableKeyboardTarget(null)).toBe(false);
      expect(
        isEditableKeyboardTarget({ tagName: 'INPUT', type: 'range' } as unknown as EventTarget)
      ).toBe(false);
      expect(
        isEditableKeyboardTarget({ tagName: 'INPUT', type: 'checkbox' } as unknown as EventTarget)
      ).toBe(false);
      expect(
        isEditableKeyboardTarget({ tagName: 'INPUT', type: 'button' } as unknown as EventTarget)
      ).toBe(false);
      expect(isEditableKeyboardTarget({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false);
      expect(isEditableKeyboardTarget({ tagName: 'DIV' } as unknown as EventTarget)).toBe(false);
    });

    it('テキスト・数値入力欄やセレクト、contentEditableは除外する', () => {
      expect(
        isEditableKeyboardTarget({ tagName: 'INPUT', type: 'text' } as unknown as EventTarget)
      ).toBe(true);
      expect(
        isEditableKeyboardTarget({ tagName: 'INPUT', type: 'number' } as unknown as EventTarget)
      ).toBe(true);
      expect(isEditableKeyboardTarget({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
      expect(isEditableKeyboardTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(
        true
      );
      expect(isEditableKeyboardTarget({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(true);
      expect(
        isEditableKeyboardTarget({
          tagName: 'DIV',
          isContentEditable: true
        } as unknown as EventTarget)
      ).toBe(true);
    });
  });

  describe('isRangeInputTarget', () => {
    it('input[type="range"] のみ true を返す', () => {
      expect(
        isRangeInputTarget({ tagName: 'INPUT', type: 'range' } as unknown as EventTarget)
      ).toBe(true);
      expect(
        isRangeInputTarget({ tagName: 'INPUT', type: 'text' } as unknown as EventTarget)
      ).toBe(false);
      expect(isRangeInputTarget(null)).toBe(false);
    });
  });

  describe('resolveVideoShortcutAction', () => {
    it('通常の左右矢印で1秒、Shift+左右矢印で2秒シークする', () => {
      const opts = createOptions();
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'ArrowLeft', code: 'ArrowLeft' }),
          opts
        )
      ).toEqual({ type: 'seek-seconds', deltaSec: -1 });
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'ArrowRight', code: 'ArrowRight' }),
          opts
        )
      ).toEqual({ type: 'seek-seconds', deltaSec: 1 });
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'ArrowLeft', code: 'ArrowLeft', shiftKey: true }),
          opts
        )
      ).toEqual({ type: 'seek-seconds', deltaSec: -2 });
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'ArrowRight', code: 'ArrowRight', shiftKey: true }),
          opts
        )
      ).toEqual({ type: 'seek-seconds', deltaSec: 2 });
    });

    it('シークバーフォーカス中は上下矢印でコマ送り、左右矢印で秒シークする', () => {
      const opts = createOptions({ isSeekSliderFocused: true });
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'ArrowUp', code: 'ArrowUp' }),
          opts
        )
      ).toEqual({ type: 'step-frame', direction: 1 });
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'ArrowDown', code: 'ArrowDown' }),
          opts
        )
      ).toEqual({ type: 'step-frame', direction: -1 });
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'ArrowLeft', code: 'ArrowLeft' }),
          opts
        )
      ).toEqual({ type: 'seek-seconds', deltaSec: -1 });
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'ArrowRight', code: 'ArrowRight' }),
          opts
        )
      ).toEqual({ type: 'seek-seconds', deltaSec: 1 });
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'ArrowRight', code: 'ArrowRight', shiftKey: true }),
          opts
        )
      ).toEqual({ type: 'seek-seconds', deltaSec: 2 });
    });

    it('シークバー未フォーカス時は上下矢印を処理しない', () => {
      const opts = createOptions({ isSeekSliderFocused: false });
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'ArrowUp', code: 'ArrowUp' }),
          opts
        )
      ).toBeNull();
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'ArrowDown', code: 'ArrowDown' }),
          opts
        )
      ).toBeNull();
    });

    it('音量スライダーフォーカス中は矢印キーを奪わず、コマ送りは受け付ける', () => {
      const opts = createOptions({ isVolumeSliderFocused: true });
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'ArrowLeft', code: 'ArrowLeft' }),
          opts
        )
      ).toBeNull();
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'ArrowRight', code: 'ArrowRight' }),
          opts
        )
      ).toBeNull();
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'ArrowUp', code: 'ArrowUp' }),
          opts
        )
      ).toBeNull();
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'ArrowDown', code: 'ArrowDown' }),
          opts
        )
      ).toBeNull();
      expect(
        resolveVideoShortcutAction(createKeyEvent({ key: ',', code: 'Comma' }), opts)
      ).toEqual({ type: 'step-frame', direction: -1 });
      expect(
        resolveVideoShortcutAction(createKeyEvent({ key: '.', code: 'Period' }), opts)
      ).toEqual({ type: 'step-frame', direction: 1 });
    });

    it('日本語IME ON時も e.code と全角記号でコマ送り・PNG保存が効く', () => {
      const opts = createOptions();
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'Process', code: 'Comma' }),
          opts
        )
      ).toEqual({ type: 'step-frame', direction: -1 });
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'Process', code: 'Period' }),
          opts
        )
      ).toEqual({ type: 'step-frame', direction: 1 });
      expect(
        resolveVideoShortcutAction(createKeyEvent({ key: '、', code: '' }), opts)
      ).toEqual({ type: 'step-frame', direction: -1 });
      expect(
        resolveVideoShortcutAction(createKeyEvent({ key: '。', code: '' }), opts)
      ).toEqual({ type: 'step-frame', direction: 1 });
      expect(
        resolveVideoShortcutAction(createKeyEvent({ key: 'Process', code: 'KeyS' }), opts)
      ).toEqual({ type: 'capture-frame' });
    });

    it('A-Bループ操作は e.key と全角候補で動作し、解除は設定ありのときのみ有効', () => {
      const noLoop = createOptions({ hasLoopPoints: false });
      const withLoop = createOptions({ hasLoopPoints: true });

      expect(
        resolveVideoShortcutAction(createKeyEvent({ key: '[', code: 'BracketRight' }), noLoop)
      ).toEqual({ type: 'set-loop-a' });
      expect(
        resolveVideoShortcutAction(createKeyEvent({ key: '「', code: 'BracketRight' }), noLoop)
      ).toEqual({ type: 'set-loop-a' });
      expect(
        resolveVideoShortcutAction(createKeyEvent({ key: ']', code: 'Backslash' }), noLoop)
      ).toEqual({ type: 'set-loop-b' });
      expect(
        resolveVideoShortcutAction(createKeyEvent({ key: '」', code: 'Backslash' }), noLoop)
      ).toEqual({ type: 'set-loop-b' });

      expect(
        resolveVideoShortcutAction(createKeyEvent({ key: '\\', code: 'IntlYen' }), noLoop)
      ).toBeNull();
      expect(
        resolveVideoShortcutAction(createKeyEvent({ key: '\\', code: 'IntlYen' }), withLoop)
      ).toEqual({ type: 'clear-loop' });
      expect(
        resolveVideoShortcutAction(createKeyEvent({ key: '￥', code: 'IntlYen' }), withLoop)
      ).toEqual({ type: 'clear-loop' });
    });

    it('Ctrl / Meta / Alt 併用時は null を返す', () => {
      const opts = createOptions({ isSeekSliderFocused: true, hasLoopPoints: true });
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'ArrowLeft', code: 'ArrowLeft', altKey: true }),
          opts
        )
      ).toBeNull();
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: 'ArrowRight', code: 'ArrowRight', ctrlKey: true }),
          opts
        )
      ).toBeNull();
      expect(
        resolveVideoShortcutAction(
          createKeyEvent({ key: '.', code: 'Period', metaKey: true }),
          opts
        )
      ).toBeNull();
    });
  });

  describe('computeNextSeekTime', () => {
    it('0〜duration の範囲にクランプして次時刻を返す', () => {
      expect(computeNextSeekTime(5, 1, 30)).toBe(6);
      expect(computeNextSeekTime(0.5, -1, 30)).toBe(0);
      expect(computeNextSeekTime(29.5, 2, 30)).toBe(30);
      expect(computeNextSeekTime(10, 1, 0)).toBe(0);
      expect(computeNextSeekTime(Number.NaN, 1, 30)).toBe(1);
      expect(computeNextSeekTime(10, 1, Number.NaN)).toBe(0);
    });
  });
});
