import {
  AlertTriangle,
  Circle,
  ImagePlus,
  Lock,
  Move,
  RotateCw,
  Square,
  X
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { getMediaUrl } from '../services/mediaRegistry';
import {
  MAX_OVERLAY_OPACITY,
  MIN_OVERLAY_OPACITY
} from '../shared/constants';
import {
  MIN_OVERLAY_PX,
  clampOverlayPosition,
  clampOverlaySize,
  computeOverlayBoxPx,
  computeOverlayImageLayout,
  computeOverlayPanBounds,
  computeSizePatchForShapeChange,
  panOverlayByDelta,
  rotateOverlayTransform,
  zoomOverlayAtPoint,
  type OverlayWipePatch
} from '../shared/overlay';
import {
  isQuarterTurnRotation,
  normalizeRotation,
  resetTransformForDoubleClick,
  toCssPanScaleTransform,
  toCssRotationTransform
} from '../shared/transform';
import type { MediaTransform, OverlayShape, OverlayWipe } from '../shared/types';

type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se';

interface OverlayWipeItemProps {
  overlay: OverlayWipe;
  isSelected: boolean;
  stageWidth: number;
  stageHeight: number;
  onSelect: (overlayId: string) => void;
  onUpdate: (overlayId: string, patch: OverlayWipePatch) => void;
  onRemove: (overlayId: string) => void;
  onBringToFront: (overlayId: string) => void;
  onReplaceImageByDialog: (overlayId: string) => void;
  onReplaceImageByDataTransfer: (overlayId: string, dataTransfer: DataTransfer) => void;
}

/** 楕円アイコン（軽量SVG） */
function EllipseIcon({ size = 13 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <ellipse cx="12" cy="12" rx="10" ry="6.5" />
    </svg>
  );
}

/**
 * 個別のオーバーレイワイプ本体（Web / タッチ端末対応）
 * - 外殻は pointer-events: none、切り抜き本体のみイベントを受けることで形状外のクリック透過を実現
 * - 本体ドラッグ: 枠移動（Alt+ドラッグ or 中身調整ON時: 内部画像パン）
 * - ホイール: 内部画像ズーム / ダブルクリック: 内部ズーム・位置リセット
 * - 隅ハンドル: リサイズ（circle時は短辺基準で1:1維持）
 */
export function OverlayWipeItem({
  overlay,
  isSelected,
  stageWidth,
  stageHeight,
  onSelect,
  onUpdate,
  onRemove,
  onBringToFront,
  onReplaceImageByDialog,
  onReplaceImageByDataTransfer
}: OverlayWipeItemProps) {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<
    | {
        mode: 'move';
        pointerId: number;
        startX: number;
        startY: number;
        originCenterX: number;
        originCenterY: number;
      }
    | {
        mode: 'pan';
        pointerId: number;
        lastX: number;
        lastY: number;
        latestTransform: MediaTransform;
      }
    | {
        mode: 'resize';
        pointerId: number;
        corner: ResizeCorner;
        anchorX: number;
        anchorY: number;
        startPointerX: number;
        startPointerY: number;
        startWidthPx: number;
        startHeightPx: number;
      }
    | null
  >(null);

  const [adjustMode, setAdjustMode] = useState(false);
  const [isInteracting, setIsInteracting] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [hasLoadError, setHasLoadError] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);

  const mediaUrl = getMediaUrl(overlay.mediaKey);

  useEffect(() => {
    setHasLoadError(false);
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
    } else {
      setNaturalSize(null);
    }
  }, [overlay.mediaKey]);

  useEffect(() => {
    if (overlay.locked) {
      setAdjustMode(false);
      setIsInteracting(false);
      setIsDragOver(false);
      dragRef.current = null;
    }
  }, [overlay.locked]);

  const box = computeOverlayBoxPx(overlay, stageWidth, stageHeight);
  const toolbarBelow = box.top < 52;
  const currentRotation = normalizeRotation(overlay.transform.rotation);
  const imageLayout = naturalSize
    ? computeOverlayImageLayout(
        naturalSize.width,
        naturalSize.height,
        box.width,
        box.height,
        currentRotation
      )
    : null;
  const getPanBounds = (scale: number) =>
    imageLayout
      ? computeOverlayPanBounds(scale, imageLayout.contentRatioX, imageLayout.contentRatioY)
      : undefined;
  const panScaleCss = toCssPanScaleTransform(overlay.transform);
  const rotationCss = toCssRotationTransform(overlay.transform);
  const imgStyle: React.CSSProperties | undefined = imageLayout
    ? {
        width: `${imageLayout.imgWidth}px`,
        height: `${imageLayout.imgHeight}px`,
        ...(rotationCss !== 'none' ? { transform: rotationCss } : {})
      }
    : isQuarterTurnRotation(currentRotation)
      ? {
          width: `${box.height}px`,
          height: `${box.width}px`,
          maxWidth: 'none',
          maxHeight: 'none',
          flexShrink: 0,
          transform: rotationCss
        }
      : rotationCss !== 'none'
        ? { transform: rotationCss }
        : undefined;

  const handleSurfacePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (overlay.locked || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.stopPropagation();
    onSelect(overlay.id);
    onBringToFront(overlay.id);

    const usePanMode = adjustMode || e.altKey;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsInteracting(true);

    if (usePanMode) {
      dragRef.current = {
        mode: 'pan',
        pointerId: e.pointerId,
        lastX: e.clientX,
        lastY: e.clientY,
        latestTransform: overlay.transform
      };
    } else {
      dragRef.current = {
        mode: 'move',
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originCenterX: overlay.x * stageWidth,
        originCenterY: overlay.y * stageHeight
      };
    }
  };

  const handleSurfacePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();

    if (drag.mode === 'move') {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      const nextX = clampOverlayPosition((drag.originCenterX + dx) / Math.max(stageWidth, 1));
      const nextY = clampOverlayPosition((drag.originCenterY + dy) / Math.max(stageHeight, 1));
      onUpdate(overlay.id, { x: nextX, y: nextY });
      return;
    }

    if (drag.mode === 'pan') {
      const dx = e.clientX - drag.lastX;
      const dy = e.clientY - drag.lastY;
      if (dx === 0 && dy === 0) return;
      drag.lastX = e.clientX;
      drag.lastY = e.clientY;
      const nextTransform = panOverlayByDelta(
        drag.latestTransform,
        dx,
        dy,
        box.width,
        box.height,
        getPanBounds(drag.latestTransform.scale)
      );
      drag.latestTransform = nextTransform;
      onUpdate(overlay.id, { transform: nextTransform });
    }
  };

  const handleSurfacePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
    setIsInteracting(false);
  };

  const handleResizePointerDown = (
    corner: ResizeCorner,
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (overlay.locked || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.stopPropagation();
    onSelect(overlay.id);
    onBringToFront(overlay.id);

    const anchorX = corner.includes('e') ? box.left : box.left + box.width;
    const anchorY = corner.includes('s') ? box.top : box.top + box.height;

    e.currentTarget.setPointerCapture(e.pointerId);
    setIsInteracting(true);
    dragRef.current = {
      mode: 'resize',
      pointerId: e.pointerId,
      corner,
      anchorX,
      anchorY,
      startPointerX: e.clientX,
      startPointerY: e.clientY,
      startWidthPx: box.width,
      startHeightPx: box.height
    };
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.mode !== 'resize' || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();

    const signX = drag.corner.includes('e') ? 1 : -1;
    const signY = drag.corner.includes('s') ? 1 : -1;
    const dx = (e.clientX - drag.startPointerX) * signX;
    const dy = (e.clientY - drag.startPointerY) * signY;

    if (overlay.shape === 'circle') {
      const minSide = Math.max(Math.min(stageWidth, stageHeight), 1);
      const delta = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
      const desiredSide = Math.max(MIN_OVERLAY_PX, drag.startWidthPx + delta);
      const nextRatio = clampOverlaySize(desiredSide / minSide);
      const actualSide = Math.max(MIN_OVERLAY_PX, minSide * nextRatio);
      const nextCenterX = drag.anchorX + signX * (actualSide / 2);
      const nextCenterY = drag.anchorY + signY * (actualSide / 2);
      onUpdate(overlay.id, {
        width: nextRatio,
        height: nextRatio,
        x: clampOverlayPosition(nextCenterX / Math.max(stageWidth, 1)),
        y: clampOverlayPosition(nextCenterY / Math.max(stageHeight, 1))
      });
      return;
    }

    const safeW = Math.max(stageWidth, 1);
    const safeH = Math.max(stageHeight, 1);
    const nextWidthRatio = clampOverlaySize(
      Math.max(MIN_OVERLAY_PX, drag.startWidthPx + dx) / safeW
    );
    const nextHeightRatio = clampOverlaySize(
      Math.max(MIN_OVERLAY_PX, drag.startHeightPx + dy) / safeH
    );
    const actualW = Math.max(MIN_OVERLAY_PX, safeW * nextWidthRatio);
    const actualH = Math.max(MIN_OVERLAY_PX, safeH * nextHeightRatio);
    const nextCenterX = drag.anchorX + signX * (actualW / 2);
    const nextCenterY = drag.anchorY + signY * (actualH / 2);

    onUpdate(overlay.id, {
      width: nextWidthRatio,
      height: nextHeightRatio,
      x: clampOverlayPosition(nextCenterX / safeW),
      y: clampOverlayPosition(nextCenterY / safeH)
    });
  };

  const handleResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.mode !== 'resize' || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
    setIsInteracting(false);
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (overlay.locked || !surfaceRef.current) return;
    e.preventDefault();
    e.stopPropagation();

    const rect = surfaceRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const cursorNormX = (e.clientX - rect.left) / rect.width;
    const cursorNormY = (e.clientY - rect.top) / rect.height;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const nextScale = overlay.transform.scale * factor;
    const nextTransform = zoomOverlayAtPoint(
      overlay.transform,
      nextScale,
      cursorNormX,
      cursorNormY,
      getPanBounds(nextScale)
    );
    onUpdate(overlay.id, { transform: nextTransform });
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (overlay.locked) return;
    e.stopPropagation();
    onUpdate(overlay.id, { transform: resetTransformForDoubleClick(overlay.transform) });
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (overlay.locked) return;
    e.preventDefault();
    e.stopPropagation();
    if (!isDragOver) setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (overlay.locked) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    onReplaceImageByDataTransfer(overlay.id, e.dataTransfer);
  };

  const handleChangeShape = (nextShape: OverlayShape) => {
    if (nextShape === overlay.shape) return;
    const patch = computeSizePatchForShapeChange(overlay, nextShape, stageWidth, stageHeight);
    onUpdate(overlay.id, patch);
  };

  const isMissing = !mediaUrl || hasLoadError;

  return (
    <div
      className={`overlay-wipe-frame shape-${overlay.shape} ${
        overlay.locked ? 'is-locked' : ''
      } ${isSelected ? 'is-selected' : ''} ${adjustMode ? 'is-adjust-mode' : ''} ${
        isInteracting ? 'is-interacting' : ''
      } ${isDragOver ? 'is-drag-over' : ''}`}
      style={{
        left: `${box.left}px`,
        top: `${box.top}px`,
        width: `${box.width}px`,
        height: `${box.height}px`
      }}
    >
      {/* 切り抜き本体（丸・楕円は border-radius: 50% で外側が背面へクリック透過） */}
      <div
        ref={surfaceRef}
        className={`overlay-wipe-surface shape-${overlay.shape}`}
        style={{ opacity: overlay.opacity }}
        onPointerDown={handleSurfacePointerDown}
        onPointerMove={handleSurfacePointerMove}
        onPointerUp={handleSurfacePointerUp}
        onPointerCancel={handleSurfacePointerUp}
        onWheel={handleWheel}
        onDoubleClick={handleDoubleClick}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {isMissing ? (
          <div className="overlay-wipe-error" title={overlay.fileName}>
            <AlertTriangle size={18} />
            <span>読込不可</span>
          </div>
        ) : (
          <div
            className="overlay-wipe-content"
            style={panScaleCss !== 'none' ? { transform: panScaleCss } : undefined}
          >
            <img
              ref={imgRef}
              src={mediaUrl}
              alt={overlay.fileName}
              className={`overlay-wipe-image ${imageLayout ? 'has-natural-size' : ''}`}
              draggable={false}
              style={imgStyle}
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
                }
              }}
              onError={() => setHasLoadError(true)}
            />
          </div>
        )}

        {adjustMode && !overlay.locked && (
          <div className="overlay-adjust-badge">中身調整中</div>
        )}
      </div>

      {/* 未ロック時のみホバー/選択/操作中に枠・リサイズハンドル・ミニツールバーを表示 */}
      {!overlay.locked && (
        <>
          <div className={`overlay-wipe-outline shape-${overlay.shape}`} />

          {(['nw', 'ne', 'sw', 'se'] as ResizeCorner[]).map((corner) => (
            <div
              key={corner}
              className={`overlay-resize-handle corner-${corner}`}
              title="ドラッグしてサイズ変更"
              onPointerDown={(e) => handleResizePointerDown(corner, e)}
              onPointerMove={handleResizePointerMove}
              onPointerUp={handleResizePointerUp}
              onPointerCancel={handleResizePointerUp}
            />
          ))}

          <div
            className={`overlay-mini-toolbar ${toolbarBelow ? 'position-below' : 'position-above'}`}
            onPointerDown={(e) => {
              e.stopPropagation();
              onSelect(overlay.id);
              onBringToFront(overlay.id);
            }}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className={`overlay-tool-btn ${overlay.shape === 'circle' ? 'active' : ''}`}
              title="正円"
              onClick={() => handleChangeShape('circle')}
            >
              <Circle size={12} />
            </button>
            <button
              type="button"
              className={`overlay-tool-btn ${overlay.shape === 'ellipse' ? 'active' : ''}`}
              title="楕円"
              onClick={() => handleChangeShape('ellipse')}
            >
              <EllipseIcon size={13} />
            </button>
            <button
              type="button"
              className={`overlay-tool-btn ${overlay.shape === 'rect' ? 'active' : ''}`}
              title="四角"
              onClick={() => handleChangeShape('rect')}
            >
              <Square size={12} />
            </button>

            <span className="overlay-tool-divider" />

            <button
              type="button"
              className={`overlay-tool-btn ${adjustMode ? 'active' : ''}`}
              title="中身の位置調整モード（Alt+ドラッグでも可 / ホイールでズーム）"
              onClick={() => setAdjustMode((v) => !v)}
            >
              <Move size={12} />
            </button>

            <button
              type="button"
              className={`overlay-tool-btn ${currentRotation !== 0 ? 'active' : ''}`}
              title={
                currentRotation !== 0
                  ? `90度回転（現在 ${currentRotation}°）`
                  : '90度回転'
              }
              onClick={() =>
                onUpdate(overlay.id, {
                  transform: rotateOverlayTransform(overlay.transform, 90)
                })
              }
            >
              <RotateCw size={12} />
            </button>

            <input
              type="range"
              className="overlay-opacity-slider"
              min={Math.round(MIN_OVERLAY_OPACITY * 100)}
              max={Math.round(MAX_OVERLAY_OPACITY * 100)}
              step={5}
              value={Math.round(overlay.opacity * 100)}
              title={`不透明度: ${Math.round(overlay.opacity * 100)}%`}
              aria-label="ワイプの不透明度"
              onChange={(e) =>
                onUpdate(overlay.id, { opacity: Number(e.target.value) / 100 })
              }
            />

            <button
              type="button"
              className="overlay-tool-btn"
              title="画像を変更"
              onClick={() => onReplaceImageByDialog(overlay.id)}
            >
              <ImagePlus size={12} />
            </button>

            <button
              type="button"
              className="overlay-tool-btn"
              title="ロック（クリック透過・上部バーから解除可）"
              onClick={() => onUpdate(overlay.id, { locked: true })}
            >
              <Lock size={12} />
            </button>

            <button
              type="button"
              className="overlay-tool-btn danger"
              title="ワイプを削除"
              onClick={() => onRemove(overlay.id)}
            >
              <X size={12} />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
