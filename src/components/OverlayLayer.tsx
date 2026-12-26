import { useEffect, useRef, useState } from 'react';
import type { OverlayWipePatch } from '../shared/overlay';
import type { OverlayWipe } from '../shared/types';
import { OverlayWipeItem } from './OverlayWipeItem';

interface OverlayLayerProps {
  overlays: OverlayWipe[];
  onUpdateOverlay: (overlayId: string, patch: OverlayWipePatch) => void;
  onRemoveOverlay: (overlayId: string) => void;
  onBringToFront: (overlayId: string) => void;
  onReplaceImageByDialog: (overlayId: string) => void;
  onReplaceImageByDataTransfer: (overlayId: string, dataTransfer: DataTransfer) => void;
}

/**
 * ワークスペース前面に配置され、複数ペインをまたいで表示するオーバーレイワイプ層（Web版）
 */
export function OverlayLayer({
  overlays,
  onUpdateOverlay,
  onRemoveOverlay,
  onBringToFront,
  onReplaceImageByDialog,
  onReplaceImageByDataTransfer
}: OverlayLayerProps) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null);

  useEffect(() => {
    const el = layerRef.current;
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

  // ワイプ外をタップ／クリックしたら選択状態を解除する（タッチ端末対応）
  useEffect(() => {
    if (!selectedOverlayId) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('.overlay-wipe-frame')) return;
      setSelectedOverlayId(null);
    };
    window.addEventListener('pointerdown', handlePointerDown);
    return () => window.removeEventListener('pointerdown', handlePointerDown);
  }, [selectedOverlayId]);

  const visibleOverlays = overlays.filter((overlay) => overlay.visible);

  return (
    <div ref={layerRef} className="overlay-layer" aria-label="オーバーレイワイプ表示層">
      {stageSize.width > 0 &&
        stageSize.height > 0 &&
        visibleOverlays.map((overlay) => (
          <OverlayWipeItem
            key={overlay.id}
            overlay={overlay}
            isSelected={selectedOverlayId === overlay.id && !overlay.locked}
            stageWidth={stageSize.width}
            stageHeight={stageSize.height}
            onSelect={(id) => setSelectedOverlayId(id)}
            onUpdate={onUpdateOverlay}
            onRemove={(id) => {
              if (selectedOverlayId === id) setSelectedOverlayId(null);
              onRemoveOverlay(id);
            }}
            onBringToFront={onBringToFront}
            onReplaceImageByDialog={onReplaceImageByDialog}
            onReplaceImageByDataTransfer={onReplaceImageByDataTransfer}
          />
        ))}
    </div>
  );
}
