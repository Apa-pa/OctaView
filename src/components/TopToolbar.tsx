import {
  ArrowUpToLine,
  Bookmark,
  Columns2,
  Download,
  Eye,
  EyeOff,
  Grid2x2,
  ImagePlus,
  LayoutDashboard,
  Lock,
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  Rows2,
  SlidersHorizontal,
  Square,
  Trash2,
  Unlock,
  VolumeX
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { MAX_OVERLAYS, MAX_PANES, MAX_VIDEO_PANES } from '../shared/constants';
import type { OverlayWipePatch } from '../shared/overlay';
import type { LayoutTemplate, OverlayShape, OverlayWipe } from '../shared/types';

const OVERLAY_SHAPE_LABELS: Record<OverlayShape, string> = {
  circle: '正円',
  ellipse: '楕円',
  rect: '四角'
};

interface TopToolbarProps {
  paneCount: number;
  videoCount: number;
  imageCount: number;
  templateCount: number;
  overlays: OverlayWipe[];
  theaterMode: boolean;
  isFullscreen: boolean;
  canInstallPwa: boolean;
  onApplyTemplate: (template: LayoutTemplate) => void;
  onOpenLayoutTemplates: () => void;
  onPlayAll: () => void;
  onPauseAll: () => void;
  onMuteAll: () => void;
  onOpenBulkSlideshow: () => void;
  onAddOverlayFromNewImage: () => void;
  onUpdateOverlay: (overlayId: string, patch: OverlayWipePatch) => void;
  onRemoveOverlay: (overlayId: string) => void;
  onBringOverlayToFront: (overlayId: string) => void;
  onSetAllOverlaysLocked: (locked: boolean) => void;
  onSetAllOverlaysVisible: (visible: boolean) => void;
  onOpenPresets: () => void;
  onToggleTheater: () => void;
  onToggleFullscreen: () => void;
  onInstallPwa: () => void;
}

/**
 * アプリ上部のグローバルツールバー（スマホ幅では横スクロール対応）
 */
export function TopToolbar({
  paneCount,
  videoCount,
  imageCount,
  templateCount,
  overlays,
  theaterMode,
  isFullscreen,
  canInstallPwa,
  onApplyTemplate,
  onOpenLayoutTemplates,
  onPlayAll,
  onPauseAll,
  onMuteAll,
  onOpenBulkSlideshow,
  onAddOverlayFromNewImage,
  onUpdateOverlay,
  onRemoveOverlay,
  onBringOverlayToFront,
  onSetAllOverlaysLocked,
  onSetAllOverlaysVisible,
  onOpenPresets,
  onToggleTheater,
  onToggleFullscreen,
  onInstallPwa
}: TopToolbarProps) {
  const [overlayPopoverOpen, setOverlayPopoverOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number }>({
    top: 52,
    left: 12
  });
  const toggleBtnRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const updatePopoverPosition = () => {
    const btn = toggleBtnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const width = Math.min(320, window.innerWidth - 16);
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    setPopoverPos({
      top: Math.round(rect.bottom + 8),
      left: Math.round(Math.min(Math.max(8, rect.left), maxLeft))
    });
  };

  useEffect(() => {
    if (!overlayPopoverOpen) return;
    updatePopoverPosition();

    const handlePointerDownOutside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (popoverRef.current?.contains(target)) return;
      if (toggleBtnRef.current?.contains(target)) return;
      setOverlayPopoverOpen(false);
    };
    const handleKeyDownEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOverlayPopoverOpen(false);
      }
    };
    const handleResize = () => updatePopoverPosition();

    window.addEventListener('pointerdown', handlePointerDownOutside);
    window.addEventListener('keydown', handleKeyDownEscape);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDownOutside);
      window.removeEventListener('keydown', handleKeyDownEscape);
      window.removeEventListener('resize', handleResize);
    };
  }, [overlayPopoverOpen]);

  const hasLockedOverlay = overlays.some((o) => o.locked);
  const hasVisibleOverlay = overlays.some((o) => o.visible);
  const canAddOverlay = overlays.length < MAX_OVERLAYS;

  return (
    <header className="top-toolbar">
      <div className="toolbar-scroll">
        <div className="toolbar-group">
          <div className="toolbar-title">
            <span>OctaView</span>
          </div>

          <button
            type="button"
            className="btn"
            title="1画面表示に切り替え"
            onClick={() => onApplyTemplate('single')}
          >
            <Square size={14} />
            <span className="toolbar-compact-label">1画面</span>
          </button>
          <button
            type="button"
            className="btn"
            title="2分割（左右）に切り替え"
            onClick={() => onApplyTemplate('split-h')}
          >
            <Columns2 size={14} />
            <span className="toolbar-optional-label">2分割(左右)</span>
          </button>
          <button
            type="button"
            className="btn"
            title="2分割（上下）に切り替え"
            onClick={() => onApplyTemplate('split-v')}
          >
            <Rows2 size={14} />
            <span className="toolbar-optional-label">2分割(上下)</span>
          </button>
          <button
            type="button"
            className="btn"
            title="4分割（2×2）に切り替え"
            onClick={() => onApplyTemplate('grid-2x2')}
          >
            <Grid2x2 size={14} />
            <span className="toolbar-compact-label">4分割</span>
          </button>
          <button
            type="button"
            className="btn"
            title="カスタム窓レイアウトテンプレート（メディア保存なし）を保存・適用"
            onClick={onOpenLayoutTemplates}
          >
            <LayoutDashboard size={14} />
            <span className="toolbar-compact-label">テンプレ</span>
            {templateCount > 0 && (
              <span className="toolbar-mini-badge">{templateCount}</span>
            )}
          </button>

          <div className="toolbar-divider" />

          <span
            className={`count-badge ${paneCount >= MAX_PANES ? 'limit-near' : ''}`}
            title="現在の表示窓数（自由分割で最大8窓）"
          >
            窓 {paneCount}/{MAX_PANES}
          </span>
          <span
            className={`count-badge ${videoCount >= MAX_VIDEO_PANES ? 'limit-near' : ''}`}
            title="現在の動画窓数（最大3窓）"
          >
            動画 {videoCount}/{MAX_VIDEO_PANES}
          </span>

          <button
            ref={toggleBtnRef}
            type="button"
            className={`btn overlay-toolbar-btn ${overlayPopoverOpen ? 'active' : ''} ${
              overlays.length >= MAX_OVERLAYS ? 'limit-near' : ''
            }`}
            title="オーバーレイワイプの管理（追加・ロック解除・表示切替・削除）"
            onClick={() => {
              if (!overlayPopoverOpen) {
                updatePopoverPosition();
              }
              setOverlayPopoverOpen((v) => !v);
            }}
          >
            <PictureInPicture2 size={14} />
            <span>
              ワイプ {overlays.length}/{MAX_OVERLAYS}
            </span>
          </button>
        </div>

        <div className="toolbar-group">
          <button type="button" className="btn" title="すべての窓を再生" onClick={onPlayAll}>
            <Play size={14} />
            <span className="toolbar-optional-label">全て再生</span>
          </button>
          <button type="button" className="btn" title="すべての窓を一時停止" onClick={onPauseAll}>
            <Pause size={14} />
            <span className="toolbar-optional-label">全て停止</span>
          </button>
          <button type="button" className="btn" title="すべての動画をミュート" onClick={onMuteAll}>
            <VolumeX size={14} />
            <span className="toolbar-optional-label">全ミュート</span>
          </button>
          <button
            type="button"
            className="btn"
            disabled={imageCount === 0}
            title={
              imageCount > 0
                ? 'すべての画像窓の切り替え間隔・演出を一括編集'
                : '画像窓がありません'
            }
            onClick={onOpenBulkSlideshow}
          >
            <SlidersHorizontal size={14} />
            <span className="toolbar-optional-label">一括切替</span>
          </button>

          <div className="toolbar-divider" />

          {canInstallPwa && (
            <button
              type="button"
              className="btn btn-install"
              title="ホーム画面にアプリとして追加"
              onClick={onInstallPwa}
            >
              <Download size={14} />
              <span>アプリ追加</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            title="レイアウトとメディアをプリセット保存・読み込み"
            onClick={onOpenPresets}
          >
            <Bookmark size={14} />
            <span>プリセット</span>
          </button>
          <button
            type="button"
            className={`btn ${theaterMode ? 'btn-primary' : ''}`}
            title="鑑賞モード切替 (Hキー)"
            onClick={onToggleTheater}
          >
            <EyeOff size={14} />
            <span className="toolbar-compact-label">
              {theaterMode ? 'UI表示' : '鑑賞モード'}
            </span>
          </button>
          <button
            type="button"
            className="btn"
            title="フルスクリーン切替 (F11キー)"
            onClick={onToggleFullscreen}
          >
            {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        </div>
      </div>

      {/* 横スクロールコンテナ(.toolbar-scroll)の外に固定配置し、スマホ幅でも見切れを防ぐ */}
      {overlayPopoverOpen && (
        <div
          ref={popoverRef}
          className="toolbar-overlay-popover"
          style={{ top: `${popoverPos.top}px`, left: `${popoverPos.left}px` }}
          role="dialog"
          aria-label="ワイプ管理"
        >
          <div className="overlay-popover-header">
            <span>
              オーバーレイワイプ ({overlays.length}/{MAX_OVERLAYS})
            </span>
            <button
              type="button"
              className="btn btn-primary overlay-popover-add-btn"
              disabled={!canAddOverlay}
              onClick={() => {
                setOverlayPopoverOpen(false);
                onAddOverlayFromNewImage();
              }}
            >
              <ImagePlus size={13} />
              <span>新規追加</span>
            </button>
          </div>

          {overlays.length > 0 && (
            <div className="overlay-popover-bulk">
              {hasLockedOverlay && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => onSetAllOverlaysLocked(false)}
                >
                  <Unlock size={13} />
                  <span>全ロック解除</span>
                </button>
              )}
              <button
                type="button"
                className="btn"
                onClick={() => onSetAllOverlaysVisible(!hasVisibleOverlay)}
              >
                {hasVisibleOverlay ? <EyeOff size={13} /> : <Eye size={13} />}
                <span>{hasVisibleOverlay ? 'すべて隠す' : 'すべて表示'}</span>
              </button>
            </div>
          )}

          {overlays.length === 0 ? (
            <div className="overlay-popover-empty">
              ワイプはまだありません。
              <br />
              「新規追加」または各窓のヘッダーから作成できます。
            </div>
          ) : (
            <div className="overlay-popover-list">
              {[...overlays].reverse().map((overlay) => (
                <div
                  key={overlay.id}
                  className={`overlay-popover-item ${overlay.locked ? 'is-locked' : ''} ${
                    !overlay.visible ? 'is-hidden' : ''
                  }`}
                >
                  <span className="overlay-shape-chip">
                    {OVERLAY_SHAPE_LABELS[overlay.shape]}
                  </span>
                  <span className="overlay-popover-name" title={overlay.fileName}>
                    {overlay.fileName}
                  </span>
                  <div className="overlay-popover-actions">
                    <button
                      type="button"
                      className="btn-icon"
                      title={overlay.visible ? '一時非表示' : '表示'}
                      onClick={() =>
                        onUpdateOverlay(overlay.id, { visible: !overlay.visible })
                      }
                    >
                      {overlay.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                    </button>
                    <button
                      type="button"
                      className={`btn-icon ${overlay.locked ? 'active' : ''}`}
                      title={overlay.locked ? 'ロック解除' : 'ロック（クリック透過）'}
                      onClick={() =>
                        onUpdateOverlay(overlay.id, { locked: !overlay.locked })
                      }
                    >
                      {overlay.locked ? <Lock size={13} /> : <Unlock size={13} />}
                    </button>
                    <button
                      type="button"
                      className="btn-icon"
                      title="最前面へ移動"
                      onClick={() => onBringOverlayToFront(overlay.id)}
                    >
                      <ArrowUpToLine size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn-icon danger"
                      title="ワイプを削除"
                      onClick={() => onRemoveOverlay(overlay.id)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </header>
  );
}
