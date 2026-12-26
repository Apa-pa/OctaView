import type { MediaKind, PickedMediaFile } from '../shared/types';
import { isSupportedMediaFile, naturalCompare } from '../shared/validation';
import { createFileMediaKey } from './mediaRegistry';

const IMAGE_ACCEPT = 'image/*,.jpg,.jpeg,.png,.webp,.gif,.avif,.bmp';
const VIDEO_ACCEPT = 'video/*,.mp4,.m4v,.mov,.webm';

function toPickedMediaFiles(files: File[], kind: MediaKind): PickedMediaFile[] {
  const filtered = files.filter((file) =>
    isSupportedMediaFile(file.name, file.type, kind)
  );
  filtered.sort((a, b) => naturalCompare(a.name, b.name));

  return filtered.map((file) => ({
    mediaKey: createFileMediaKey(file),
    fileName: file.name,
    mimeType: file.type || '',
    fileSize: file.size,
    file
  }));
}

// 未完了のまま新しい選択ダイアログが開かれた場合に古い <input> を片付ける
let activeInputCleanup: (() => void) | null = null;

/**
 * 一時的な <input type="file"> を開いてファイルを取得する
 * iOS の写真ライブラリで大きい動画の変換に時間がかかっても取りこぼさないよう、
 * 時間ベースの打ち切りは行わず change / cancel イベントで完了させる
 */
function openFileInput(options: {
  accept?: string;
  multiple?: boolean;
  directory?: boolean;
}): Promise<File[]> {
  if (activeInputCleanup) {
    activeInputCleanup();
  }

  return new Promise<File[]>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    input.style.top = '-9999px';
    input.style.opacity = '0';

    if (options.accept) {
      input.accept = options.accept;
    }
    if (options.multiple) {
      input.multiple = true;
    }
    if (options.directory) {
      input.setAttribute('webkitdirectory', '');
      input.setAttribute('directory', '');
    }

    let settled = false;

    const finish = (files: File[]) => {
      if (settled) return;
      settled = true;
      if (activeInputCleanup === cancelActive) {
        activeInputCleanup = null;
      }
      input.removeEventListener('change', handleChange);
      input.removeEventListener('cancel', handleCancel);
      if (input.parentNode) {
        input.parentNode.removeChild(input);
      }
      resolve(files);
    };

    const cancelActive = () => finish([]);
    activeInputCleanup = cancelActive;

    const handleChange = () => {
      finish(Array.from(input.files ?? []));
    };

    const handleCancel = () => {
      finish([]);
    };

    input.addEventListener('change', handleChange);
    input.addEventListener('cancel', handleCancel);

    document.body.appendChild(input);
    input.click();
  });
}

/**
 * 端末の写真アプリ／ファイルアプリから画像または動画を複数選択する
 */
export async function pickMediaFiles(kind: MediaKind): Promise<PickedMediaFile[]> {
  const files = await openFileInput({
    accept: kind === 'video' ? VIDEO_ACCEPT : IMAGE_ACCEPT,
    multiple: true
  });
  return toPickedMediaFiles(files, kind);
}

/**
 * ワイプ用に単一の画像ファイルを選択する
 */
export async function pickSingleImageFile(): Promise<PickedMediaFile | null> {
  const files = await openFileInput({
    accept: IMAGE_ACCEPT,
    multiple: false
  });
  return toPickedMediaFiles(files, 'image')[0] ?? null;
}

/**
 * フォルダを選択し、配下の対象メディアファイルを一括取得する
 */
export async function pickMediaFolder(kind: MediaKind): Promise<PickedMediaFile[]> {
  const files = await openFileInput({
    multiple: true,
    directory: true
  });
  return toPickedMediaFiles(files, kind);
}

// webkitGetAsEntry 用の最小型定義
interface FileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
}

interface FileSystemFileEntryLike extends FileSystemEntryLike {
  file: (success: (file: File) => void, error?: (err: unknown) => void) => void;
}

interface FileSystemDirectoryReaderLike {
  readEntries: (
    success: (entries: FileSystemEntryLike[]) => void,
    error?: (err: unknown) => void
  ) => void;
}

interface FileSystemDirectoryEntryLike extends FileSystemEntryLike {
  createReader: () => FileSystemDirectoryReaderLike;
}

