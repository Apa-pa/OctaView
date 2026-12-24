import {
  AlertTriangle,
  Camera,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  StepBack,
  StepForward,
  Volume2,
  VolumeX
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { saveCapturedFrameBlob } from '../services/filePicker';
import { getMediaUrl } from '../services/mediaRegistry';
import {
  clampNumber,
  computeVisibleMediaCropRect,
  toCssTransform
} from '../shared/transform';
import type { MediaItem, PaneState } from '../shared/types';

interface VideoStageProps {
  pane: PaneState;
  isActive: boolean;
  shortcutsEnabled: boolean;
  onTogglePlay: () => void;
  onPause: () => void;
  onToggleMute: () => void;
  onChangeVolume: (volume: number) => void;
  onPrev: () => void;
  onNext: () => void;
  onEndedItem: () => void;
  onNotify: (text: string, kind?: 'info' | 'success' | 'error') => void;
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

/**
 * 動画窓（MP4 / MOV / M4V / WebM）の再生ステージ
 * - 個別アイテムごとのズーム＆パン適用
 * - 複数動画のリストループ再生、シーク、ミュート・音量・再生速度同期
 * - コマ送り、および表示範囲の元解像度PNG保存（モバイル共有シート／ダウンロード対応）
 */
export function VideoStage({
  pane,
  isActive,
  shortcutsEnabled,
  onTogglePlay,
  onPause,
  onToggleMute,
  onChangeVolume,
  onPrev,
  onNext,
  onEndedItem,
  onNotify
}: VideoStageProps) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const frameDurationRef = useRef<number>(DEFAULT_FRAME_DURATION_SEC);
  const flashTimerRef = useRef<number | null>(null);
  const currentItem: MediaItem | undefined = pane.items[pane.currentIndex];
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [errorItemId, setErrorItemId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isCapturing, setIsCapturing] = useState(false);
  const [showCaptureFlash, setShowCaptureFlash] = useState(false);

  // 動画アイテム切り替え時にエラー・読み込み状態とフレーム間隔推定をリセット
  useEffect(() => {
    setErrorItemId(null);
    setIsLoading(true);
    setCurrentTime(0);
    setDuration(0);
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

      const nextTime = clampNumber(
        video.currentTime + direction * frameDurationRef.current,
        0,
        duration
      );
      video.currentTime = nextTime;
      setCurrentTime(nextTime);
    },
    [currentItem, duration, onPause, pane.isPlaying]
  );

  /**
   * 現在の表示範囲（ズーム・パン適用済み・余白除外）を元動画解像度のPNGで保存する
   */
  const captureFrame = useCallback(async () => {
    if (isCapturing || !currentItem) return;

    const video = videoRef.current;
    const layer = layerRef.current;
    if (
      !video ||
      !layer ||
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      video.videoWidth <= 0 ||
      video.videoHeight <= 0
    ) {
      onNotify('動画フレームがまだ読み込まれていません。', 'error');
      return;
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
      onNotify('表示領域内に映像が収まっていないため保存できませんでした。', 'error');
      return;
    }

    setIsCapturing(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = crop.width;
      canvas.height = crop.height;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        onNotify('静止画の生成コンテキストを作成できませんでした。', 'error');
        return;
      }

      // 元動画の1:1ピクセルを切り出すため補間は無効化する
      ctx.imageSmoothingEnabled = false;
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

      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((result) => resolve(result), 'image/png');
      });

      if (!blob) {
        onNotify('PNG画像のエンコードに失敗しました。', 'error');
        return;
      }

      const res = await saveCapturedFrameBlob(
        blob,
        currentItem.fileName,
        video.currentTime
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

      onNotify(
        res.method === 'share'
          ? `静止画を共有しました: ${res.fileName} (${crop.width}×${crop.height})`
          : `静止画を保存しました: ${res.fileName} (${crop.width}×${crop.height})`,
        'success'
      );
    } catch (error) {
      onNotify(
        error instanceof Error ? error.message : '静止画の保存に失敗しました。',
        'error'
      );
    } finally {
      setIsCapturing(false);
    }
  }, [currentItem, isCapturing, onNotify]);

  // アクティブ動画窓のみショートカット（, / . でコマ送り、S でPNG保存）を受け付ける
  useEffect(() => {
    if (!isActive || !shortcutsEnabled || !currentItem || errorItemId === currentItem.id) {
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === ',') {
        e.preventDefault();
        stepFrame(-1);
        return;
      }

      if (e.key === '.') {
        e.preventDefault();
        stepFrame(1);
        return;
      }

      if (e.key.toLowerCase() === 's') {
        e.preventDefault();
        void captureFrame();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [captureFrame, currentItem, errorItemId, isActive, shortcutsEnabled, stepFrame]);

  if (!currentItem) {
    return null;
  }

  const videoUrl = getMediaUrl(currentItem.mediaKey);
  const isMissing = !videoUrl;
  const isError = errorItemId === currentItem.id || isMissing;
  const cssTransform = toCssTransform(currentItem.transform);

  const handleEnded = () => {
    const video = videoRef.current;
    if (pane.items.length === 1) {
      if (pane.loopList && video) {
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
          <video
            ref={videoRef}
            key={currentItem.id}
            src={videoUrl}
            className="media-element"
            playsInline
            preload="auto"
            muted={pane.muted}
            onLoadStart={() => setIsLoading(true)}
            onWaiting={() => setIsLoading(true)}
            onLoadedData={() => setIsLoading(false)}
            onCanPlay={() => setIsLoading(false)}
            onPlaying={() => setIsLoading(false)}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              setDuration(Number.isFinite(v.duration) ? v.duration : 0);
              v.muted = pane.muted;
              v.volume = pane.volume;
              v.playbackRate = pane.playbackRate;
              if (pane.isPlaying) {
                void v.play().catch(() => {});
              }
            }}
            onTimeUpdate={(e) => {
              setCurrentTime(e.currentTarget.currentTime);
            }}
            onEnded={handleEnded}
            onError={() => {
              setIsLoading(false);
              setErrorItemId(currentItem.id);
            }}
            style={cssTransform !== 'none' ? { transform: cssTransform } : undefined}
          />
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
        <input
          type="range"
          min={0}
          max={duration > 0 ? duration : 0}
          step={0.01}
          value={Math.min(currentTime, duration || 0)}
          disabled={duration <= 0}
          onChange={handleSeek}
          className="seek-slider"
          aria-label="再生位置シークバー"
        />

        <div className="pane-footer-row">
          <div className="pane-footer-left">
            {pane.items.length > 1 && (
              <button type="button" className="btn-icon" title="前の動画" onClick={onPrev}>
                <ChevronLeft size={15} />
              </button>
            )}
            <button
              type="button"
              className="btn-icon"
              title="1フレーム戻る (,)"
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
              title="1フレーム進む (.)"
              disabled={isError || duration <= 0}
              onClick={() => stepFrame(1)}
            >
              <StepForward size={14} />
            </button>
            {pane.items.length > 1 && (
              <button type="button" className="btn-icon" title="次の動画" onClick={onNext}>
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
}
