// ブラウザのフルスクリーンAPIラッパー（iOS Safari / PWA 非対応端末への配慮含む）

interface WebkitDocument extends Document {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface WebkitHTMLElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

interface StandaloneNavigator extends Navigator {
  standalone?: boolean;
}

export interface ToggleFullscreenResult {
  ok: boolean;
  isFullscreen: boolean;
  unsupported?: boolean;
  failedToEnter?: boolean;
}

/**
 * PWA（ホーム画面から追加された standalone / fullscreen）として起動中か判定する
 */
export function isStandalonePwa(win?: Window): boolean {
  const targetWin = win ?? (typeof window !== 'undefined' ? window : undefined);
  if (!targetWin) return false;

  const nav = targetWin.navigator as StandaloneNavigator | undefined;
  if (nav?.standalone === true) {
    return true;
  }

  if (typeof targetWin.matchMedia === 'function') {
    return (
      targetWin.matchMedia('(display-mode: standalone)').matches ||
      targetWin.matchMedia('(display-mode: fullscreen)').matches
    );
  }

  return false;
}

/**
 * iOS / iPadOS 端末か判定する
 */
export function isIosDevice(nav?: Navigator): boolean {
  const targetNav = nav ?? (typeof navigator !== 'undefined' ? navigator : undefined);
  if (!targetNav) return false;

  const ua = targetNav.userAgent ?? '';
  if (/iPhone|iPad|iPod/i.test(ua)) {
    return true;
  }

  // iPadOS のデスクトップサイト表示モード対応
  const platform = targetNav.platform ?? '';
  const maxTouchPoints = targetNav.maxTouchPoints ?? 0;
  return platform === 'MacIntel' && maxTouchPoints > 1;
}

/**
 * ドキュメントのフルスクリーン API が利用可能か判定する
 */
export function isFullscreenSupported(doc?: Document): boolean {
  const targetDoc = (doc ?? (typeof document !== 'undefined' ? document : undefined)) as
    | WebkitDocument
    | undefined;
  if (!targetDoc) return false;

  const root = targetDoc.documentElement as WebkitHTMLElement | undefined;
  if (!root) return false;

  if (targetDoc.fullscreenEnabled === true && typeof root.requestFullscreen === 'function') {
    return true;
  }

  if (
    targetDoc.fullscreenEnabled !== false &&
    targetDoc.webkitFullscreenEnabled !== false &&
    typeof root.webkitRequestFullscreen === 'function'
  ) {
    return true;
  }

  return false;
}

/**
 * 現在フルスクリーン表示中か取得する
 */
export function getIsFullscreen(doc?: Document): boolean {
  const targetDoc = (doc ?? (typeof document !== 'undefined' ? document : undefined)) as
    | WebkitDocument
    | undefined;
  if (!targetDoc) return false;
  return Boolean(targetDoc.fullscreenElement || targetDoc.webkitFullscreenElement);
}

/**
 * ドキュメント全体のフルスクリーン表示を切り替える
 */
export async function toggleDocumentFullscreen(doc?: Document): Promise<ToggleFullscreenResult> {
  const targetDoc = (doc ?? (typeof document !== 'undefined' ? document : undefined)) as
    | WebkitDocument
    | undefined;
  if (!targetDoc || !isFullscreenSupported(targetDoc)) {
    return { ok: false, isFullscreen: false, unsupported: true };
  }

  const root = targetDoc.documentElement as WebkitHTMLElement;

  try {
    if (getIsFullscreen(targetDoc)) {
      if (typeof targetDoc.exitFullscreen === 'function') {
        await targetDoc.exitFullscreen();
      } else if (typeof targetDoc.webkitExitFullscreen === 'function') {
        await targetDoc.webkitExitFullscreen();
      }
      return { ok: true, isFullscreen: false };
    }

    if (typeof root.requestFullscreen === 'function') {
      await root.requestFullscreen();
    } else if (typeof root.webkitRequestFullscreen === 'function') {
      await root.webkitRequestFullscreen();
    }
    return { ok: true, isFullscreen: true };
  } catch {
    const currentlyFullscreen = getIsFullscreen(targetDoc);
    if (!currentlyFullscreen) {
      return { ok: false, isFullscreen: false, failedToEnter: true };
    }
    return { ok: false, isFullscreen: currentlyFullscreen };
  }
}