async function readEntryRecursively(entry: FileSystemEntryLike): Promise<File[]> {
  if (entry.isFile) {
    const fileEntry = entry as FileSystemFileEntryLike;
    return new Promise<File[]>((resolve) => {
      fileEntry.file(
        (file) => resolve([file]),
        () => resolve([])
      );
    });
  }

  if (entry.isDirectory) {
    const dirEntry = entry as FileSystemDirectoryEntryLike;
    const reader = dirEntry.createReader();
    const allEntries: FileSystemEntryLike[] = [];

    const readBatch = (): Promise<FileSystemEntryLike[]> =>
      new Promise((resolve) => {
        reader.readEntries(
          (batch) => resolve(batch),
          () => resolve([])
        );
      });

    while (true) {
      const batch = await readBatch();
      if (batch.length === 0) break;
      allEntries.push(...batch);
    }

    const nested = await Promise.all(allEntries.map((child) => readEntryRecursively(child)));
    return nested.flat();
  }

  return [];
}

/**
 * ドラッグ&ドロップされたファイル／フォルダから対象メディアを抽出する
 */
export async function extractDroppedFiles(
  dataTransfer: DataTransfer,
  kind: MediaKind
): Promise<PickedMediaFile[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const entryGetters: FileSystemEntryLike[] = [];
  for (const item of items) {
    const withEntry = item as DataTransferItem & {
      webkitGetAsEntry?: () => FileSystemEntryLike | null;
    };
    if (typeof withEntry.webkitGetAsEntry === 'function') {
      const entry = withEntry.webkitGetAsEntry();
      if (entry) {
        entryGetters.push(entry);
      }
    }
  }

  if (entryGetters.length > 0) {
    const collected = await Promise.all(entryGetters.map((entry) => readEntryRecursively(entry)));
    return toPickedMediaFiles(collected.flat(), kind);
  }

  return toPickedMediaFiles(Array.from(dataTransfer.files ?? []), kind);
}

/**
 * 動画フレーム静止画の保存用ファイル名を生成する
 */
export function buildFrameFileName(sourceFileName: string, currentTimeSec: number): string {
  const dotIdx = sourceFileName.lastIndexOf('.');
  const rawBase = dotIdx > 0 ? sourceFileName.slice(0, dotIdx) : sourceFileName;
  const safeBase = rawBase.replace(/[\\/:*?"<>|]/g, '_') || 'video';

  const safeSec = Number.isFinite(currentTimeSec) && currentTimeSec >= 0 ? currentTimeSec : 0;
  const totalCs = Math.floor(safeSec * 100);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const secs = totalSec % 60;
  const mins = Math.floor(totalSec / 60);

  const stamp = `${String(mins).padStart(2, '0')}m${String(secs).padStart(2, '0')}s${String(cs).padStart(2, '0')}`;
  return `${safeBase}_frame_${stamp}.png`;
}

function isTouchDevice(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  if (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches
  ) {
    return true;
  }
  return typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
}

/**
 * キャプチャした静止画PNGを保存する
 * タッチ端末で Web Share API（ファイル共有）に対応している場合は共有シートを優先する
 */
export async function saveCapturedFrameBlob(
  blob: Blob,
  sourceFileName: string,
  currentTimeSec: number
): Promise<{
  ok: boolean;
  fileName: string;
  method: 'share' | 'download';
  canceled?: boolean;
  error?: string;
}> {
  const fileName = buildFrameFileName(sourceFileName, currentTimeSec);

  if (
    isTouchDevice() &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  ) {
    try {
      const pngFile = new File([blob], fileName, { type: 'image/png' });
      if (navigator.canShare({ files: [pngFile] })) {
        await navigator.share({
          files: [pngFile],
          title: fileName
        });
        return { ok: true, fileName, method: 'share' };
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return { ok: false, fileName, method: 'share', canceled: true };
      }
      // 共有に失敗した場合はダウンロード保存へフォールバック
    }
  }

  try {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    // 高解像度PNGやモバイル環境でも保存完了前に失効しないよう長めに保持する
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    return { ok: true, fileName, method: 'download' };
  } catch (error) {
    return {
      ok: false,
      fileName,
      method: 'download',
      error: error instanceof Error ? error.message : '画像の保存に失敗しました。'
    };
  }
}

/**
 * オブジェクトを JSON ファイルとしてダウンロードさせる
 */
export function downloadJsonFile(fileName: string, data: unknown): void {
  const safeName = fileName.replace(/[\\/:*?"<>|]/g, '_') || 'octaview-preset';
  const finalName = safeName.toLowerCase().endsWith('.json') ? safeName : `${safeName}.json`;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = finalName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * JSON ファイルを選択してテキスト内容を読み込む
 */
export async function pickJsonFileText(): Promise<string | null> {
  const files = await openFileInput({
    accept: '.json,application/json',
    multiple: false
  });
  if (files.length === 0) return null;
  return files[0].text();
}
