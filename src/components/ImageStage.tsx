import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Lock,
  Pause,
  Play,
  Unlock
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { getMediaUrl } from '../services/mediaRegistry';
import {
  isQuarterTurnRotation,
  toCssPanScaleTransform,
  toCssRotationTransform
} from '../shared/transform';
import type { MediaItem, MediaRotation, PaneState } from '../shared/types';

interface ImageStageProps {
  pane: PaneState;
  adjustLock: boolean;
  lastInteractionTick: number;
  stageWidth: number;
  stageHeight: number;
  onToggleAdjustLock: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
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

/**
 * 画像窓の再生ステージ
 * - ダブルバッファ2層による即時/フェード切り替え（ズーム・位置を保持）
 * - 次画像の裏プリロード
 * - 単発タイマー＋CSSアニメーションによる再レンダリングレスなループ再生
 */
export function ImageStage({
  pane,
  adjustLock,
  lastInteractionTick,
  stageWidth,
  stageHeight,
  onToggleAdjustLock,
  onTogglePlay,
  onPrev,
  onNext
}: ImageStageProps) {
  const currentItem: MediaItem | undefined = pane.items[pane.currentIndex];
  const [displayedItem, setDisplayedItem] = useState<MediaItem | undefined>(currentItem);
  const [prevItem, setPrevItem] = useState<MediaItem | null>(null);
  const [isFadingIn, setIsFadingIn] = useState(true);
  const [activeLoaded, setActiveLoaded] = useState(true);
  const [errorItemId, setErrorItemId] = useState<string | null>(null);

  const activeImgRef = useRef<HTMLImageElement | null>(null);
  const onNextRef = useRef(onNext);
  onNextRef.current = onNext;

  // 表示アイテム切り替えをレンダー中に同期反映し、1フレームのチラつきを防ぐ
  if (currentItem?.id !== displayedItem?.id) {
    if (pane.transition === 'fade' && displayedItem && currentItem) {
      const latestPrev =
        pane.items.find((item) => item.id === displayedItem.id) ?? displayedItem;
      setPrevItem(latestPrev);
      setDisplayedItem(currentItem);
      setIsFadingIn(false);
      setActiveLoaded(false);
    } else {
      setPrevItem(null);
      setDisplayedItem(currentItem);
      setIsFadingIn(true);
      setActiveLoaded(true);
    }
    setErrorItemId(null);
  } else if (currentItem && displayedItem && currentItem !== displayedItem) {
    // 同じ画像に対してズーム・パンが調整された場合も最新の transform を保持する
    setDisplayedItem(currentItem);
  }

  // フェード途中で演出モードが「即時」に変更された場合は旧レイヤーを即座に片付ける
  useEffect(() => {
    if (pane.transition !== 'fade' && prevItem) {
      setPrevItem(null);
      setIsFadingIn(true);
      setActiveLoaded(true);
    }
  }, [pane.transition, prevItem]);

  // キャッシュ済み画像などで onLoad が同期的に完了していた場合のフォールバック
  useEffect(() => {
    if (
      !activeLoaded &&
      activeImgRef.current?.complete &&
      activeImgRef.current.naturalWidth > 0
    ) {
      setActiveLoaded(true);
    }
  }, [activeLoaded, currentItem?.id]);

  // フェードモード時：初期 opacity: 0 を描画した次フレームでフェード開始し、完了後に旧レイヤーを解放
  useEffect(() => {
    if (pane.transition !== 'fade' || !prevItem || !activeLoaded) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setIsFadingIn(true);
      });
    });
    const cleanupTimer = window.setTimeout(() => {
      setPrevItem(null);
    }, pane.fadeDurationMs + 60);

    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      window.clearTimeout(cleanupTimer);
    };
  }, [pane.transition, pane.fadeDurationMs, prevItem, activeLoaded]);

  // 次の画像をバックグラウンドでプリロード
  useEffect(() => {
    if (pane.items.length <= 1) return;
    const nextIndex = (pane.currentIndex + 1) % pane.items.length;
    const nextItem = pane.items[nextIndex];
    if (!nextItem) return;
    const nextUrl = getMediaUrl(nextItem.mediaKey);
    if (!nextUrl) return;
    const img = new Image();
    img.src = nextUrl;
  }, [pane.items, pane.currentIndex]);

  // 自動ループ再生タイマー（単発setTimeoutで再生中のReact再レンダリングを防止）
  const shouldTick = pane.isPlaying && !adjustLock && pane.items.length > 1;
  useEffect(() => {
    if (!shouldTick || !currentItem) return;
    const intervalMs = Math.max(500, pane.intervalSec * 1000);
    const timer = window.setTimeout(() => {
      onNextRef.current();
    }, intervalMs);

    return () => window.clearTimeout(timer);
  }, [shouldTick, pane.intervalSec, currentItem?.id, lastInteractionTick]);

  if (!currentItem) {
    return null;
  }

  const activeUrl = getMediaUrl(currentItem.mediaKey);
  const isMissing = !activeUrl;
  const isError = errorItemId === currentItem.id || isMissing;
  const activePanScaleCss = toCssPanScaleTransform(currentItem.transform);
  const activeImgStyle = buildRotatedMediaElementStyle(
    currentItem.transform.rotation,
    stageWidth,
    stageHeight
  );
  const resolvedPrevItem = prevItem
    ? (pane.items.find((item) => item.id === prevItem.id) ?? prevItem)
    : null;
  const prevUrl = resolvedPrevItem ? getMediaUrl(resolvedPrevItem.mediaKey) : null;
  const isFading =
    pane.transition === 'fade' && Boolean(resolvedPrevItem) && Boolean(prevUrl);

  const activeLayerStyle: React.CSSProperties = isFading
    ? {
        zIndex: 2,
        opacity: isFadingIn ? 1 : 0,
        transition: `opacity ${pane.fadeDurationMs}ms ease`
      }
    : { zIndex: 2 };

  const prevPanScaleCss = resolvedPrevItem
    ? toCssPanScaleTransform(resolvedPrevItem.transform)
    : 'none';
  const prevImgStyle = resolvedPrevItem
    ? buildRotatedMediaElementStyle(
        resolvedPrevItem.transform.rotation,
        stageWidth,
        stageHeight
      )
    : undefined;
  const timerCycleKey = `${currentItem.id}-${lastInteractionTick}-${pane.intervalSec}-${
    shouldTick ? 'run' : 'stop'
  }`;

  return (
    <>
      {adjustLock && (
        <div className="adjust-lock-badge">位置・ズーム調整ロック中（切替停止）</div>
      )}

      {/* 旧画像レイヤー（フェードアウト側の背景として保持） */}
      {resolvedPrevItem && prevUrl && (
        <div
          className="media-layer"
          style={{
            zIndex: 1,
            opacity: isFadingIn ? 0 : 1,
            transition: `opacity ${pane.fadeDurationMs}ms ease`
          }}
        >
          <div
            className="media-transform-layer"
            style={prevPanScaleCss !== 'none' ? { transform: prevPanScaleCss } : undefined}
          >
            <img
              key={resolvedPrevItem.id}
              src={prevUrl}
              alt={resolvedPrevItem.fileName}
              className="media-element"
              draggable={false}
              style={prevImgStyle}
            />
          </div>
        </div>
      )}

      {/* 現在の画像レイヤー */}
      <div className="media-layer" style={activeLayerStyle}>
        {isError ? (
          <div className="empty-state">
            <div className="empty-state-icon">
              <AlertTriangle size={22} color="#fbbf24" />
            </div>
            <div className="empty-state-title">
              {isMissing
                ? 'この画像データはこの端末に保存されていません'
                : '画像を読み込めませんでした'}
            </div>
            <div className="empty-state-desc" style={{ wordBreak: 'break-all' }}>
              {isMissing
                ? `「${currentItem.fileName}」を再度選択して追加してください。`
                : currentItem.fileName}
            </div>
          </div>
        ) : (
          <div
            className="media-transform-layer"
            style={activePanScaleCss !== 'none' ? { transform: activePanScaleCss } : undefined}
          >
            <img
              ref={activeImgRef}
              key={currentItem.id}
              src={activeUrl}
              alt={currentItem.fileName}
              className="media-element"
              draggable={false}
              onLoad={() => setActiveLoaded(true)}
              onError={() => {
                setActiveLoaded(true);
                setErrorItemId(currentItem.id);
              }}
              style={activeImgStyle}
            />
          </div>
        )}
      </div>

      {/* 下部操作バー（マウスホバーまたはタップで表示） */}
      <div
        className="pane-footer"
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        {pane.items.length > 1 && (
          <div className="progress-track" title={`切替間隔: ${pane.intervalSec}秒`}>
            <div
              key={timerCycleKey}
              className="progress-fill"
              style={
                shouldTick
                  ? {
                      animation: `slide-progress-bar ${Math.max(0.5, pane.intervalSec)}s linear forwards`,
                      animationPlayState: 'running'
                    }
                  : {
                      transform: 'scaleX(0)'
                    }
              }
            />
          </div>
        )}

        <div className="pane-footer-row">
          <div className="pane-footer-left">
            <button
              type="button"
              className="btn-icon"
              title="前の画像"
              disabled={pane.items.length <= 1}
              onClick={onPrev}
            >
              <ChevronLeft size={15} />
            </button>
            <button
              type="button"
              className="btn-icon"
              title={pane.isPlaying ? 'スライドショー一時停止' : 'スライドショー再生'}
              disabled={pane.items.length <= 1}
              onClick={onTogglePlay}
            >
              {pane.isPlaying ? <Pause size={14} /> : <Play size={14} />}
            </button>
            <button
              type="button"
              className="btn-icon"
              title="次の画像"
              disabled={pane.items.length <= 1}
              onClick={onNext}
            >
              <ChevronRight size={15} />
            </button>

            <span className="media-counter">
              {pane.currentIndex + 1} / {pane.items.length}
            </span>
            <span className="media-filename" title={currentItem.fileName}>
              {currentItem.fileName}
            </span>
          </div>

          <div className="pane-footer-right">
            <span className="media-counter stage-optional-meta">
              {pane.intervalSec}秒 / {pane.transition === 'fade' ? 'フェード' : '即時'}
            </span>
            <button
              type="button"
              className={`btn-icon ${adjustLock ? 'active' : ''}`}
              title="調整ロック（ONにすると自動切替を一時停止し位置・ズームを落ち着いて調整できます）"
              onClick={onToggleAdjustLock}
            >
              {adjustLock ? <Lock size={14} /> : <Unlock size={14} />}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
