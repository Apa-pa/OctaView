import {
  Download,
  FolderInput,
  HardDrive,
  KeyRound,
  Lock,
  Save,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { PASSCODE_LENGTH } from '../shared/constants';
import type { PresetListItem, StorageSummary } from '../shared/types';

interface ActionResult {
  ok: boolean;
  error?: string;
}

interface PresetModalProps {
  presets: PresetListItem[];
  storageSummary: StorageSummary | null;
  onClose: () => void;
  onSaveNew: (name: string, passcode?: string) => Promise<ActionResult>;
  onOverwrite: (preset: PresetListItem, currentPasscode?: string) => Promise<ActionResult>;
  onLoad: (preset: PresetListItem, passcode?: string) => Promise<ActionResult>;
  onDelete: (preset: PresetListItem) => Promise<ActionResult>;
  onExport: (preset: PresetListItem, passcode?: string) => Promise<ActionResult>;
  onImport: () => Promise<void>;
  onUpdatePasscode: (
    id: string,
    currentPasscode: string | undefined,
    newPasscode: string | null
  ) => Promise<ActionResult>;
}

type VerifyActionKind = 'load' | 'overwrite' | 'export';

type PasscodeDialogState =
  | {
      mode: 'verify';
      preset: PresetListItem;
      action: VerifyActionKind;
    }
  | {
      mode: 'set';
      preset: PresetListItem;
    }
  | {
      mode: 'manage';
      preset: PresetListItem;
    }
  | {
      mode: 'confirm-delete';
      preset: PresetListItem;
    };

const VERIFY_ACTION_LABELS: Record<VerifyActionKind, string> = {
  load: '適用',
  overwrite: '上書き保存',
  export: 'JSON書き出し'
};

/** 入力値を半角数字4桁までに制限する */
function sanitizePasscodeInput(value: string): string {
  return value.replace(/\D/g, '').slice(0, PASSCODE_LENGTH);
}

/** バイト数を読みやすい単位へ整形する */
function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * 名前付きプリセットの保存・読み込み・削除・JSON入出力・4桁パスコード保護モーダル
 */
export function PresetModal({
  presets,
  storageSummary,
  onClose,
  onSaveNew,
  onOverwrite,
  onLoad,
  onDelete,
  onExport,
  onImport,
  onUpdatePasscode
}: PresetModalProps) {
  const [nameInput, setNameInput] = useState('');
  const [passcodeInput, setPasscodeInput] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // パスコード用サブダイアログ状態
  const [dialog, setDialog] = useState<PasscodeDialogState | null>(null);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [isSubmittingDialog, setIsSubmittingDialog] = useState(false);

  const currentPinRef = useRef<HTMLInputElement | null>(null);
  const newPinRef = useRef<HTMLInputElement | null>(null);

  const resetDialogFields = () => {
    setCurrentPin('');
    setNewPin('');
    setConfirmPin('');
    setDialogError(null);
  };

  const openVerifyDialog = (preset: PresetListItem, action: VerifyActionKind) => {
    resetDialogFields();
    setDialog({ mode: 'verify', preset, action });
  };

  const openPasscodeConfigDialog = (preset: PresetListItem) => {
    resetDialogFields();
    if (preset.hasPasscode) {
      setDialog({ mode: 'manage', preset });
    } else {
      setDialog({ mode: 'set', preset });
    }
  };

  const handleRequestDelete = async (preset: PresetListItem) => {
    if (preset.hasPasscode) {
      resetDialogFields();
      setDialog({ mode: 'confirm-delete', preset });
      return;
    }
    const res = await onDelete(preset);
    if (!res.ok && res.error) setSaveError(res.error);
  };

  const closeDialog = () => {
    if (isSubmittingDialog) return;
    setDialog(null);
    resetDialogFields();
  };

  // サブダイアログ表示中は Escape キーでサブダイアログのみ閉じる
  useEffect(() => {
    if (!dialog) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeDialog();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [dialog, isSubmittingDialog]);

  const handleSave = async () => {
    const trimmed = nameInput.trim();
    if (!trimmed || isSaving) return;
    if (passcodeInput.length > 0 && passcodeInput.length !== PASSCODE_LENGTH) {
      setSaveError('パスコードを設定する場合は4桁の数字を入力してください。');
      return;
    }

    setSaveError(null);
    setIsSaving(true);
    try {
      const res = await onSaveNew(trimmed, passcodeInput || undefined);
      if (res.ok) {
        setNameInput('');
        setPasscodeInput('');
      } else {
        setSaveError(res.error ?? '保存に失敗しました。');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const runDirectOrVerify = async (preset: PresetListItem, action: VerifyActionKind) => {
    if (preset.hasPasscode) {
      openVerifyDialog(preset, action);
      return;
    }
    if (action === 'load') {
      const res = await onLoad(preset);
      if (!res.ok && res.error) setSaveError(res.error);
    } else if (action === 'overwrite') {
      const res = await onOverwrite(preset);
      if (!res.ok && res.error) setSaveError(res.error);
    } else if (action === 'export') {
      const res = await onExport(preset);
      if (!res.ok && res.error) setSaveError(res.error);
    }
  };

  const handleSubmitVerify = async () => {
    if (!dialog || dialog.mode !== 'verify' || isSubmittingDialog) return;
    if (currentPin.length !== PASSCODE_LENGTH) {
      setDialogError('4桁の数字を入力してください。');
      currentPinRef.current?.focus();
      return;
    }

    setDialogError(null);
    setIsSubmittingDialog(true);
    try {
      let res: ActionResult;
      if (dialog.action === 'load') {
        res = await onLoad(dialog.preset, currentPin);
      } else if (dialog.action === 'overwrite') {
        res = await onOverwrite(dialog.preset, currentPin);
      } else {
        res = await onExport(dialog.preset, currentPin);
      }

      if (res.ok) {
        setDialog(null);
        resetDialogFields();
      } else {
        setDialogError(res.error ?? 'パスコードが正しくありません。');
        setCurrentPin('');
        currentPinRef.current?.focus();
      }
    } finally {
      setIsSubmittingDialog(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!dialog || dialog.mode !== 'confirm-delete' || isSubmittingDialog) return;
    setDialogError(null);
    setIsSubmittingDialog(true);
    try {
      const res = await onDelete(dialog.preset);
      if (res.ok) {
        setDialog(null);
        resetDialogFields();
      } else {
        setDialogError(res.error ?? 'プリセットの削除に失敗しました。');
      }
    } finally {
      setIsSubmittingDialog(false);
    }
  };

  const handleSubmitSetPasscode = async () => {
    if (!dialog || dialog.mode !== 'set' || isSubmittingDialog) return;
    if (newPin.length !== PASSCODE_LENGTH) {
      setDialogError('新しいパスコードは4桁の数字で入力してください。');
      newPinRef.current?.focus();
      return;
    }
    if (newPin !== confirmPin) {
      setDialogError('確認用のパスコードが一致しません。');
      setConfirmPin('');
      return;
    }

    setDialogError(null);
    setIsSubmittingDialog(true);
    try {
      const res = await onUpdatePasscode(dialog.preset.id, undefined, newPin);
      if (res.ok) {
        setDialog(null);
        resetDialogFields();
      } else {
        setDialogError(res.error ?? 'パスコードの設定に失敗しました。');
      }
    } finally {
      setIsSubmittingDialog(false);
    }
  };

  const handleSubmitChangePasscode = async () => {
    if (!dialog || dialog.mode !== 'manage' || isSubmittingDialog) return;
    if (currentPin.length !== PASSCODE_LENGTH) {
      setDialogError('現在のパスコード（4桁）を入力してください。');
      currentPinRef.current?.focus();
      return;
    }
    if (newPin.length !== PASSCODE_LENGTH) {
      setDialogError('新しいパスコードは4桁の数字で入力してください。');
      newPinRef.current?.focus();
      return;
    }
    if (newPin !== confirmPin) {
      setDialogError('確認用の新しいパスコードが一致しません。');
      setConfirmPin('');
      return;
    }

    setDialogError(null);
    setIsSubmittingDialog(true);
    try {
      const res = await onUpdatePasscode(dialog.preset.id, currentPin, newPin);
      if (res.ok) {
        setDialog(null);
        resetDialogFields();
      } else {
        setDialogError(res.error ?? 'パスコードの変更に失敗しました。');
        setCurrentPin('');
        currentPinRef.current?.focus();
      }
    } finally {
      setIsSubmittingDialog(false);
    }
  };

  const handleSubmitClearPasscode = async () => {
    if (!dialog || dialog.mode !== 'manage' || isSubmittingDialog) return;
    if (currentPin.length !== PASSCODE_LENGTH) {
      setDialogError('解除するには現在のパスコード（4桁）を入力してください。');
      currentPinRef.current?.focus();
      return;
    }

    setDialogError(null);
    setIsSubmittingDialog(true);
    try {
      const res = await onUpdatePasscode(dialog.preset.id, currentPin, null);
      if (res.ok) {
        setDialog(null);
        resetDialogFields();
      } else {
        setDialogError(res.error ?? 'パスコードの解除に失敗しました。');
        setCurrentPin('');
        currentPinRef.current?.focus();
      }
    } finally {
      setIsSubmittingDialog(false);
    }
  };

  const isPasscodePartial = passcodeInput.length > 0 && passcodeInput.length !== PASSCODE_LENGTH;
  const isPasscodeValid = passcodeInput.length === PASSCODE_LENGTH;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>プリセット（レイアウト＋メディア込み）</span>
          <button type="button" className="btn-icon" title="閉じる" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="modal-hint">
            <span>
              メディアはこの端末のブラウザ内（IndexedDB）に保存されます。外部サーバーへの送信は行いません。
            </span>
            {storageSummary && (
              <span className="storage-summary-chip">
                <HardDrive size={12} />
                <span>
                  保存メディア {storageSummary.mediaBlobCount}件 ・{' '}
                  {formatBytes(storageSummary.totalBytes)}
                </span>
              </span>
            )}
          </div>

          <div className="preset-save-box">
            <div className="preset-save-row">
              <input
                type="text"
                className="field-input"
                placeholder="新しいプリセット名（例：お気に入り4分割）"
                value={nameInput}
                onChange={(e) => {
                  setNameInput(e.target.value);
                  if (saveError) setSaveError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSave();
                }}
              />
              <button
                type="button"
                className="btn btn-primary"
                disabled={!nameInput.trim() || isPasscodePartial || isSaving}
                onClick={() => void handleSave()}
              >
                <Save size={14} />
                <span>保存</span>
              </button>
              <button
                type="button"
                className="btn"
                title="JSONファイルから読み込み"
                onClick={() => void onImport()}
              >
                <Upload size={14} />
                <span>読込</span>
              </button>
            </div>

            <div className="preset-passcode-row">
              <label className="passcode-inline-label" htmlFor="new-preset-passcode">
                <Lock size={13} />
                <span>4桁パスコード（任意）</span>
              </label>
              <input
                id="new-preset-passcode"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={PASSCODE_LENGTH}
                className="field-input passcode-inline-input"
                placeholder="例: 1234"
                value={passcodeInput}
                onChange={(e) => {
                  setPasscodeInput(sanitizePasscodeInput(e.target.value));
                  if (saveError) setSaveError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSave();
                }}
              />
              <span
                className={`passcode-hint ${
                  isPasscodePartial ? 'is-error' : isPasscodeValid ? 'is-valid' : ''
                }`}
              >
                {passcodeInput.length === 0
                  ? '未入力でロックなし'
                  : isPasscodeValid
                    ? '4桁パスコード保護で保存'
                    : '4桁の数字で入力してください'}
              </span>
            </div>

            {saveError && <div className="passcode-error">{saveError}</div>}
          </div>

          {presets.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', padding: '16px 0', textAlign: 'center' }}>
              保存されたプリセットはまだありません。
            </div>
          ) : (
            <div className="preset-list">
              {presets.map((preset) => {
                const dateLabel = new Date(preset.updatedAt).toLocaleString('ja-JP');
                return (
                  <div key={preset.id} className="preset-row">
                    <div className="preset-meta">
                      <div className="preset-name-row">
                        {preset.hasPasscode && (
                          <span className="passcode-badge" title="4桁パスコードで保護中">
                            <Lock size={11} />
                            <span>保護中</span>
                          </span>
                        )}
                        <div className="preset-name">{preset.name}</div>
                      </div>
                      <div className="preset-sub">
                        {preset.hasPasscode
                          ? `パスコード保護中 ・ 更新: ${dateLabel}`
                          : `窓 ${preset.paneCount ?? 0}個（動画窓 ${preset.videoPaneCount ?? 0}） ・ 画像 ${preset.imageMediaCount ?? 0}枚 / 動画 ${preset.videoMediaCount ?? 0}本${preset.overlayCount && preset.overlayCount > 0 ? ` ・ ワイプ ${preset.overlayCount}個` : ''} ・ 更新: ${dateLabel}`}
                      </div>
                    </div>

                    <div className="preset-actions">
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => void runDirectOrVerify(preset, 'load')}
                      >
                        <FolderInput size={13} />
                        <span>適用</span>
                      </button>
                      <button
                        type="button"
                        className="btn"
                        title="現在のレイアウトとメディアでこのプリセットを上書き"
                        onClick={() => void runDirectOrVerify(preset, 'overwrite')}
                      >
                        <Save size={13} />
                        <span>上書き</span>
                      </button>
                      <button
                        type="button"
                        className={`btn ${preset.hasPasscode ? 'btn-passcode-active' : ''}`}
                        title={
                          preset.hasPasscode
                            ? 'パスコードの変更・解除'
                            : '4桁パスコードを設定'
                        }
                        onClick={() => openPasscodeConfigDialog(preset)}
                      >
                        <KeyRound size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn"
                        title="JSONファイルへ書き出し"
                        onClick={() => void runDirectOrVerify(preset, 'export')}
                      >
                        <Download size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger"
                        title={
                          preset.hasPasscode
                            ? 'パスコードなしで削除（確認あり）'
                            : '削除'
                        }
                        onClick={() => void handleRequestDelete(preset)}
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

        {dialog && (
          <div className="passcode-dialog-backdrop" onClick={closeDialog}>
            <div className="passcode-dialog-card" onClick={(e) => e.stopPropagation()}>
              <div className="passcode-dialog-header">
                <div className="passcode-dialog-title">
                  {dialog.mode === 'confirm-delete' ? <Trash2 size={15} /> : <Lock size={15} />}
                  <span>
                    {dialog.mode === 'verify' &&
                      `パスコード認証（${VERIFY_ACTION_LABELS[dialog.action]}）`}
                    {dialog.mode === 'set' && '4桁パスコードを設定'}
                    {dialog.mode === 'manage' && 'パスコードの変更・解除'}
                    {dialog.mode === 'confirm-delete' && '保護中プリセットの削除'}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-icon"
                  title="キャンセル"
                  disabled={isSubmittingDialog}
                  onClick={closeDialog}
                >
                  <X size={15} />
                </button>
              </div>

              <div className="passcode-dialog-target">対象プリセット: {dialog.preset.name}</div>

              {dialog.mode === 'verify' && (
                <div className="passcode-dialog-body">
                  <div className="passcode-field-group">
                    <label htmlFor="verify-passcode-input">4桁のパスコードを入力</label>
                    <input
                      ref={currentPinRef}
                      id="verify-passcode-input"
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      autoFocus
                      maxLength={PASSCODE_LENGTH}
                      className="field-input passcode-pin-input"
                      placeholder="••••"
                      value={currentPin}
                      onChange={(e) => {
                        setCurrentPin(sanitizePasscodeInput(e.target.value));
                        if (dialogError) setDialogError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleSubmitVerify();
                      }}
                    />
                  </div>
                  {dialogError && <div className="passcode-error">{dialogError}</div>}
                  <div className="passcode-dialog-actions">
                    <button
                      type="button"
                      className="btn"
                      disabled={isSubmittingDialog}
                      onClick={closeDialog}
                    >
                      キャンセル
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={currentPin.length !== PASSCODE_LENGTH || isSubmittingDialog}
                      onClick={() => void handleSubmitVerify()}
                    >
                      {VERIFY_ACTION_LABELS[dialog.action]}を実行
                    </button>
                  </div>
                </div>
              )}

              {dialog.mode === 'confirm-delete' && (
                <div className="passcode-dialog-body">
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    パスコードを忘れた場合でも、このままプリセットを削除できます。削除したプリセットは元に戻せません。
                  </div>
                  {dialogError && <div className="passcode-error">{dialogError}</div>}
                  <div className="passcode-dialog-actions">
                    <button
                      type="button"
                      className="btn"
                      disabled={isSubmittingDialog}
                      onClick={closeDialog}
                    >
                      キャンセル
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={isSubmittingDialog}
                      onClick={() => void handleConfirmDelete()}
                    >
                      <Trash2 size={14} />
                      <span>パスなしで削除</span>
                    </button>
                  </div>
                </div>
              )}

              {dialog.mode === 'set' && (
                <div className="passcode-dialog-body">
                  <div className="passcode-field-group">
                    <label htmlFor="set-new-passcode">新しい4桁パスコード</label>
                    <input
                      ref={newPinRef}
                      id="set-new-passcode"
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      autoFocus
                      maxLength={PASSCODE_LENGTH}
                      className="field-input passcode-pin-input"
                      placeholder="••••"
                      value={newPin}
                      onChange={(e) => {
                        setNewPin(sanitizePasscodeInput(e.target.value));
                        if (dialogError) setDialogError(null);
                      }}
                    />
                  </div>
                  <div className="passcode-field-group">
                    <label htmlFor="set-confirm-passcode">確認のため再入力</label>
                    <input
                      id="set-confirm-passcode"
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={PASSCODE_LENGTH}
                      className="field-input passcode-pin-input"
                      placeholder="••••"
                      value={confirmPin}
                      onChange={(e) => {
                        setConfirmPin(sanitizePasscodeInput(e.target.value));
                        if (dialogError) setDialogError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleSubmitSetPasscode();
                      }}
                    />
                  </div>
                  {dialogError && <div className="passcode-error">{dialogError}</div>}
                  <div className="passcode-dialog-actions">
                    <button
                      type="button"
                      className="btn"
                      disabled={isSubmittingDialog}
                      onClick={closeDialog}
                    >
                      キャンセル
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={
                        newPin.length !== PASSCODE_LENGTH ||
                        confirmPin.length !== PASSCODE_LENGTH ||
                        isSubmittingDialog
                      }
                      onClick={() => void handleSubmitSetPasscode()}
                    >
                      <ShieldCheck size={14} />
                      <span>パスコードを設定</span>
                    </button>
                  </div>
                </div>
              )}

              {dialog.mode === 'manage' && (
                <div className="passcode-dialog-body">
                  <div className="passcode-field-group">
                    <label htmlFor="manage-current-passcode">現在のパスコード（4桁）</label>
                    <input
                      ref={currentPinRef}
                      id="manage-current-passcode"
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      autoFocus
                      maxLength={PASSCODE_LENGTH}
                      className="field-input passcode-pin-input"
                      placeholder="••••"
                      value={currentPin}
                      onChange={(e) => {
                        setCurrentPin(sanitizePasscodeInput(e.target.value));
                        if (dialogError) setDialogError(null);
                      }}
                    />
                  </div>

                  <div className="passcode-divider-label">変更する場合のみ入力</div>

                  <div className="passcode-field-group">
                    <label htmlFor="manage-new-passcode">新しいパスコード（4桁）</label>
                    <input
                      ref={newPinRef}
                      id="manage-new-passcode"
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={PASSCODE_LENGTH}
                      className="field-input passcode-pin-input"
                      placeholder="••••"
                      value={newPin}
                      onChange={(e) => {
                        setNewPin(sanitizePasscodeInput(e.target.value));
                        if (dialogError) setDialogError(null);
                      }}
                    />
                  </div>
                  <div className="passcode-field-group">
                    <label htmlFor="manage-confirm-passcode">新しいパスコード（確認）</label>
                    <input
                      id="manage-confirm-passcode"
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={PASSCODE_LENGTH}
                      className="field-input passcode-pin-input"
                      placeholder="••••"
                      value={confirmPin}
                      onChange={(e) => {
                        setConfirmPin(sanitizePasscodeInput(e.target.value));
                        if (dialogError) setDialogError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleSubmitChangePasscode();
                      }}
                    />
                  </div>

                  {dialogError && <div className="passcode-error">{dialogError}</div>}

                  <div className="passcode-dialog-actions spread">
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={currentPin.length !== PASSCODE_LENGTH || isSubmittingDialog}
                      onClick={() => void handleSubmitClearPasscode()}
                    >
                      <ShieldOff size={14} />
                      <span>パスコードを解除</span>
                    </button>
                    <div className="passcode-dialog-actions-right">
                      <button
                        type="button"
                        className="btn"
                        disabled={isSubmittingDialog}
                        onClick={closeDialog}
                      >
                        キャンセル
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={
                          currentPin.length !== PASSCODE_LENGTH ||
                          newPin.length !== PASSCODE_LENGTH ||
                          confirmPin.length !== PASSCODE_LENGTH ||
                          isSubmittingDialog
                        }
                        onClick={() => void handleSubmitChangePasscode()}
                      >
                        <ShieldCheck size={14} />
                        <span>変更を保存</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
