import {
  Bookmark,
  Columns2,
  Download,
  EyeOff,
  Grid2x2,
  LayoutDashboard,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Rows2,
  SlidersHorizontal,
  Square,
  VolumeX
} from 'lucide-react';
import { MAX_PANES, MAX_VIDEO_PANES } from '../shared/constants';
import type { LayoutTemplate } from '../shared/types';

interface TopToolbarProps {
  paneCount: number;
  videoCount: number;
  imageCount: number;
  templateCount: number;
  theaterMode: boolean;
  isFullscreen: boolean;
  canInstallPwa: boolean;
  onApplyTemplate: (template: LayoutTemplate) => void;
  onOpenLayoutTemplates: () => void;
  onPlayAll: () => void;
  onPauseAll: () => void;
  onMuteAll: () => void;
  onOpenBulkSlideshow: () => void;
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
  theaterMode,
  isFullscreen,
  canInstallPwa,
  onApplyTemplate,
  onOpenLayoutTemplates,
  onPlayAll,
  onPauseAll,
  onMuteAll,
  onOpenBulkSlideshow,
  onOpenPresets,
  onToggleTheater,
  onToggleFullscreen,
  onInstallPwa
}: TopToolbarProps) {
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
    </header>
  );
}
