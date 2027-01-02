import {
  AlertTriangle,
  Camera,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Repeat,
  StepBack,
  StepForward,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react';
import { buildFrameFileName, saveCapturedFrameBlob } from '../services/filePicker';
import { getMediaUrl } from '../services/mediaRegistry';
import {
  clampNumber,
  computeVisibleMediaCropRect,
  isQuarterTurnRotation,
  normalizeRotation,
  toCssPanScaleTransform,
  toCssRotationTransform
} from '../shared/transform';
import type { MediaItem, MediaRotation, PaneState, VideoLoopRange } from '../shared/types';
import {
  resolveActiveLoopBounds,
  setLoopPointA,
  setLoopPointB
} from '../shared/videoLoop';
import {
  computeNextSeekTime,
  isEditableKeyboardTarget,
  resolveVideoShortcutAction
} from '../shared/videoShortcuts';

interface VideoStageProps {
  pane: PaneState;
  isActive: boolean;
  shortcutsEnabled: boolean;
  stageWidth: number;
  stageHeight: number;
  onTogglePlay: () => void;
  onPause: () => void;
  onToggleMute: () => void;
  onChangeVolume: (volume: number) => void;
  onPrev: () => void;
  onNext: () => void;
  onEndedItem: () => void;
  onUpdateItemLoopRange: (itemId: string, loopRange: VideoLoopRange | undefined) => void;
  onNotify: (text: string, kind?: 'info' | 'success' | 'error') => void;
}

/**
 * 回転角度に応じて要素の向きとサイズ（90°/270°時は幅・高さを入替）を組み立てる
 */
function buildRotatedMediaElementStyle(
  rotation: MediaRotation | undefined,
  stageWidth: number,
  stageHeight: number
): React.CSSProperties | undefined {
  const rotationCss = toCssRotationTransform({ scale: 1, panX: 0, panY: 0, rotation });
  if (rotationCss === 'none') {
    return undefined;
  }
  if (isQuarterTurnRotation(rotation) && stageWidth > 0 && stageHeight > 0) {
    return {
      width: `${stageHeight}px`,
      height: `${stageWidth}px`,
      maxWidth: 'none',
      maxHeight: 'none',
      flexShrink: 0,
      transform: rotationCss
    };
  }
  return { transform: rotationCss };
}

/** requestVideoFrameCallback 用の最小型定義 */
interface VideoFrameMetadataLike {
  mediaTime: number;
  presentedFrames: number;
}

/** フレーム間隔推定時の標準フレームレート候補 */
const STANDARD_FPS_CANDIDATES = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60] as const;

/** デフォルトの1フレーム時間（30fps相当） */
const DEFAULT_FRAME_DURATION_SEC = 1 / 30;

