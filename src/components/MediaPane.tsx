import {
  Camera,
  Columns2,
  Film,
  FolderPlus,
  Image as ImageIcon,
  ImagePlus,
  ListVideo,
  PictureInPicture2,
  Plus,
  RotateCcw,
  RotateCw,
  Rows2,
  X
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { extractDroppedFiles } from '../services/filePicker';
import { MAX_OVERLAYS } from '../shared/constants';
import type { SlideshowSettingsPatch } from '../shared/layout';
import {
  DEFAULT_TRANSFORM,
  clampTransform,
  normalizeRotation,
  panByDelta,
  resetTransformForDoubleClick,
  rotateTransform,
  zoomAtPoint
} from '../shared/transform';
import type {
  MediaKind,
  MediaRotation,
  MediaTransform,
  PaneState,
  PickedMediaFile,
  SplitDirection,
  VideoLoopRange
} from '../shared/types';
import { ImageStage } from './ImageStage';
import { PaneDrawer } from './PaneDrawer';
import { VideoStage, type VideoStageHandle } from './VideoStage';

interface MediaPaneProps {
  pane: PaneState;
  isActive: boolean;
  shortcutsEnabled: boolean;
  canSplit: boolean;
  canClose: boolean;
  canSwitchToVideo: boolean;
  canAddOverlay: boolean;
  onActivate: (paneId: string) => void;
  onSplit: (paneId: string, direction: SplitDirection) => void;
  onClose: (paneId: string) => void;
  onChangeKind: (paneId: string, kind: MediaKind) => void;
  onSelectFiles: (paneId: string, kind: MediaKind) => void;
  onSelectFolder: (paneId: string, kind: MediaKind) => void;
  onAddPickedFiles: (paneId: string, files: PickedMediaFile[]) => void;
  onUpdatePane: (paneId: string, patch: Partial<PaneState>) => void;
  onApplySlideshowToAll: (patch: SlideshowSettingsPatch) => void;
  onUpdateItemTransform: (paneId: string, itemId: string, transform: MediaTransform) => void;
  onUpdateItemLoopRange: (
    paneId: string,
    itemId: string,
    loopRange: VideoLoopRange | undefined
  ) => void;
  onStepIndex: (paneId: string, delta: -1 | 1) => void;
  onSelectIndex: (paneId: string, index: number) => void;
  onMoveItem: (paneId: string, index: number, direction: -1 | 1) => void;
  onRemoveItem: (paneId: string, itemId: string) => void;
  onClearItems: (paneId: string) => void;
  onAddOverlayFromNewImage: (anchorRect?: DOMRect) => void;
  onAddOverlayFromCurrentImage: (paneId: string, anchorRect?: DOMRect) => void;
  onAddOverlayFromVideoBlob: (blob: Blob, fileName: string, anchorRect?: DOMRect) => void;
  onNotify: (text: string, kind?: 'info' | 'success' | 'error') => void;
}

interface PointerPoint {
  x: number;
  y: number;
}

/**
 * 個別のメディア表示窓（画像/動画 共通コンテナ）
 * - マウス操作: ホイールズーム、左ドラッグ移動、ダブルクリックリセット、ホバーバー表示
 * - タッチ操作: 2本指ピンチズーム＋同時パン、1本指ドラッグ移動、ダブルタップリセット、タップでバー切替
 */
export function MediaPane({
  pane,
  isActive,
  shortcutsEnabled,
  canSplit,
  canClose,
  canSwitchToVideo,
  canAddOverlay,
  onActivate,
  onSplit,
  onClose,
  onChangeKind,
  onSelectFiles,
  onSelectFolder,
  onAddPickedFiles,
  onUpdatePane,
  onApplySlideshowToAll,
  onUpdateItemTransform,
  onUpdateItemLoopRange,
  onStepIndex,
  onSelectIndex,
  onMoveItem,
  onRemoveItem,
  onClearItems,
  onAddOverlayFromNewImage,
  onAddOverlayFromCurrentImage,
  onAddOverlayFromVideoBlob,
  onNotify
}: MediaPaneProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoStageRef = useRef<VideoStageHandle | null>(null);
  const overlayMenuRef = useRef<HTMLDivElement | null>(null);
  const activePointersRef = useRef<Map<number, PointerPoint>>(new Map());
  const gestureRef = useRef<{
    itemId: string;
    latestTransform: MediaTransform;
    startX: number;
    startY: number;
    startTime: number;
    movedDistance: number;
    wasMultiTouch: boolean;
    pointerType: string;
    prevPinchDistance: number | null;
    prevPinchMidX: number | null;
    prevPinchMidY: number | null;
  } | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const hudTimerRef = useRef<number | null>(null);
  const touchControlsTimerRef = useRef<number | null>(null);

  const [isDraggingPan, setIsDraggingPan] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [overlayMenuOpen, setOverlayMenuOpen] = useState(false);
  const [isCapturingOverlay, setIsCapturingOverlay] = useState(false);
  const [adjustLock, setAdjustLock] = useState(false);
  const [showHud, setShowHud] = useState(false);
  const [touchControlsOpen, setTouchControlsOpen] = useState(false);
  const [lastInteractionTick, setLastInteractionTick] = useState(0);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });

  const currentItem = pane.items[pane.currentIndex];
  const isEmpty = pane.items.length === 0;

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const updateSize = () => {
      setStageSize({
        width: el.clientWidth,
        height: el.clientHeight
      });
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (pane.kind !== 'image') {
      setAdjustLock(false);
    }
  }, [pane.kind]);

  useEffect(() => {
    return () => {
      if (hudTimerRef.current) {
        window.clearTimeout(hudTimerRef.current);
      }
      if (touchControlsTimerRef.current) {
        window.clearTimeout(touchControlsTimerRef.current);
      }
    };
  }, []);

  const scheduleHideTouchControls = useCallback(() => {
    if (touchControlsTimerRef.current) {
      window.clearTimeout(touchControlsTimerRef.current);
    }
    touchControlsTimerRef.current = window.setTimeout(() => {
      setTouchControlsOpen(false);
    }, 4000);
  }, []);

  const keepTouchControlsVisible = useCallback(() => {
    setTouchControlsOpen(true);
    scheduleHideTouchControls();
  }, [scheduleHideTouchControls]);

  const toggleTouchControls = useCallback(() => {
    setTouchControlsOpen((prev) => {
      const next = !prev;
      if (touchControlsTimerRef.current) {
        window.clearTimeout(touchControlsTimerRef.current);
      }
      if (next) {
        scheduleHideTouchControls();
      }
      return next;
    });
  }, [scheduleHideTouchControls]);

  const triggerHud = useCallback(() => {
    setShowHud(true);
    setLastInteractionTick((n) => n + 1);
    if (hudTimerRef.current) {
      window.clearTimeout(hudTimerRef.current);
    }
    hudTimerRef.current = window.setTimeout(() => {
      setShowHud(false);
    }, 1500);
  }, []);

  const getPinchMetrics = (): { dist: number; midX: number; midY: number } | null => {
    const pts = Array.from(activePointersRef.current.values());
    if (pts.length < 2) return null;
    const dx = pts[1].x - pts[0].x;
    const dy = pts[1].y - pts[0].y;
    return {
      dist: Math.hypot(dx, dy),
      midX: (pts[0].x + pts[1].x) / 2,
      midY: (pts[0].y + pts[1].y) / 2
    };
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!currentItem || !stageRef.current) return;
    e.preventDefault();
    e.stopPropagation();

    const rect = stageRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const cursorNormX = (e.clientX - rect.left) / rect.width;
    const cursorNormY = (e.clientY - rect.top) / rect.height;
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const nextTransform = zoomAtPoint(
      currentItem.transform,
      currentItem.transform.scale * factor,
      cursorNormX,
      cursorNormY
    );

    onUpdateItemTransform(pane.id, currentItem.id, nextTransform);
    triggerHud();
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    onActivate(pane.id);
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!currentItem) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 1) {
      gestureRef.current = {
        itemId: currentItem.id,
        latestTransform: currentItem.transform,
        startX: e.clientX,
        startY: e.clientY,
        startTime: Date.now(),
        movedDistance: 0,
        wasMultiTouch: false,
        pointerType: e.pointerType,
        prevPinchDistance: null,
        prevPinchMidX: null,
        prevPinchMidY: null
      };
      setIsDraggingPan(true);
    } else if (activePointersRef.current.size >= 2) {
      const pinch = getPinchMetrics();
      if (gestureRef.current && pinch) {
        gestureRef.current.wasMultiTouch = true;
        gestureRef.current.prevPinchDistance = pinch.dist;
        gestureRef.current.prevPinchMidX = pinch.midX;
        gestureRef.current.prevPinchMidY = pinch.midY;
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const prevPoint = activePointersRef.current.get(e.pointerId);
    const gesture = gestureRef.current;
    if (!prevPoint || !gesture || !stageRef.current) return;

    const dx = e.clientX - prevPoint.x;
    const dy = e.clientY - prevPoint.y;
    if (dx === 0 && dy === 0) return;

    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const rect = stageRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    // 2本指以上: ピンチズーム＋同時パン
    if (activePointersRef.current.size >= 2) {
      const pinch = getPinchMetrics();
      if (!pinch) return;

      if (
        gesture.prevPinchDistance !== null &&
        gesture.prevPinchDistance > 0 &&
        gesture.prevPinchMidX !== null &&
        gesture.prevPinchMidY !== null
      ) {
        let next = gesture.latestTransform;

        // 1) 中点の移動量をパンとして反映
        const midDx = pinch.midX - gesture.prevPinchMidX;
        const midDy = pinch.midY - gesture.prevPinchMidY;
        if (midDx !== 0 || midDy !== 0) {
          next = panByDelta(next, midDx, midDy, rect.width, rect.height);
        }

        // 2) 2点間距離比を中心点固定ズームとして反映
        const ratio = pinch.dist / gesture.prevPinchDistance;
        if (Number.isFinite(ratio) && ratio > 0 && Math.abs(ratio - 1) > 0.001) {
          const midNormX = (pinch.midX - rect.left) / rect.width;
          const midNormY = (pinch.midY - rect.top) / rect.height;
          next = zoomAtPoint(next, next.scale * ratio, midNormX, midNormY);
        }

        gesture.latestTransform = next;
        gesture.movedDistance += Math.hypot(midDx, midDy) + Math.abs(pinch.dist - gesture.prevPinchDistance);
        onUpdateItemTransform(pane.id, gesture.itemId, next);
        triggerHud();
      }

      gesture.prevPinchDistance = pinch.dist;
      gesture.prevPinchMidX = pinch.midX;
      gesture.prevPinchMidY = pinch.midY;
      return;
    }

    // 1本指 / マウス左ドラッグ: パン移動
    gesture.movedDistance += Math.hypot(dx, dy);
    const nextTransform = panByDelta(
      gesture.latestTransform,
      dx,
      dy,
      rect.width,
      rect.height
    );
    gesture.latestTransform = nextTransform;

    onUpdateItemTransform(pane.id, gesture.itemId, nextTransform);
    triggerHud();
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activePointersRef.current.has(e.pointerId)) return;
    activePointersRef.current.delete(e.pointerId);

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    const gesture = gestureRef.current;
    if (!gesture) return;

    // 2本指から1本指に戻ったときは、残った指の基準座標だけ更新してジャンプを防ぐ
    if (activePointersRef.current.size === 1) {
      gesture.prevPinchDistance = null;
      gesture.prevPinchMidX = null;
      gesture.prevPinchMidY = null;
      return;
    }

    // 2本指以上まだ残っている場合はピンチ基準を更新
    if (activePointersRef.current.size >= 2) {
      const pinch = getPinchMetrics();
      if (pinch) {
        gesture.prevPinchDistance = pinch.dist;
        gesture.prevPinchMidX = pinch.midX;
        gesture.prevPinchMidY = pinch.midY;
      }
      return;
    }

    // 全ての指／ボタンが離れた
    setIsDraggingPan(false);

    // タッチ時のシングルタップ / ダブルタップ判定
    const isTap =
      !gesture.wasMultiTouch &&
      gesture.movedDistance < 8 &&
      Date.now() - gesture.startTime < 350;

    if (isTap && gesture.pointerType !== 'mouse' && currentItem) {
      const now = Date.now();
      const prevTap = lastTapRef.current;
      if (
        prevTap &&
        now - prevTap.time < 300 &&
        Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) < 36
      ) {
        // ダブルタップでズーム・位置リセット（等倍中央かつ回転中なら回転もリセット）
        lastTapRef.current = null;
        onUpdateItemTransform(
          pane.id,
          currentItem.id,
          resetTransformForDoubleClick(currentItem.transform)
        );
        triggerHud();
      } else {
        // シングルタップで操作バーの表示／非表示を切替
        lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
        toggleTouchControls();
      }
    }

    gestureRef.current = null;
  };

  const handleDoubleClick = () => {
    if (!currentItem) return;
    onUpdateItemTransform(
      pane.id,
      currentItem.id,
      resetTransformForDoubleClick(currentItem.transform)
    );
    triggerHud();
  };

  const handleRotateCurrent = (deltaDeg: 90 | -90) => {
    if (!currentItem) return;
    onUpdateItemTransform(
      pane.id,
      currentItem.id,
      rotateTransform(currentItem.transform, deltaDeg)
    );
    triggerHud();
  };

  const handleSetItemRotation = (itemId: string, rotation: MediaRotation) => {
    const targetItem = pane.items.find((item) => item.id === itemId);
    if (!targetItem) return;
    onUpdateItemTransform(
      pane.id,
      itemId,
      clampTransform({
        scale: targetItem.transform.scale,
        panX: 0,
        panY: 0,
        rotation
      })
    );
    triggerHud();
  };

  const handleDragOver = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragOver) {
      setIsDragOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDragOver(false);
  };

  const handleDrop = async (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    onActivate(pane.id);

    const files = await extractDroppedFiles(e.dataTransfer, pane.kind);
    onAddPickedFiles(pane.id, files);
  };

  const currentRotation = currentItem ? normalizeRotation(currentItem.transform.rotation) : 0;
  const hasCustomTransform = Boolean(
    currentItem &&
      (currentItem.transform.scale !== 1 ||
        currentItem.transform.panX !== 0 ||
        currentItem.transform.panY !== 0 ||
        currentRotation !== 0)
  );

  const zoomPercent = currentItem ? Math.round(currentItem.transform.scale * 100) : 100;
  const panXPct = currentItem ? Math.round(currentItem.transform.panX * 100) : 0;
  const panYPct = currentItem ? Math.round(currentItem.transform.panY * 100) : 0;
  const controlsVisible =
    touchControlsOpen || adjustLock || drawerOpen || overlayMenuOpen || isEmpty;

  useEffect(() => {
    if (!overlayMenuOpen) return;
    const handlePointerDownOutside = (e: PointerEvent) => {
      if (overlayMenuRef.current && !overlayMenuRef.current.contains(e.target as Node)) {
        setOverlayMenuOpen(false);
      }
    };
    const handleKeyDownEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOverlayMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', handlePointerDownOutside);
    window.addEventListener('keydown', handleKeyDownEscape);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDownOutside);
      window.removeEventListener('keydown', handleKeyDownEscape);
    };
  }, [overlayMenuOpen]);

  const handleCaptureVideoOverlay = useCallback(async () => {
    if (isCapturingOverlay || !canAddOverlay) return;
    const anchorRect = stageRef.current?.getBoundingClientRect();
    setOverlayMenuOpen(false);
    setIsCapturingOverlay(true);
    try {
      const captured = await videoStageRef.current?.captureFrameBlob();
      if (!captured || !captured.ok || !captured.blob || !captured.fileName) {
        onNotify(captured?.error ?? '動画フレームの切り抜きに失敗しました。', 'error');
        return;
      }
      onAddOverlayFromVideoBlob(captured.blob, captured.fileName, anchorRect);
    } finally {
      setIsCapturingOverlay(false);
    }
  }, [canAddOverlay, isCapturingOverlay, onAddOverlayFromVideoBlob, onNotify]);

  return (
    <section
      className={`media-pane ${isActive ? 'active-pane' : ''} ${isDragOver ? 'drag-over' : ''} ${
        drawerOpen ? 'drawer-open' : ''
      } ${overlayMenuOpen ? 'overlay-menu-open' : ''} ${isEmpty ? 'is-empty' : ''} ${
        controlsVisible ? 'controls-visible' : ''
      }`}
      onMouseDown={() => onActivate(pane.id)}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={(e) => {
        void handleDrop(e);
      }}
    >
      {/* 上部操作ヘッダー（マウスホバーまたはタップで表示） */}
      <div
        className="pane-header"
        onPointerDown={(e) => {
          e.stopPropagation();
          keepTouchControlsVisible();
        }}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <div className="pane-header-group">
          <div className="kind-switch">
            <button
              type="button"
              className={pane.kind === 'image' ? 'selected' : ''}
              title="画像窓に切り替え"
              onClick={() => onChangeKind(pane.id, 'image')}
            >
              <ImageIcon size={12} />
              <span>画像</span>
            </button>
            <button
              type="button"
              className={pane.kind === 'video' ? 'selected' : ''}
              title={
                canSwitchToVideo || pane.kind === 'video'
                  ? '動画窓（MP4 / MOV / M4V / WebM）に切り替え'
                  : '動画窓は最大3個までです'
              }
              onClick={() => onChangeKind(pane.id, 'video')}
            >
              <Film size={12} />
              <span>動画</span>
            </button>
          </div>

          <button
            type="button"
            className="btn-icon"
            title="ファイルを追加"
            onClick={() => onSelectFiles(pane.id, pane.kind)}
          >
            <Plus size={15} />
          </button>
          <button
            type="button"
            className="btn-icon"
            title="フォルダから一括追加"
            onClick={() => onSelectFolder(pane.id, pane.kind)}
          >
            <FolderPlus size={14} />
          </button>
          <button
            type="button"
            className={`btn-icon ${drawerOpen ? 'active' : ''}`}
            title="プレイリストと詳細設定を開く"
            onClick={() => setDrawerOpen((v) => !v)}
          >
            <ListVideo size={14} />
          </button>

          <div ref={overlayMenuRef} className="pane-overlay-menu-wrap">
            <button
              type="button"
              className={`btn-icon ${overlayMenuOpen ? 'active' : ''}`}
              title={
                canAddOverlay
                  ? 'オーバーレイワイプを追加（最大3個）'
                  : `ワイプは最大 ${MAX_OVERLAYS} 個までです`
              }
              onClick={() => setOverlayMenuOpen((v) => !v)}
            >
              <PictureInPicture2 size={14} />
            </button>
            {overlayMenuOpen && (
              <div className="pane-overlay-menu" role="menu">
                <div className="pane-overlay-menu-title">
                  ワイプを追加（最大 {MAX_OVERLAYS} 個）
                </div>
                <button
                  type="button"
                  className="pane-overlay-menu-item"
                  role="menuitem"
                  disabled={!canAddOverlay}
                  onClick={() => {
                    const anchorRect = stageRef.current?.getBoundingClientRect();
                    setOverlayMenuOpen(false);
                    onAddOverlayFromNewImage(anchorRect);
                  }}
                >
                  <ImagePlus size={14} />
                  <span>新規画像を読み込む</span>
                </button>
                <button
                  type="button"
                  className="pane-overlay-menu-item"
                  role="menuitem"
                  disabled={!canAddOverlay || pane.kind !== 'image' || !currentItem}
                  onClick={() => {
                    const anchorRect = stageRef.current?.getBoundingClientRect();
                    setOverlayMenuOpen(false);
                    onAddOverlayFromCurrentImage(pane.id, anchorRect);
                  }}
                >
                  <ImageIcon size={14} />
                  <span>表示中の画像から切り抜く</span>
                </button>
                <button
                  type="button"
                  className="pane-overlay-menu-item"
                  role="menuitem"
                  disabled={
                    !canAddOverlay || pane.kind !== 'video' || !currentItem || isCapturingOverlay
                  }
                  onClick={() => void handleCaptureVideoOverlay()}
                >
                  <Camera size={14} />
                  <span>
                    {isCapturingOverlay ? 'フレーム作成中...' : '表示中の動画から切り抜く'}
                  </span>
                </button>
                {!canAddOverlay && (
                  <div className="pane-overlay-menu-note">
                    上限（{MAX_OVERLAYS}個）に達しています。既存のワイプを削除すると追加できます。
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="pane-header-group">
          {currentItem && (
            <>
              <button
                type="button"
                className={`btn-icon ${currentRotation !== 0 ? 'active' : ''}`}
                title={
                  currentRotation !== 0
                    ? `90度回転 (R / Shift+Rで逆回転) - 現在 ${currentRotation}°`
                    : '90度回転 (R / Shift+Rで逆回転)'
                }
                onClick={() => handleRotateCurrent(90)}
              >
                <RotateCw size={14} />
              </button>
              <span
                className="zoom-chip"
                title="ピンチ/ホイールで拡大縮小、ドラッグで移動、ダブルタップ/クリックでリセット（Rで90°回転）"
              >
                {currentRotation !== 0 ? `${zoomPercent}% · ${currentRotation}°` : `${zoomPercent}%`}
                {hasCustomTransform && (
                  <button
                    type="button"
                    className="btn-icon"
                    style={{ width: 20, height: 20 }}
                    title="ズーム・位置・回転をリセット"
                    onClick={() => onUpdateItemTransform(pane.id, currentItem.id, DEFAULT_TRANSFORM)}
                  >
                    <RotateCcw size={11} />
                  </button>
                )}
              </span>
            </>
          )}

          <button
            type="button"
            className="btn-icon"
            title={canSplit ? 'この窓を左右に分割' : '窓の上限（8個）に達しています'}
            disabled={!canSplit}
            onClick={() => onSplit(pane.id, 'horizontal')}
          >
            <Columns2 size={14} />
          </button>
          <button
            type="button"
            className="btn-icon"
            title={canSplit ? 'この窓を上下に分割' : '窓の上限（8個）に達しています'}
            disabled={!canSplit}
            onClick={() => onSplit(pane.id, 'vertical')}
          >
            <Rows2 size={14} />
          </button>
          <button
            type="button"
            className="btn-icon"
            title={canClose ? 'この窓を閉じる' : '最後の1窓は閉じられません'}
            disabled={!canClose}
            onClick={() => onClose(pane.id)}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* メディアステージ */}
      <div
        ref={stageRef}
        className={`media-stage ${isDraggingPan ? 'is-dragging' : ''} ${isEmpty ? 'is-empty' : ''}`}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={handleDoubleClick}
      >
        {isEmpty ? (
          <div className="empty-state" onPointerDown={(e) => e.stopPropagation()}>
            <div className="empty-state-icon">
              {pane.kind === 'image' ? <ImageIcon size={22} /> : <Film size={22} />}
            </div>
            <div className="empty-state-title">
              {pane.kind === 'image' ? '写真・画像を追加' : '動画（MP4 / MOV / WebM）を追加'}
            </div>
            <div className="empty-state-desc">
              端末の写真・ファイルを選択、またはドロップして追加できます。
              <br />
              ピンチ／ホイールで拡大縮小、ドラッグで位置調整（個別記憶）ができます。
            </div>
            <div className="empty-state-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onSelectFiles(pane.id, pane.kind)}
              >
                <Plus size={14} />
                <span>ファイルを選択</span>
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => onSelectFolder(pane.id, pane.kind)}
              >
                <FolderPlus size={14} />
                <span>フォルダ追加</span>
              </button>
            </div>
          </div>
        ) : pane.kind === 'image' ? (
          <ImageStage
            pane={pane}
            adjustLock={adjustLock}
            lastInteractionTick={lastInteractionTick}
            stageWidth={stageSize.width}
            stageHeight={stageSize.height}
            onToggleAdjustLock={() => {
              setAdjustLock((v) => !v);
              keepTouchControlsVisible();
            }}
            onTogglePlay={() => {
              onUpdatePane(pane.id, { isPlaying: !pane.isPlaying });
              keepTouchControlsVisible();
            }}
            onPrev={() => {
              onStepIndex(pane.id, -1);
              keepTouchControlsVisible();
            }}
            onNext={() => {
              onStepIndex(pane.id, 1);
              keepTouchControlsVisible();
            }}
          />
        ) : (
          <VideoStage
            ref={videoStageRef}
            pane={pane}
            isActive={isActive}
            shortcutsEnabled={shortcutsEnabled}
            stageWidth={stageSize.width}
            stageHeight={stageSize.height}
            onTogglePlay={() => {
              onUpdatePane(pane.id, { isPlaying: !pane.isPlaying });
              keepTouchControlsVisible();
            }}
            onPause={() => onUpdatePane(pane.id, { isPlaying: false })}
            onToggleMute={() => {
              onUpdatePane(pane.id, { muted: !pane.muted });
              keepTouchControlsVisible();
            }}
            onChangeVolume={(volume) => {
              onUpdatePane(pane.id, { volume, muted: volume <= 0 });
              keepTouchControlsVisible();
            }}
            onPrev={() => {
              onStepIndex(pane.id, -1);
              keepTouchControlsVisible();
            }}
            onNext={() => {
              onStepIndex(pane.id, 1);
              keepTouchControlsVisible();
            }}
            onEndedItem={() => {
              const isLast = pane.currentIndex >= pane.items.length - 1;
              if (isLast && !pane.loopList) {
                onUpdatePane(pane.id, { isPlaying: false });
              } else {
                onStepIndex(pane.id, 1);
              }
            }}
            onUpdateItemLoopRange={(itemId, loopRange) =>
              onUpdateItemLoopRange(pane.id, itemId, loopRange)
            }
            onNotify={onNotify}
          />
        )}

        {/* ズーム＆位置HUD */}
        {currentItem && (showHud || adjustLock) && (
          <div className="transform-hud">
            <span>倍率: {zoomPercent}%</span>
            <span>
              位置: X {panXPct >= 0 ? `+${panXPct}` : panXPct}% / Y{' '}
              {panYPct >= 0 ? `+${panYPct}` : panYPct}%
            </span>
            {currentRotation !== 0 && <span>回転: {currentRotation}°</span>}
          </div>
        )}
      </div>

      {/* ドロップ中オーバーレイ */}
      {isDragOver && (
        <div className="drop-overlay">
          <FolderPlus size={28} />
          <span>
            {pane.kind === 'image'
              ? 'ドロップして画像を追加（フォルダ対応）'
              : 'ドロップして動画を追加（フォルダ対応）'}
          </span>
        </div>
      )}

      {/* 窓内ドロワー */}
      {drawerOpen && (
        <PaneDrawer
          pane={pane}
          onClose={() => setDrawerOpen(false)}
          onUpdatePane={(patch) => onUpdatePane(pane.id, patch)}
          onApplySlideshowToAll={onApplySlideshowToAll}
          onSelectIndex={(index) => onSelectIndex(pane.id, index)}
          onMoveItem={(index, dir) => onMoveItem(pane.id, index, dir)}
          onResetItemTransform={(itemId) =>
            onUpdateItemTransform(pane.id, itemId, DEFAULT_TRANSFORM)
          }
          onSetItemRotation={handleSetItemRotation}
          onUpdateItemLoopRange={(itemId, loopRange) =>
            onUpdateItemLoopRange(pane.id, itemId, loopRange)
          }
          onRemoveItem={(itemId) => onRemoveItem(pane.id, itemId)}
          onClearItems={() => onClearItems(pane.id)}
        />
      )}
    </section>
  );
}
