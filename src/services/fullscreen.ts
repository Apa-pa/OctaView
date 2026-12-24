// ブラウザのフルスクリーンAPIラッパー（iOS Safari 等非対応端末への配慮含む）

interface WebkitDocument extends Document {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface WebkitHTMLElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

/**
 * フルスクリーン API が利用可能か判定する
 */
export function isFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as WebkitDocument;
  const root = document.documentElement as WebkitHTMLElement;
  return Boolean(
    doc.fullscreenEnabled ||
      doc.webkitFullscreenEnabled ||
      typeof root.requestFullscreen === 'function' ||
      typeof root.webkitRequestFullscreen === 'function'
  );
}

/**
 * 現在フルスクリーン表示中か取得する
 */
export function getIsFullscreen(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as WebkitDocument;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
}

/**
 * ドキュメント全体のフルスクリーン表示を切り替える
 */
export async function toggleDocumentFullscreen(): Promise<{
  ok: boolean;
  isFullscreen: boolean;
  unsupported?: boolean;
}> {
  if (!isFullscreenSupported()) {
    return { ok: false, isFullscreen: false, unsupported: true };
  }

  const doc = document as WebkitDocument;
  const root = document.documentElement as WebkitHTMLElement;

  try {
    if (getIsFullscreen()) {
      if (typeof doc.exitFullscreen === 'function') {
        await doc.exitFullscreen();
      } else if (typeof doc.webkitExitFullscreen === 'function') {
        await doc.webkitExitFullscreen();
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
    return { ok: false, isFullscreen: getIsFullscreen() };
  }
}