function formatSeconds(sec: number, showCentiseconds = false): string {
  if (!Number.isFinite(sec) || sec < 0) {
    return showCentiseconds ? '0:00.00' : '0:00';
  }
  const totalMs = Math.floor(sec * 1000);
  const totalSec = Math.floor(totalMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const base = `${mins}:${secs.toString().padStart(2, '0')}`;
  if (!showCentiseconds) return base;
  const cs = Math.floor((totalMs % 1000) / 10);
  return `${base}.${cs.toString().padStart(2, '0')}`;
}

/**
 * 収集したフレーム間隔サンプルの中央値から1フレーム秒数を推定し、標準FPSへスナップする
 */
function estimateFrameDurationFromSamples(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  if (!Number.isFinite(median) || median <= 0) {
    return DEFAULT_FRAME_DURATION_SEC;
  }

  const estimatedFps = 1 / median;
  for (const candidate of STANDARD_FPS_CANDIDATES) {
    if (Math.abs(estimatedFps - candidate) / candidate <= 0.03) {
      return 1 / candidate;
    }
  }
  return median;
}

export interface VideoStageHandle {
  /** 現在表示中の動画フレーム（ズーム・パン適用済み・余白除外）をPNG Blobとして切り出す */
  captureFrameBlob: () => Promise<{
    ok: boolean;
    blob?: Blob;
    sourceFileName?: string;
    fileName?: string;
    currentTimeSec?: number;
    width?: number;
    height?: number;
    error?: string;
  }>;
}

/**
 * 動画窓（MP4 / MOV / M4V / WebM）の再生ステージ
 * - 個別アイテムごとのズーム＆パン適用
 * - 複数動画のリストループ再生、シーク、ミュート・音量・再生速度同期
 * - コマ送り、および表示範囲の元解像度PNG保存（モバイル共有シート／ダウンロード対応）
 */
export const VideoStage = forwardRef<VideoStageHandle, VideoStageProps>(function VideoStage(
  {
    pane,
    isActive,
    shortcutsEnabled,
    stageWidth,
    stageHeight,
    onTogglePlay,
    onPause,
    onToggleMute,
    onChangeVolume,
    onPrev,
    onNext,
    onEndedItem,
    onUpdateItemLoopRange,
    onNotify
  },
  ref
) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const seekSliderRef = useRef<HTMLInputElement | null>(null);
  const volumeSliderRef = useRef<HTMLInputElement | null>(null);
  const pendingSeekTargetRef = useRef<number | null>(null);
  const frameDurationRef = useRef<number>(DEFAULT_FRAME_DURATION_SEC);
  const flashTimerRef = useRef<number | null>(null);
  const currentItem: MediaItem | undefined = pane.items[pane.currentIndex];
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [errorItemId, setErrorItemId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isCapturing, setIsCapturing] = useState(false);
  const [showCaptureFlash, setShowCaptureFlash] = useState(false);

  // 有効な A-B ループ区間を解決
  const activeLoopBounds = useMemo(
    () => resolveActiveLoopBounds(currentItem?.loopRange, duration),
    [currentItem?.loopRange, duration]
  );

  const hasLoopPoints = Boolean(
    currentItem?.loopRange &&
      (currentItem.loopRange.startSec !== null || currentItem.loopRange.endSec !== null)
  );

  const handleSetPointA = useCallback(() => {
    const video = videoRef.current;
    if (!currentItem || !video || duration <= 0) return;
    const nextRange = setLoopPointA(currentItem.loopRange, video.currentTime);
    onUpdateItemLoopRange(currentItem.id, nextRange);
    onNotify(
      nextRange.enabled && nextRange.endSec !== null
        ? `A-Bループを更新: ${formatSeconds(nextRange.startSec ?? 0, true)} 〜 ${formatSeconds(nextRange.endSec, true)}`
        : `A点を設定しました: ${formatSeconds(nextRange.startSec ?? 0, true)}`,
      'info'
    );
  }, [currentItem, duration, onNotify, onUpdateItemLoopRange]);

  const handleSetPointB = useCallback(() => {
    const video = videoRef.current;
    if (!currentItem || !video || duration <= 0) return;
    const result = setLoopPointB(currentItem.loopRange, video.currentTime);
    if (!result.ok) {
      onNotify(result.reason, 'error');
      return;
    }
    const nextRange = result.range;
    onUpdateItemLoopRange(currentItem.id, nextRange);

    const start = nextRange.startSec ?? 0;
    const end = nextRange.endSec ?? duration;
    if (video.currentTime >= end) {
      pendingSeekTargetRef.current = null;
      video.currentTime = start;
      setCurrentTime(start);
    }
    onNotify(
      `A-Bループを設定: ${formatSeconds(start, true)} 〜 ${formatSeconds(end, true)}`,
      'success'
    );
  }, [currentItem, duration, onNotify, onUpdateItemLoopRange]);

  const handleToggleLoopEnabled = useCallback(() => {
    if (!currentItem || !currentItem.loopRange) return;
    const nextEnabled = !currentItem.loopRange.enabled;
    onUpdateItemLoopRange(currentItem.id, {
      ...currentItem.loopRange,
      enabled: nextEnabled
    });
    onNotify(nextEnabled ? 'A-BループをONにしました。' : 'A-BループをOFFにしました。');
  }, [currentItem, onNotify, onUpdateItemLoopRange]);

  const handleClearLoop = useCallback(() => {
    if (!currentItem) return;
    onUpdateItemLoopRange(currentItem.id, undefined);
    onNotify('A-Bループを解除しました。');
  }, [currentItem, onNotify, onUpdateItemLoopRange]);

  // 再生中は requestAnimationFrame で B点到達を精度よく監視して A点へ戻す
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !currentItem || !pane.isPlaying || !activeLoopBounds) {
      return;
    }

    let rafId = 0;
    let cancelled = false;
    const { startSec, endSec } = activeLoopBounds;

    const tick = () => {
      if (cancelled) return;
      if (!video.paused && video.currentTime >= endSec) {
        pendingSeekTargetRef.current = null;
        video.currentTime = startSec;
        setCurrentTime(startSec);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [activeLoopBounds, currentItem?.id, pane.isPlaying]);

  // 動画アイテム切り替え時にエラー・読み込み状態とフレーム間隔推定をリセット
  useEffect(() => {
    setErrorItemId(null);
    setIsLoading(true);
    setCurrentTime(0);
    setDuration(0);
    pendingSeekTargetRef.current = null;
    frameDurationRef.current = DEFAULT_FRAME_DURATION_SEC;
  }, [currentItem?.id]);

  // シャッターフラッシュタイマーのクリーンアップ
  useEffect(() => {
    return () => {
      if (flashTimerRef.current) {
        window.clearTimeout(flashTimerRef.current);
      }
    };
  }, []);

  // 再生/停止、ミュート、音量、再生速度を <video> 要素へ同期
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !currentItem) return;

    video.muted = pane.muted;
    video.volume = pane.volume;
    video.playbackRate = pane.playbackRate;

    if (pane.isPlaying) {
      void video.play().catch(() => {
        // 自動再生ポリシー等で弾かれた場合はユーザー操作で再生可能
      });
    } else {
      video.pause();
    }
  }, [
    currentItem?.id,
    pane.isPlaying,
    pane.muted,
    pane.volume,
    pane.playbackRate
  ]);

  // 再生中の連続フレームから実動画のフレーム間隔（FPS）を推定する
  useEffect(() => {
    const video = videoRef.current;
    if (
      !video ||
      !currentItem ||
      !pane.isPlaying ||
      typeof video.requestVideoFrameCallback !== 'function'
    ) {
      return;
    }

    let cancelled = false;
    let handle: number | null = null;
    let prevMediaTime: number | null = null;
    let prevPresentedFrames: number | null = null;
    const samples: number[] = [];

    const onFrame = (_now: DOMHighResTimeStamp, metadata: VideoFrameMetadataLike) => {
      if (cancelled) return;

      if (
        prevMediaTime !== null &&
        prevPresentedFrames !== null &&
        metadata.presentedFrames === prevPresentedFrames + 1
      ) {
        const delta = metadata.mediaTime - prevMediaTime;
        // 10fps〜125fpsの範囲に入る有効な連続フレーム間隔のみサンプル収集
        if (delta >= 1 / 125 && delta <= 1 / 10) {
          samples.push(delta);
        }
      }

      prevMediaTime = metadata.mediaTime;
      prevPresentedFrames = metadata.presentedFrames;

      if (samples.length >= 5) {
        frameDurationRef.current = estimateFrameDurationFromSamples(samples);
        return;
      }

      if (typeof video.requestVideoFrameCallback === 'function') {
        handle = video.requestVideoFrameCallback(onFrame);
      }
    };

    handle = video.requestVideoFrameCallback(onFrame);

    return () => {
      cancelled = true;
      if (handle !== null && typeof video.cancelVideoFrameCallback === 'function') {
        video.cancelVideoFrameCallback(handle);
      }
    };
  }, [currentItem?.id, pane.isPlaying]);

  /**
   * 1フレーム単位で再生位置を前後させる（再生中の場合は一時停止する）
   */
  const stepFrame = useCallback(
    (direction: -1 | 1) => {
      const video = videoRef.current;
      if (!video || !currentItem || duration <= 0) return;

      if (!video.paused) {
        video.pause();
      }
      if (pane.isPlaying) {
        onPause();
      }

      const baseTime =
        video.seeking && pendingSeekTargetRef.current !== null
          ? pendingSeekTargetRef.current
          : video.currentTime;
      const nextTime = computeNextSeekTime(
        baseTime,
        direction * frameDurationRef.current,
        duration
      );
      pendingSeekTargetRef.current = nextTime;
      video.currentTime = nextTime;
      setCurrentTime(nextTime);
    },
    [currentItem, duration, onPause, pane.isPlaying]
  );

  /**
   * 指定秒数だけ再生位置を前後させる（再生状態は維持する）
   */
  const seekBySeconds = useCallback(
    (deltaSec: number) => {
      const video = videoRef.current;
      if (!video || !currentItem || duration <= 0) return;

      const baseTime =
        video.seeking && pendingSeekTargetRef.current !== null
          ? pendingSeekTargetRef.current
          : video.currentTime;
      const nextTime = computeNextSeekTime(baseTime, deltaSec, duration);
      pendingSeekTargetRef.current = nextTime;
      video.currentTime = nextTime;
      setCurrentTime(nextTime);
    },
    [currentItem, duration]
  );

  /**
   * 現在の表示範囲（ズーム・パン適用済み・余白除外）を元動画解像度のPNG Blobとして切り出す
   */
  const captureFrameBlob = useCallback(async () => {
    if (!currentItem) {
      return { ok: false, error: '表示中の動画がありません。' };
    }

    const video = videoRef.current;
    const layer = layerRef.current;
    if (
      !video ||
      !layer ||
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      video.videoWidth <= 0 ||
      video.videoHeight <= 0
    ) {
      return { ok: false, error: '動画フレームがまだ読み込まれていません。' };
    }

    const stageRect = layer.getBoundingClientRect();
    const crop = computeVisibleMediaCropRect(
      video.videoWidth,
      video.videoHeight,
      stageRect.width,
      stageRect.height,
      currentItem.transform
    );

    if (!crop) {
      return { ok: false, error: '表示領域内に映像が収まっていないため保存できませんでした。' };
    }

    try {
      const canvas = document.createElement('canvas');
      canvas.width = crop.width;
      canvas.height = crop.height;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return { ok: false, error: '静止画の生成コンテキストを作成できませんでした。' };
      }

      // 元動画の1:1ピクセルを切り出すため補間は無効化する
      ctx.imageSmoothingEnabled = false;
      const rotation = normalizeRotation(currentItem.transform.rotation);
      if (rotation === 0) {
        ctx.drawImage(
          video,
          crop.x,
          crop.y,
          crop.width,
          crop.height,
          0,
          0,
          crop.width,
          crop.height
        );
      } else {
        ctx.save();
        ctx.translate(-crop.x, -crop.y);
        if (rotation === 90) {
          ctx.translate(video.videoHeight, 0);
          ctx.rotate(Math.PI / 2);
        } else if (rotation === 180) {
          ctx.translate(video.videoWidth, video.videoHeight);
          ctx.rotate(Math.PI);
        } else if (rotation === 270) {
          ctx.translate(0, video.videoWidth);
          ctx.rotate(-Math.PI / 2);
        }
        ctx.drawImage(video, 0, 0, video.videoWidth, video.videoHeight);
        ctx.restore();
      }

      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((result) => resolve(result), 'image/png');
      });

      if (!blob) {
        return { ok: false, error: 'PNG画像のエンコードに失敗しました。' };
      }

      const currentTimeSec = video.currentTime;
      return {
        ok: true,
        blob,
        sourceFileName: currentItem.fileName,
        fileName: buildFrameFileName(currentItem.fileName, currentTimeSec),
        currentTimeSec,
        width: crop.width,
        height: crop.height
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : '静止画の保存に失敗しました。'
      };
    }
  }, [currentItem]);

  useImperativeHandle(
    ref,
    () => ({
      captureFrameBlob
    }),
    [captureFrameBlob]
  );

  /**
   * 現在の表示範囲（ズーム・パン適用済み・余白除外）を元動画解像度のPNGで保存する
   */
  const captureFrame = useCallback(async () => {
    if (isCapturing || !currentItem) return;

    setIsCapturing(true);
    try {
      const captured = await captureFrameBlob();
      if (!captured.ok || !captured.blob || !captured.sourceFileName) {
        onNotify(captured.error ?? '静止画の保存に失敗しました。', 'error');
        return;
      }

      const res = await saveCapturedFrameBlob(
        captured.blob,
        captured.sourceFileName,
        captured.currentTimeSec ?? 0
      );

      if (res.canceled) {
        return;
      }
      if (!res.ok) {
        onNotify(res.error ?? '静止画の保存に失敗しました。', 'error');
        return;
      }

      // 保存完了の視覚フィードバックとして短いシャッターフラッシュを再生
      setShowCaptureFlash(false);
      window.requestAnimationFrame(() => {
        setShowCaptureFlash(true);
      });
      if (flashTimerRef.current) {
        window.clearTimeout(flashTimerRef.current);
      }
      flashTimerRef.current = window.setTimeout(() => {
        setShowCaptureFlash(false);
      }, 240);

      const sizeLabel =
        captured.width && captured.height ? ` (${captured.width}×${captured.height})` : '';
      onNotify(
        res.method === 'share'
          ? `静止画を共有しました: ${res.fileName}${sizeLabel}`
          : `静止画を保存しました: ${res.fileName}${sizeLabel}`,
        'success'
      );
    } finally {
      setIsCapturing(false);
    }
  }, [captureFrameBlob, currentItem, isCapturing, onNotify]);

  // アクティブ動画窓のみショートカット（←/→ で秒シーク、, / . とシークバー選択中 ↑/↓ でコマ送り、S でPNG保存、[ / ] / \ でA-Bループ）を受け付ける
  useEffect(() => {
    if (!isActive || !shortcutsEnabled || !currentItem || errorItemId === currentItem.id) {
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isEditableKeyboardTarget(e.target)) {
        return;
      }

      const activeEl = document.activeElement;
      const isSeekSliderFocused =
        e.target === seekSliderRef.current || activeEl === seekSliderRef.current;
      const isVolumeSliderFocused =
        e.target === volumeSliderRef.current || activeEl === volumeSliderRef.current;

      const action = resolveVideoShortcutAction(e, {
        isSeekSliderFocused,
        isVolumeSliderFocused,
        hasLoopPoints
      });
      if (!action) {
        return;
      }

      e.preventDefault();
      switch (action.type) {
        case 'step-frame':
          stepFrame(action.direction);
          break;
        case 'seek-seconds':
          seekBySeconds(action.deltaSec);
          break;
        case 'capture-frame':
          void captureFrame();
          break;
        case 'set-loop-a':
          handleSetPointA();
          break;
        case 'set-loop-b':
          handleSetPointB();
          break;
        case 'clear-loop':
          handleClearLoop();
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    captureFrame,
    currentItem,
    errorItemId,
    handleClearLoop,
    handleSetPointA,
    handleSetPointB,
    hasLoopPoints,
    isActive,
    seekBySeconds,
    shortcutsEnabled,
    stepFrame
  ]);

  if (!currentItem) {
    return null;
  }

  const videoUrl = getMediaUrl(currentItem.mediaKey);
  const isMissing = !videoUrl;
  const isError = errorItemId === currentItem.id || isMissing;
  const panScaleCss = toCssPanScaleTransform(currentItem.transform);
  const videoRotationStyle = buildRotatedMediaElementStyle(
    currentItem.transform.rotation,
    stageWidth,
    stageHeight
  );

  const handleEnded = () => {
    const video = videoRef.current;
    if (activeLoopBounds && video) {
      pendingSeekTargetRef.current = null;
      video.currentTime = activeLoopBounds.startSec;
      setCurrentTime(activeLoopBounds.startSec);
      if (pane.isPlaying) {
        void video.play().catch(() => {});
      }
      return;
    }
    if (pane.items.length === 1) {
      if (pane.loopList && video) {
        pendingSeekTargetRef.current = null;
        video.currentTime = 0;
        if (pane.isPlaying) {
          void video.play().catch(() => {});
        }
      }
      return;
    }
    onEndedItem();
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextTime = Number(e.target.value);
    if (videoRef.current && Number.isFinite(nextTime)) {
      pendingSeekTargetRef.current = null;
      videoRef.current.currentTime = nextTime;
      setCurrentTime(nextTime);
    }
  };

  return (
    <>
      <div ref={layerRef} className="media-layer" style={{ zIndex: 2 }}>
        {isError ? (
          <div className="empty-state">
            <div className="empty-state-icon">
              <AlertTriangle size={22} color="#fbbf24" />
            </div>
            <div className="empty-state-title">
              {isMissing
                ? 'この動画データはこの端末に保存されていません'
                : '動画を再生できませんでした'}
            </div>
            <div className="empty-state-desc" style={{ wordBreak: 'break-all' }}>
              {isMissing
                ? `「${currentItem.fileName}」を再度選択して追加してください。`
                : `${currentItem.fileName}（ブラウザ非対応コーデックの可能性があります）`}
            </div>
          </div>
        ) : (
          <div
            className="media-transform-layer"
            style={panScaleCss !== 'none' ? { transform: panScaleCss } : undefined}
          >
            <video
              ref={videoRef}
              key={currentItem.id}
              src={videoUrl}
              className="media-element"
              playsInline
              preload="metadata"
              muted={pane.muted}
              onLoadStart={() => setIsLoading(true)}
              onWaiting={() => setIsLoading(true)}
              onLoadedData={() => setIsLoading(false)}
              onCanPlay={() => setIsLoading(false)}
              onPlaying={() => setIsLoading(false)}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                const nextDuration = Number.isFinite(v.duration) ? v.duration : 0;
                setDuration(nextDuration);
                v.muted = pane.muted;
                v.volume = pane.volume;
                v.playbackRate = pane.playbackRate;
                const initialBounds = resolveActiveLoopBounds(
                  currentItem.loopRange,
                  nextDuration
                );
                if (initialBounds && initialBounds.startSec > 0) {
                  v.currentTime = initialBounds.startSec;
                  setCurrentTime(initialBounds.startSec);
                }
                if (pane.isPlaying) {
                  void v.play().catch(() => {});
                }
              }}
              onSeeked={() => {
                pendingSeekTargetRef.current = null;
              }}
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                if (activeLoopBounds && pane.isPlaying && v.currentTime >= activeLoopBounds.endSec) {
                  pendingSeekTargetRef.current = null;
                  v.currentTime = activeLoopBounds.startSec;
                  setCurrentTime(activeLoopBounds.startSec);
                  return;
                }
                if (!v.seeking) {
                  pendingSeekTargetRef.current = null;
                }
                setCurrentTime(v.currentTime);
              }}
              onEnded={handleEnded}
              onError={() => {
                setIsLoading(false);
                setErrorItemId(currentItem.id);
              }}
              style={videoRotationStyle}
            />
          </div>
        )}

        {isLoading && !isError && (
          <div className="video-loading-overlay" aria-live="polite">
            <span className="video-loading-spinner" />
            <span>動画を読み込み中…</span>
          </div>
        )}
      </div>

      {showCaptureFlash && <div className="capture-flash" />}

      {/* 下部操作バー（マウスホバーまたはタップで表示） */}
      <div
        className="pane-footer"
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <div className="seek-bar-wrap">
          {duration > 0 && currentItem.loopRange && (
            <>
              {(() => {
                const start = clampNumber(
                  currentItem.loopRange.startSec ?? 0,
                  0,
                  duration
                );
                const end = clampNumber(
                  currentItem.loopRange.endSec ?? duration,
                  0,
                  duration
                );
                const leftPct = (start / duration) * 100;
                const widthPct = Math.max(0, ((end - start) / duration) * 100);
                return (
                  <>
                    {currentItem.loopRange.endSec !== null && (
                      <div
                        className={`ab-range-highlight ${
                          currentItem.loopRange.enabled ? 'is-enabled' : ''
                        }`}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      />
                    )}
                    {currentItem.loopRange.startSec !== null && (
                      <div
                        className="ab-marker ab-marker-a"
                        style={{ left: `${(currentItem.loopRange.startSec / duration) * 100}%` }}
                        title={`A点: ${formatSeconds(currentItem.loopRange.startSec, true)}`}
                      />
                    )}
                    {currentItem.loopRange.endSec !== null && (
                      <div
                        className="ab-marker ab-marker-b"
                        style={{ left: `${(currentItem.loopRange.endSec / duration) * 100}%` }}
                        title={`B点: ${formatSeconds(currentItem.loopRange.endSec, true)}`}
                      />
                    )}
                  </>
                );
              })()}
            </>
          )}
          <input
            ref={seekSliderRef}
            type="range"
            min={0}
            max={duration > 0 ? duration : 0}
            step={0.01}
            value={Math.min(currentTime, duration || 0)}
            disabled={duration <= 0}
            onChange={handleSeek}
            className="seek-slider"
            title="再生位置シークバー（←/→: 1秒、Shift+←/→: 2秒、選択中 ↑/↓: コマ送り）"
            aria-label="再生位置シークバー"
          />
        </div>

        <div className="pane-footer-row">
          <div className="pane-footer-left">
            {pane.items.length > 1 && (
              <button type="button" className="btn-icon" title="前の動画 (Alt+←)" onClick={onPrev}>
                <ChevronLeft size={15} />
              </button>
            )}
            <button
              type="button"
              className="btn-icon"
              title="1フレーム戻る (, / シークバー選択中 ↓)"
              disabled={isError || duration <= 0}
              onClick={() => stepFrame(-1)}
            >
              <StepBack size={14} />
            </button>
            <button
              type="button"
              className="btn-icon"
              title={pane.isPlaying ? '一時停止 (Space)' : '再生 (Space)'}
              onClick={onTogglePlay}
            >
              {pane.isPlaying ? <Pause size={14} /> : <Play size={14} />}
            </button>
            <button
              type="button"
              className="btn-icon"
              title="1フレーム進む (. / シークバー選択中 ↑)"
              disabled={isError || duration <= 0}
              onClick={() => stepFrame(1)}
            >
              <StepForward size={14} />
            </button>
            {pane.items.length > 1 && (
              <button type="button" className="btn-icon" title="次の動画 (Alt+→)" onClick={onNext}>
                <ChevronRight size={15} />
              </button>
            )}

            <span className="media-counter">
              {formatSeconds(currentTime, !pane.isPlaying)} / {formatSeconds(duration)}
            </span>
            {pane.items.length > 1 && (
              <span className="media-counter stage-optional-meta">
                ({pane.currentIndex + 1}/{pane.items.length})
              </span>
            )}
            <span className="media-filename stage-optional-meta" title={currentItem.fileName}>
              {currentItem.fileName}
            </span>
          </div>

          <div className="pane-footer-right">
            <div className="ab-control-group">
              <button
                type="button"
                className={`ab-btn ${
                  currentItem.loopRange?.startSec !== null &&
                  currentItem.loopRange?.startSec !== undefined
                    ? 'is-set'
                    : ''
                }`}
                title="現在位置をA点に設定 ([)"
                disabled={isError || duration <= 0}
                onClick={handleSetPointA}
              >
                A
              </button>
              <button
                type="button"
                className={`ab-btn ${
                  currentItem.loopRange?.endSec !== null &&
                  currentItem.loopRange?.endSec !== undefined
                    ? 'is-set'
                    : ''
                }`}
                title="現在位置をB点に設定 (])"
                disabled={isError || duration <= 0}
                onClick={handleSetPointB}
              >
                B
              </button>
              {hasLoopPoints && (
                <>
                  <button
                    type="button"
                    className={`btn-icon ab-icon-btn ${
                      currentItem.loopRange?.enabled ? 'active' : ''
                    }`}
                    title={
                      currentItem.loopRange?.enabled
                        ? 'A-BループをOFF'
                        : 'A-BループをON'
                    }
                    onClick={handleToggleLoopEnabled}
                  >
                    <Repeat size={13} />
                  </button>
                  <button
                    type="button"
                    className="btn-icon ab-icon-btn"
                    title="A-Bループを解除 (\\)"
                    onClick={handleClearLoop}
                  >
                    <X size={13} />
                  </button>
                </>
              )}
            </div>
            <button
              type="button"
              className="btn-icon btn-capture"
              title="表示範囲をPNGで保存 (S)"
              disabled={isError || duration <= 0 || isCapturing}
              onClick={() => {
                void captureFrame();
              }}
            >
              <Camera size={14} />
            </button>
            <span className="media-counter stage-optional-meta">
              {pane.playbackRate}x
            </span>
            <button
              type="button"
              className={`btn-icon ${!pane.muted ? 'active' : ''}`}
              title={pane.muted ? 'ミュート解除' : 'ミュート'}
              onClick={onToggleMute}
            >
              {pane.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
            </button>
            <input
              ref={volumeSliderRef}
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={pane.muted ? 0 : pane.volume}
              onChange={(e) => onChangeVolume(Number(e.target.value))}
              className="volume-slider"
              aria-label="音量"
            />
          </div>
        </div>
      </div>
    </>
  );
});
