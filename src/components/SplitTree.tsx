import React, { useRef, useState } from 'react';
import type { LayoutNode } from '../shared/types';

interface SplitTreeProps {
  node: LayoutNode;
  renderPane: (paneId: string) => React.ReactNode;
  onResizeSplit: (splitId: string, ratio: number) => void;
}

/**
 * 分割レイアウト二分木を再帰的にレンダリングし、マウス・タッチ両対応の境界線リサイズを提供する
 */
export function SplitTree({ node, renderPane, onResizeSplit }: SplitTreeProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [draggingSplitId, setDraggingSplitId] = useState<string | null>(null);

  if (node.type === 'leaf') {
    return (
      <div className="split-branch" style={{ flex: 1 }}>
        {renderPane(node.paneId)}
      </div>
    );
  }

  const isHorizontal = node.direction === 'horizontal';

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    setDraggingSplitId(node.id);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingSplitId !== node.id || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const rawRatio = isHorizontal
      ? (e.clientX - rect.left) / rect.width
      : (e.clientY - rect.top) / rect.height;

    onResizeSplit(node.id, rawRatio);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingSplitId !== node.id) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDraggingSplitId(null);
  };

  const firstPercent = `${node.ratio * 100}%`;
  const secondPercent = `${(1 - node.ratio) * 100}%`;

  return (
    <div ref={containerRef} className={`split-container ${node.direction}`}>
      <div
        className="split-branch"
        style={{ flexBasis: firstPercent, flexGrow: 0, flexShrink: 0 }}
      >
        <SplitTree
          node={node.first}
          renderPane={renderPane}
          onResizeSplit={onResizeSplit}
        />
      </div>

      <div
        role="separator"
        aria-orientation={isHorizontal ? 'vertical' : 'horizontal'}
        aria-label={isHorizontal ? '左右分割サイズを調整' : '上下分割サイズを調整'}
        className={`split-resizer ${draggingSplitId === node.id ? 'dragging' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      />

      <div
        className="split-branch"
        style={{ flexBasis: secondPercent, flexGrow: 1, flexShrink: 1 }}
      >
        <SplitTree
          node={node.second}
          renderPane={renderPane}
          onResizeSplit={onResizeSplit}
        />
      </div>
    </div>
  );
}
