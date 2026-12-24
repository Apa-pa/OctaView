import { FolderOpen, LayoutGrid, Save, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { collectPaneIds } from '../shared/layout';
import type {
  CustomLayoutTemplateRecord,
  LayoutNode,
  PaneBlueprint,
  TemplateApplyMode
} from '../shared/types';

interface LayoutTemplateModalProps {
  templates: CustomLayoutTemplateRecord[];
  onClose: () => void;
  onSaveNew: (name: string) => void;
  onOverwrite: (template: CustomLayoutTemplateRecord) => void;
  onApply: (template: CustomLayoutTemplateRecord, mode: TemplateApplyMode) => void;
  onDelete: (id: string) => void;
}

/**
 * テンプレートの分割構造を小さなサムネイルとして描画する
 */
function LayoutMiniPreview({
  node,
  panes
}: {
  node: LayoutNode;
  panes: Record<string, PaneBlueprint>;
}) {
  if (node.type === 'leaf') {
    const kind = panes[node.paneId]?.kind === 'video' ? 'video' : 'image';
    return (
      <div
        className={`layout-mini-leaf ${kind}`}
        title={kind === 'video' ? '動画窓' : '画像窓'}
      />
    );
  }

  return (
    <div className={`layout-mini-split ${node.direction}`}>
      <div
        className="layout-mini-branch"
        style={{ flexBasis: `${node.ratio * 100}%`, flexGrow: 0, flexShrink: 0 }}
      >
        <LayoutMiniPreview node={node.first} panes={panes} />
      </div>
      <div
        className="layout-mini-branch"
        style={{ flexBasis: `${(1 - node.ratio) * 100}%`, flexGrow: 1, flexShrink: 1 }}
      >
        <LayoutMiniPreview node={node.second} panes={panes} />
      </div>
    </div>
  );
}

/**
 * 窓レイアウトテンプレート（形のみ・メディア保存なし）の管理モーダル
 */
export function LayoutTemplateModal({
  templates,
  onClose,
  onSaveNew,
  onOverwrite,
  onApply,
  onDelete
}: LayoutTemplateModalProps) {
  const [nameInput, setNameInput] = useState('');

  const handleSave = () => {
    const trimmed = nameInput.trim();
    if (!trimmed) return;
    onSaveNew(trimmed);
    setNameInput('');
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-card-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>窓レイアウトテンプレート（形のみ）</span>
          <button type="button" className="btn-icon" title="閉じる" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="modal-hint">
            現在の分割構造・サイズ比率・各窓の画像/動画タイプだけを保存します（メディアは保存されません）。
            <span className="legend-inline">
              <span className="legend-dot image" /> 画像窓
              <span className="legend-dot video" /> 動画窓
            </span>
          </div>

          <div className="preset-save-row">
            <input
              type="text"
              className="field-input"
              placeholder="新しいテンプレート名（例：動画1＋画像4）"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSave();
              }}
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={!nameInput.trim()}
              onClick={handleSave}
            >
              <Save size={14} />
              <span>今の形を保存</span>
            </button>
          </div>

          {templates.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', padding: '18px 0', textAlign: 'center' }}>
              保存されたレイアウトテンプレートはまだありません。
            </div>
          ) : (
            <div className="preset-list">
              {templates.map((template) => {
                const paneIds = collectPaneIds(template.layout);
                const videoTotal = paneIds.filter(
                  (id) => template.panes[id]?.kind === 'video'
                ).length;
                const dateLabel = new Date(template.updatedAt).toLocaleString('ja-JP');

                return (
                  <div key={template.id} className="preset-row">
                    <div className="layout-mini-preview">
                      <LayoutMiniPreview node={template.layout} panes={template.panes} />
                    </div>

                    <div className="preset-meta">
                      <div className="preset-name">{template.name}</div>
                      <div className="preset-sub">
                        窓 {paneIds.length}個（画像 {paneIds.length - videoTotal} / 動画{' '}
                        {videoTotal}） ・ 更新: {dateLabel}
                      </div>
                    </div>

                    <div className="preset-actions">
                      <button
                        type="button"
                        className="btn btn-primary"
                        title="いま再生中のメディアをできるだけ引き継ぎつつ窓の形だけ変更します"
                        onClick={() => onApply(template, 'keep-media')}
                      >
                        <LayoutGrid size={13} />
                        <span>形を適用</span>
                      </button>
                      <button
                        type="button"
                        className="btn"
                        title="メディアを入れない空の枠としてこのレイアウトを開きます"
                        onClick={() => onApply(template, 'empty')}
                      >
                        <FolderOpen size={13} />
                        <span>空で開く</span>
                      </button>
                      <button
                        type="button"
                        className="btn"
                        title="現在の窓の形でこのテンプレートを上書きします"
                        onClick={() => onOverwrite(template)}
                      >
                        <Save size={13} />
                        <span>上書き</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger"
                        title="削除"
                        onClick={() => onDelete(template.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
