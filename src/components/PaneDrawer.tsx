import {
  ArrowDown,
  ArrowUp,
  CopyCheck,
  RotateCcw,
  Trash2,
  X
} from 'lucide-react';
import {
  MAX_FADE_MS,
  MAX_INTERVAL_SEC,
  MIN_FADE_MS,
  MIN_INTERVAL_SEC
} from '../shared/constants';
import type { SlideshowSettingsPatch } from '../shared/layout';
import { clampNumber, normalizeRotation } from '../shared/transform';
import type { MediaRotation, PaneState, VideoLoopRange } from '../shared/types';
import { MIN_LOOP_SPAN_SEC, roundTimeSec } from '../shared/videoLoop';

interface PaneDrawerProps {
  pane: PaneState;
  onClose: () => void;
  onUpdatePane: (patch: Partial<PaneState>) => void;
  onApplySlideshowToAll: (patch: SlideshowSettingsPatch) => void;
  onSelectIndex: (index: number) => void;
  onMoveItem: (index: number, direction: -1 | 1) => void;
  onResetItemTransform: (itemId: string) => void;
  onSetItemRotation: (itemId: string, rotation: MediaRotation) => void;
  onUpdateItemLoopRange: (itemId: string, loopRange: VideoLoopRange | undefined) => void;
  onRemoveItem: (itemId: string) => void;
  onClearItems: () => void;
}

const INTERVAL_PRESETS = [2, 5, 10, 30];
const SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const ROTATION_PRESETS: MediaRotation[] = [0, 90, 180, 270];

/**
 * 各窓の設定とプレイリストを管理するサイドドロワー
 */
