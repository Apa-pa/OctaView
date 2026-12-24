import { Check, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  DEFAULT_FADE_MS,
  DEFAULT_INTERVAL_SEC,
  DEFAULT_TRANSITION,
  MAX_FADE_MS,
  MAX_INTERVAL_SEC,
  MIN_FADE_MS,
  MIN_INTERVAL_SEC
} from '../shared/constants';
import type { SlideshowSettingsPatch } from '../shared/layout';
import { clampNumber } from '../shared/transform';
import type { PaneState, TransitionMode } from '../shared/types';

interface BulkSlideshowModalProps {
  imagePanes: PaneState[];
  initialPane?: PaneState;
  onClose: () => void;
  onApply: (patch: SlideshowSettingsPatch) => void;
}

const INTERVAL_PRESETS = [1, 2, 3, 5, 10, 30];
const FADE_PRESETS = [200, 400, 600, 1000];

/**
 * 全画像窓のスライドショー切り替え設定（間隔・演出・フェード時間）を一括編集するモーダル
 */
export function BulkSlideshowModal({
  imagePanes,
  initialPane,
  onClose,
  onApply
}: BulkSlideshowModalProps) {
  const seedPane = initialPane ?? imagePanes[0];

  const [applyInterval, setApplyInterval] = useState(true);
  const [intervalSec, setIntervalSec] = useState(
    seedPane?.intervalSec ?? DEFAULT_INTERVAL_SEC
  );

  const [applyTransition, setApplyTransition] = useState(true);
  const [transition, setTransition] = useState<TransitionMode>(
    seedPane?.transition ?? DEFAULT_TRANSITION
  );
  const [fadeDurationMs, setFadeDurationMs] = useState(
    seedPane?.fadeDurationMs ?? DEFAULT_FADE_MS
  );

  const hasMixedInterval =
    imagePanes.length > 1 &&
    new Set(imagePanes.map((p) => p.intervalSec)).size > 1;
  const hasMixedTransition =
    imagePanes.length > 1 &&
    new Set(imagePanes.map((p) => `${p.transition}:${p.fadeDurationMs}`)).size > 1;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose]);

  const handleSubmit = () => {
    if (imagePanes.length === 0 || (!applyInterval && !applyTransition)) return;
    const patch: SlideshowSettingsPatch = {};
    if (applyInterval) {
      patch.intervalSec = clampNumber(intervalSec, MIN_INTERVAL_SEC, MAX_INTERVAL_SEC);
    }
    if (applyTransition) {
      patch.transition = transition;
      if (transition === 'fade') {
        patch.fadeDurationMs = clampNumber(fadeDurationMs, MIN_FADE_MS, MAX_FADE_MS);
      }
    }
    onApply(patch);
  };

  const canApply = imagePanes.length > 0 && (applyInterval || applyTransition);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <SlidersHorizontal size={16} />
            <span>全画像窓の切り替え設定（一括編集）</span>
          </div>
          <button type="button" className="btn-icon" title="閉じる" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="modal-hint">
            {imagePanes.length > 0 ? (
              <span>
                現在の画像窓 <strong>{imagePanes.length}個</strong> の切り替え設定を一括で変更します（チェックを外した項目は各窓の個別設定を維持します）。
              </span>
            ) : (
              <span>現在、画像窓がありません。画像窓を追加してから適用してください。</span>
            )}
          </div>

          <div className={`bulk-section ${!applyInterval ? 'is-muted' : ''}`}>
            <div className="bulk-check-row">
              <label className="bulk-check-label">
                <input
                  type="checkbox"
                  checked={applyInterval}
                  onChange={(e) => setApplyInterval(e.target.checked)}
                />
                <span>切り替え間隔（秒）を一括変更</span>
              </label>
              {hasMixedInterval && (
                <span className="bulk-mixed-tag">現在: 窓ごとに個別設定あり</span>
              )}
            </div>

            <div className="field-row">
              <span>間隔（秒）</span>
              <input
                type="number"
                className="field-input"
                style={{ width: 92 }}
                min={MIN_INTERVAL_SEC}
                max={MAX_INTERVAL_SEC}
                step={0.5}
                disabled={!applyInterval}
                value={intervalSec}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) {
                    setIntervalSec(clampNumber(val, MIN_INTERVAL_SEC, MAX_INTERVAL_SEC));
                  }
                }}
              />
            </div>

            <div className="chip-row">
              {INTERVAL_PRESETS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  disabled={!applyInterval}
                  className={`chip-btn ${intervalSec === sec ? 'active' : ''}`}
                  onClick={() => setIntervalSec(sec)}
                >
                  {sec}秒
                </button>
              ))}
            </div>
          </div>

          <div className={`bulk-section ${!applyTransition ? 'is-muted' : ''}`}>
            <div className="bulk-check-row">
              <label className="bulk-check-label">
                <input
                  type="checkbox"
                  checked={applyTransition}
                  onChange={(e) => setApplyTransition(e.target.checked)}
                />
                <span>切り替え演出を一括変更</span>
              </label>
              {hasMixedTransition && (
                <span className="bulk-mixed-tag">現在: 窓ごとに個別設定あり</span>
              )}
            </div>

            <div className="field-row">
              <span>演出モード</span>
              <div className="chip-row">
                <button
                  type="button"
                  disabled={!applyTransition}
                  className={`chip-btn ${transition === 'instant' ? 'active' : ''}`}
                  onClick={() => setTransition('instant')}
                >
                  即時
                </button>
                <button
                  type="button"
                  disabled={!applyTransition}
                  className={`chip-btn ${transition === 'fade' ? 'active' : ''}`}
                  onClick={() => setTransition('fade')}
                >
                  フェード
                </button>
              </div>
            </div>

            {transition === 'fade' && (
              <>
                <div className="field-row">
                  <span>フェード時間（ms）</span>
                  <input
                    type="number"
                    className="field-input"
                    style={{ width: 92 }}
                    min={MIN_FADE_MS}
                    max={MAX_FADE_MS}
                    step={50}
                    disabled={!applyTransition}
                    value={fadeDurationMs}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val)) {
                        setFadeDurationMs(clampNumber(val, MIN_FADE_MS, MAX_FADE_MS));
                      }
                    }}
                  />
                </div>
                <div className="chip-row">
                  {FADE_PRESETS.map((ms) => (
                    <button
                      key={ms}
                      type="button"
                      disabled={!applyTransition}
                      className={`chip-btn ${fadeDurationMs === ms ? 'active' : ''}`}
                      onClick={() => setFadeDurationMs(ms)}
                    >
                      {ms}ms
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          <div className="bulk-modal-footer">
            <button type="button" className="btn" onClick={onClose}>
              キャンセル
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canApply}
              onClick={handleSubmit}
            >
              <Check size={14} />
              <span>すべての画像窓に適用（{imagePanes.length}窓）</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