export function PaneDrawer({
  pane,
  onClose,
  onUpdatePane,
  onApplySlideshowToAll,
  onSelectIndex,
  onMoveItem,
  onResetItemTransform,
  onSetItemRotation,
  onUpdateItemLoopRange,
  onRemoveItem,
  onClearItems
}: PaneDrawerProps) {
  const currentItem = pane.items[pane.currentIndex];
  const currentRotation = currentItem ? normalizeRotation(currentItem.transform.rotation) : 0;
  const currentLoop = currentItem?.loopRange;
  const hasCurrentLoopPoints = Boolean(
    currentLoop && (currentLoop.startSec !== null || currentLoop.endSec !== null)
  );

  const updateLoopField = (field: 'startSec' | 'endSec', rawValue: string) => {
    if (!currentItem) return;
    const trimmed = rawValue.trim();
    const parsed =
      trimmed === ''
        ? null
        : Number.isFinite(Number(trimmed)) && Number(trimmed) >= 0
          ? roundTimeSec(Number(trimmed))
          : undefined;
    if (parsed === undefined) return;

    let startSec = field === 'startSec' ? parsed : (currentLoop?.startSec ?? null);
    let endSec = field === 'endSec' ? parsed : (currentLoop?.endSec ?? null);

    if (startSec === null && endSec === null) {
      onUpdateItemLoopRange(currentItem.id, undefined);
      return;
    }

    if (startSec !== null && endSec !== null && startSec > endSec) {
      const tmp = startSec;
      startSec = endSec;
      endSec = tmp;
    }

    const canEnable =
      startSec === null || endSec === null || endSec - startSec >= MIN_LOOP_SPAN_SEC;
    onUpdateItemLoopRange(currentItem.id, {
      startSec,
      endSec,
      enabled: canEnable ? (currentLoop?.enabled ?? false) : false
    });
  };

  return (
    <aside
      className="pane-drawer"
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <div className="drawer-header">
        <span>{pane.kind === 'image' ? '画像窓の設定・リスト' : '動画窓の設定・リスト'}</span>
        <button type="button" className="btn-icon" title="閉じる" onClick={onClose}>
          <X size={15} />
        </button>
      </div>

      <div className="drawer-body">
        {pane.kind === 'image' ? (
          <div className="drawer-section">
            <div className="drawer-section-title">スライドショー設定（この窓個別）</div>

            <div className="field-row">
              <span>切り替え間隔（秒）</span>
              <input
                type="number"
                className="field-input"
                style={{ width: 84 }}
                min={MIN_INTERVAL_SEC}
                max={MAX_INTERVAL_SEC}
                step={0.5}
                value={pane.intervalSec}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) {
                    onUpdatePane({
                      intervalSec: clampNumber(val, MIN_INTERVAL_SEC, MAX_INTERVAL_SEC)
                    });
                  }
                }}
              />
            </div>

            <div className="chip-row">
              {INTERVAL_PRESETS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  className={`chip-btn ${pane.intervalSec === sec ? 'active' : ''}`}
                  onClick={() => onUpdatePane({ intervalSec: sec })}
                >
                  {sec}秒
                </button>
              ))}
            </div>

            <div className="field-row">
              <span>切り替え演出</span>
              <div className="chip-row">
                <button
                  type="button"
                  className={`chip-btn ${pane.transition === 'instant' ? 'active' : ''}`}
                  onClick={() => onUpdatePane({ transition: 'instant' })}
                >
                  即時
                </button>
                <button
                  type="button"
                  className={`chip-btn ${pane.transition === 'fade' ? 'active' : ''}`}
                  onClick={() => onUpdatePane({ transition: 'fade' })}
                >
                  フェード
                </button>
              </div>
            </div>

            {pane.transition === 'fade' && (
              <div className="field-row">
                <span>フェード時間（ms）</span>
                <input
                  type="number"
                  className="field-input"
                  style={{ width: 84 }}
                  min={MIN_FADE_MS}
                  max={MAX_FADE_MS}
                  step={50}
                  value={pane.fadeDurationMs}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      onUpdatePane({
                        fadeDurationMs: clampNumber(val, MIN_FADE_MS, MAX_FADE_MS)
                      });
                    }
                  }}
                />
              </div>
            )}

            <button
              type="button"
              className="btn"
              style={{ width: '100%', marginTop: 2 }}
              title="この窓の間隔・演出設定をすべての画像窓へ一括適用します"
              onClick={() =>
                onApplySlideshowToAll({
                  intervalSec: pane.intervalSec,
                  transition: pane.transition,
                  fadeDurationMs: pane.fadeDurationMs
                })
              }
            >
              <CopyCheck size={13} />
              <span>この設定を全画像窓に適用</span>
            </button>
          </div>
        ) : (
          <div className="drawer-section">
            <div className="drawer-section-title">動画再生設定</div>

            <div className="field-row">
              <span>リストをループ再生</span>
              <button
                type="button"
                className={`chip-btn ${pane.loopList ? 'active' : ''}`}
                onClick={() => onUpdatePane({ loopList: !pane.loopList })}
              >
                {pane.loopList ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="field-row">
              <span>再生速度</span>
              <div className="chip-row">
                {SPEED_PRESETS.map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    className={`chip-btn ${pane.playbackRate === rate ? 'active' : ''}`}
                    onClick={() => onUpdatePane({ playbackRate: rate })}
                  >
                    {rate}x
                  </button>
                ))}
              </div>
            </div>

            {currentItem && (
              <div className="drawer-subsection">
                <div className="field-row">
                  <div className="drawer-section-title">A-Bループ（この動画個別）</div>
                  <div className="chip-row">
                    <button
                      type="button"
                      className={`chip-btn ${currentLoop?.enabled ? 'active' : ''}`}
                      disabled={!hasCurrentLoopPoints}
                      onClick={() =>
                        onUpdateItemLoopRange(
                          currentItem.id,
                          currentLoop
                            ? { ...currentLoop, enabled: !currentLoop.enabled }
                            : undefined
                        )
                      }
                    >
                      {currentLoop?.enabled ? 'ON' : 'OFF'}
                    </button>
                    {hasCurrentLoopPoints && (
                      <button
                        type="button"
                        className="chip-btn"
                        onClick={() => onUpdateItemLoopRange(currentItem.id, undefined)}
                      >
                        クリア
                      </button>
                    )}
                  </div>
                </div>

                <div className="field-row">
                  <span>A点（開始秒）</span>
                  <input
                    type="number"
                    className="field-input"
                    style={{ width: 92 }}
                    min={0}
                    step={0.1}
                    placeholder="0.0"
                    value={currentLoop?.startSec ?? ''}
                    onChange={(e) => updateLoopField('startSec', e.target.value)}
                  />
                </div>

                <div className="field-row">
                  <span>B点（終了秒）</span>
                  <input
                    type="number"
                    className="field-input"
                    style={{ width: 92 }}
                    min={0}
                    step={0.1}
                    placeholder="末尾"
                    value={currentLoop?.endSec ?? ''}
                    onChange={(e) => updateLoopField('endSec', e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {currentItem && (
          <div className="drawer-section">
            <div className="drawer-section-title">表示の回転（このメディア個別）</div>
            <div className="chip-row">
              {ROTATION_PRESETS.map((deg) => (
                <button
                  key={deg}
                  type="button"
                  className={`chip-btn ${currentRotation === deg ? 'active' : ''}`}
                  onClick={() => onSetItemRotation(currentItem.id, deg)}
                >
                  {deg}°
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="drawer-section" style={{ borderBottom: 'none' }}>
          <div className="field-row">
            <div className="drawer-section-title">
              登録メディア（{pane.items.length}件）
            </div>
            {pane.items.length > 0 && (
              <button
                type="button"
                className="btn btn-danger"
                style={{ height: 26 }}
                onClick={onClearItems}
              >
                全クリア
              </button>
            )}
          </div>

          {pane.items.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
              まだメディアが登録されていません。
            </div>
          ) : (
            <div className="playlist-items">
              {pane.items.map((item, idx) => {
                const itemRotation = normalizeRotation(item.transform.rotation);
                const isZoomOrPanModified =
                  item.transform.scale !== 1 ||
                  item.transform.panX !== 0 ||
                  item.transform.panY !== 0;
                const isModified = isZoomOrPanModified || itemRotation !== 0;

                return (
                  <div
                    key={item.id}
                    className={`playlist-item ${idx === pane.currentIndex ? 'current' : ''}`}
                  >
                    <button
                      type="button"
                      className="playlist-item-name"
                      title={item.fileName}
                      onClick={() => onSelectIndex(idx)}
                    >
                      {idx + 1}. {item.fileName}
                    </button>

                    {item.loopRange?.enabled &&
                      (item.loopRange.startSec !== null || item.loopRange.endSec !== null) && (
                        <span className="playlist-ab-tag" title="A-Bループ設定あり">
                          A-B
                        </span>
                      )}

                    {itemRotation !== 0 && (
                      <span className="playlist-zoom-tag" title="このメディア個別の回転角度">
                        {itemRotation}°
                      </span>
                    )}

                    {isZoomOrPanModified && (
                      <span className="playlist-zoom-tag" title="このメディア個別の拡大率">
                        {Math.round(item.transform.scale * 100)}%
                      </span>
                    )}

                    {isModified && (
                      <button
                        type="button"
                        className="btn-icon playlist-action-btn"
                        title="このメディアのズーム・位置・回転をリセット"
                        onClick={() => onResetItemTransform(item.id)}
                      >
                        <RotateCcw size={12} />
                      </button>
                    )}

                    <button
                      type="button"
                      className="btn-icon playlist-action-btn"
                      title="上へ移動"
                      disabled={idx === 0}
                      onClick={() => onMoveItem(idx, -1)}
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      type="button"
                      className="btn-icon playlist-action-btn"
                      title="下へ移動"
                      disabled={idx === pane.items.length - 1}
                      onClick={() => onMoveItem(idx, 1)}
                    >
                      <ArrowDown size={12} />
                    </button>
                    <button
                      type="button"
                      className="btn-icon playlist-action-btn"
                      title="リストから削除"
                      onClick={() => onRemoveItem(item.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
