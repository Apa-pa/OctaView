import { Eye, Minimize2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BulkSlideshowModal } from './components/BulkSlideshowModal';
import { LayoutTemplateModal } from './components/LayoutTemplateModal';
import { MediaPane } from './components/MediaPane';
import { OverlayLayer } from './components/OverlayLayer';
import { PresetModal } from './components/PresetModal';
import { SplitTree } from './components/SplitTree';
import { TopToolbar } from './components/TopToolbar';
import {
  downloadJsonFile,
  extractDroppedFiles,
  pickJsonFileText,
  pickMediaFiles,
  pickMediaFolder,
  pickSingleImageFile
} from './services/filePicker';
import {
  getIsFullscreen,
  isIosDevice,
  isStandalonePwa,
  toggleDocumentFullscreen
} from './services/fullscreen';
import { clearUnusedMedia, registerMediaBlob } from './services/mediaRegistry';
import {
  deleteLayoutTemplateRecord,
  deletePresetRecord,
  getPresetForExport,
  getStorageSummary,
  importPresetFromJson,
  listLayoutTemplates,
  listPresetItems,
  loadPresetRecord,
  saveLayoutTemplateRecord,
  savePresetRecord,
  updatePresetPasscode
} from './services/storage';
import { MAX_OVERLAYS } from './shared/constants';
import {
  applyCustomLayoutTemplate,
  applyLayoutTemplate,
  applySlideshowSettingsToAllImagePanes,
  changePaneKind,
  closePane,
  collectPaneIds,
  countVideoPanes,
  createInitialWorkspace,
  extractLayoutBlueprint,
  generateId,
  splitPane,
  updateSplitRatio,
  type SlideshowSettingsPatch
} from './shared/layout';
import {
  addOverlayWipe,
  bringOverlayToFront,
  clampOverlayPosition,
  removeOverlayWipe,
  setAllOverlaysLocked,
  setAllOverlaysVisible,
  updateOverlayWipe,
  type OverlayWipePatch
} from './shared/overlay';
import { DEFAULT_TRANSFORM, rotateTransform } from './shared/transform';
import { isEditableKeyboardTarget, isRangeInputTarget } from './shared/videoShortcuts';
import type {
  CustomLayoutTemplateRecord,
  LayoutTemplate,
  MediaItem,
  MediaKind,
  MediaTransform,
  PaneState,
  PickedMediaFile,
  PresetListItem,
  SplitDirection,
  StorageSummary,
  TemplateApplyMode,
  VideoLoopRange,
  WorkspaceState
} from './shared/types';

interface ToastMessage {
  id: string;
  text: string;
  kind: 'info' | 'success' | 'error';
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

/**
 * 画面の向きに応じて初回起動時の分割方向を決定する
 * 縦長（スマホ等）は上下2分割、横長（PC/タブレット横）は左右2分割
 */
function createResponsiveInitialWorkspace(): WorkspaceState {
  if (typeof window !== 'undefined' && window.innerWidth < window.innerHeight) {
    return createInitialWorkspace('vertical');
  }
  return createInitialWorkspace('horizontal');
}

/**
 * アプリケーションルートコンポーネント（OctaView Web版）
 */
export function App() {
  const [workspace, setWorkspace] = useState<WorkspaceState>(() =>
    createResponsiveInitialWorkspace()
  );
  const [presets, setPresets] = useState<PresetListItem[]>([]);
  const [storageSummary, setStorageSummary] = useState<StorageSummary | null>(null);
  const [presetModalOpen, setPresetModalOpen] = useState(false);
  const [layoutTemplates, setLayoutTemplates] = useState<CustomLayoutTemplateRecord[]>([]);
  const [layoutTemplateModalOpen, setLayoutTemplateModalOpen] = useState(false);
  const [bulkSlideshowModalOpen, setBulkSlideshowModalOpen] = useState(false);
  const [theaterMode, setTheaterMode] = useState(false);
  const [nativeFullscreen, setNativeFullscreen] = useState(() => getIsFullscreen());
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
  const [installPromptEvent, setInstallPromptEvent] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const workspaceStageRef = useRef<HTMLElement | null>(null);
  const hasShownPwaHintRef = useRef(false);

  const isFullscreen = nativeFullscreen || pseudoFullscreen;
  const isImmersive = theaterMode || pseudoFullscreen;

  const pushToast = useCallback((text: string, kind: ToastMessage['kind'] = 'info') => {
    const id = generateId('toast');
    setToasts((prev) => [...prev, { id, text, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const refreshStorageSummary = useCallback(async () => {
    const summary = await getStorageSummary();
    setStorageSummary(summary);
  }, []);

  // 起動時に IndexedDB からプリセット一覧・カスタムテンプレート一覧のみ読み込む
  // （容量サマリーはプリセット画面を開いたときに遅延集計する）
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [savedPresets, savedTemplates] = await Promise.all([
          listPresetItems(),
          listLayoutTemplates()
        ]);
        if (!mounted) return;
        setPresets(savedPresets);
        setLayoutTemplates(savedTemplates);
      } catch {
        // 読み込み失敗時は初期状態のまま継続
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // ワークスペース（ペイン＋ワイプ）で参照されなくなったメディアの ObjectURL を自動解放する
  useEffect(() => {
    const activeKeys = new Set<string>();
    for (const paneId of collectPaneIds(workspace.layout)) {
      const pane = workspace.panes[paneId];
      if (!pane) continue;
      for (const item of pane.items) {
        if (item.mediaKey) {
          activeKeys.add(item.mediaKey);
        }
      }
    }
    for (const overlay of workspace.overlays) {
      if (overlay.mediaKey) {
        activeKeys.add(overlay.mediaKey);
      }
    }
    clearUnusedMedia(activeKeys);
  }, [workspace.layout, workspace.panes, workspace.overlays]);

  // フルスクリーン状態変化と PWA インストールプロンプトを監視
  useEffect(() => {
    const handleFsChange = () => {
      setNativeFullscreen(getIsFullscreen());
    };
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPromptEvent(e as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setInstallPromptEvent(null);
      pushToast('ホーム画面への追加が完了しました。', 'success');
    };

    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [pushToast]);

  const handleToggleFullscreen = useCallback(async () => {
    // アプリ内全画面モード中ならそのまま解除
    if (pseudoFullscreen) {
      setPseudoFullscreen(false);
      return;
    }

    const res = await toggleDocumentFullscreen();
    if (res.ok) {
      setNativeFullscreen(res.isFullscreen);
      return;
    }

    // フルスクリーンAPI非対応または開始失敗時はアプリ内全画面モードへフォールバック
    if (res.unsupported || res.failedToEnter) {
      setPseudoFullscreen(true);
      // すでにPWA起動中の場合は案内トーストを表示しない
      if (!isStandalonePwa() && isIosDevice() && !hasShownPwaHintRef.current) {
        hasShownPwaHintRef.current = true;
        pushToast(
          '画面を最大表示にしました。ブラウザのバーも隠すには共有メニューから「ホーム画面に追加」して起動してください。',
          'info'
        );
      }
    }
  }, [pseudoFullscreen, pushToast]);

  const handleInstallPwa = useCallback(async () => {
    if (!installPromptEvent) return;
    try {
      await installPromptEvent.prompt();
      const choice = await installPromptEvent.userChoice;
      if (choice.outcome === 'accepted') {
        setInstallPromptEvent(null);
      }
    } catch {
      // キャンセル等は無視
    }
  }, [installPromptEvent]);

  // キーボードショートカット（PC / iPad 外付けキーボード向け）
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isEditableKeyboardTarget(e.target)) {
        return;
      }

      if (e.key === 'F11') {
        e.preventDefault();
        void handleToggleFullscreen();
        return;
      }

      if (presetModalOpen || layoutTemplateModalOpen || bulkSlideshowModalOpen) {
        return;
      }

      if (e.key === 'Escape' && pseudoFullscreen) {
        e.preventDefault();
        setPseudoFullscreen(false);
        return;
      }

      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.key.toLowerCase() === 'h' || e.code === 'KeyH')
      ) {
        e.preventDefault();
        if (pseudoFullscreen) {
          setPseudoFullscreen(false);
          setTheaterMode(false);
        } else {
          setTheaterMode((v) => !v);
        }
        return;
      }

      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.key.toLowerCase() === 'r' || e.code === 'KeyR')
      ) {
        e.preventDefault();
        const deltaDeg: 90 | -90 = e.shiftKey ? -90 : 90;
        setWorkspace((prev) => {
          const active = prev.panes[prev.activePaneId];
          const currentItem = active?.items[active.currentIndex];
          if (!active || !currentItem) return prev;
          return {
            ...prev,
            panes: {
              ...prev.panes,
              [active.id]: {
                ...active,
                items: active.items.map((item) =>
                  item.id === currentItem.id
                    ? { ...item, transform: rotateTransform(item.transform, deltaDeg) }
                    : item
                )
              }
            }
          };
        });
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        setWorkspace((prev) => {
          const active = prev.panes[prev.activePaneId];
          if (!active) return prev;
          return {
            ...prev,
            panes: {
              ...prev.panes,
              [active.id]: { ...active, isPlaying: !active.isPlaying }
            }
          };
        });
        return;
      }

      if (
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight'
      ) {
        if (e.ctrlKey || e.metaKey) return;
        const activePane = workspaceRef.current.panes[workspaceRef.current.activePaneId];
        if (!activePane) return;

        // 動画窓では Alt+←/→ のみ複数動画の切り替え（通常の ←/→ は VideoStage の秒シークに任せる）
        if (activePane.kind === 'video') {
          if (!e.altKey || e.shiftKey) return;
        } else {
          if (e.altKey || isRangeInputTarget(e.target)) return;
        }

        if (activePane.items.length <= 1) return;
        e.preventDefault();
        const delta = e.key === 'ArrowRight' || e.code === 'ArrowRight' ? 1 : -1;
        setWorkspace((prev) => {
          const active = prev.panes[prev.activePaneId];
          if (!active || active.items.length <= 1) return prev;
          const nextIndex =
            (active.currentIndex + delta + active.items.length) % active.items.length;
          return {
            ...prev,
            panes: {
              ...prev.panes,
              [active.id]: { ...active, currentIndex: nextIndex }
            }
          };
        });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    bulkSlideshowModalOpen,
    handleToggleFullscreen,
    layoutTemplateModalOpen,
    presetModalOpen,
    pseudoFullscreen
  ]);

  const appendPickedFiles = useCallback(
    (paneId: string, picked: PickedMediaFile[]) => {
      if (picked.length === 0) {
        pushToast('対象形式のファイルが見つかりませんでした。', 'error');
        return;
      }

      // レジストリへ Blob を登録し ObjectURL を生成
      for (const entry of picked) {
        registerMediaBlob(entry.mediaKey, entry.file);
      }

      setWorkspace((prev) => {
        const target = prev.panes[paneId];
        if (!target) return prev;

        const existingSet = new Set(target.items.map((item) => item.mediaKey));
        const additions: MediaItem[] = [];
        for (const entry of picked) {
          if (!existingSet.has(entry.mediaKey)) {
            existingSet.add(entry.mediaKey);
            additions.push({
              id: generateId('media'),
              mediaKey: entry.mediaKey,
              fileName: entry.fileName,
              mimeType: entry.mimeType || undefined,
              fileSize: entry.fileSize,
              transform: { ...DEFAULT_TRANSFORM }
            });
          }
        }

        if (additions.length === 0) {
          return prev;
        }

        return {
          ...prev,
          panes: {
            ...prev.panes,
            [paneId]: {
              ...target,
              items: [...target.items, ...additions]
            }
          }
        };
      });

      pushToast(`${picked.length} 件のメディアを読み込みました。`, 'success');
    },
    [pushToast]
  );

  const handleSelectFiles = useCallback(
    async (paneId: string, kind: MediaKind) => {
      const files = await pickMediaFiles(kind);
      if (files.length > 0) {
        appendPickedFiles(paneId, files);
      }
    },
    [appendPickedFiles]
  );

  const handleSelectFolder = useCallback(
    async (paneId: string, kind: MediaKind) => {
      const files = await pickMediaFolder(kind);
      if (files.length > 0) {
        appendPickedFiles(paneId, files);
      }
    },
    [appendPickedFiles]
  );

  const handleSplit = useCallback(
    (paneId: string, direction: SplitDirection) => {
      const result = splitPane(workspaceRef.current, paneId, direction);
      if (!result.ok && result.reason) {
        pushToast(result.reason, 'error');
        return;
      }
      setWorkspace(result.state);
    },
    [pushToast]
  );

  const handleClosePane = useCallback(
    (paneId: string) => {
      const result = closePane(workspaceRef.current, paneId);
      if (!result.ok && result.reason) {
        pushToast(result.reason, 'error');
        return;
      }
      setWorkspace(result.state);
    },
    [pushToast]
  );

  const handleChangeKind = useCallback(
    (paneId: string, nextKind: MediaKind) => {
      const result = changePaneKind(workspaceRef.current, paneId, nextKind);
      if (!result.ok && result.reason) {
        pushToast(result.reason, 'error');
        return;
      }
      setWorkspace(result.state);
    },
    [pushToast]
  );

  const handleUpdatePane = useCallback((paneId: string, patch: Partial<PaneState>) => {
    setWorkspace((prev) => {
      const target = prev.panes[paneId];
      if (!target) return prev;
      return {
        ...prev,
        panes: {
          ...prev.panes,
          [paneId]: { ...target, ...patch }
        }
      };
    });
  }, []);

  const handleUpdateItemTransform = useCallback(
    (paneId: string, itemId: string, transform: MediaTransform) => {
      setWorkspace((prev) => {
        const target = prev.panes[paneId];
        if (!target) return prev;
        return {
          ...prev,
          panes: {
            ...prev.panes,
            [paneId]: {
              ...target,
              items: target.items.map((item) =>
                item.id === itemId ? { ...item, transform } : item
              )
            }
          }
        };
      });
    },
    []
  );

  const handleUpdateItemLoopRange = useCallback(
    (paneId: string, itemId: string, loopRange: VideoLoopRange | undefined) => {
      setWorkspace((prev) => {
        const target = prev.panes[paneId];
        if (!target) return prev;
        return {
          ...prev,
          panes: {
            ...prev.panes,
            [paneId]: {
              ...target,
              items: target.items.map((item) =>
                item.id === itemId ? { ...item, loopRange } : item
              )
            }
          }
        };
      });
    },
    []
  );

  const handleStepIndex = useCallback((paneId: string, delta: -1 | 1) => {
    setWorkspace((prev) => {
      const target = prev.panes[paneId];
      if (!target || target.items.length === 0) return prev;
      const nextIndex = (target.currentIndex + delta + target.items.length) % target.items.length;
      return {
        ...prev,
        panes: {
          ...prev.panes,
          [paneId]: { ...target, currentIndex: nextIndex }
        }
      };
    });
  }, []);

  const handleSelectIndex = useCallback((paneId: string, index: number) => {
    setWorkspace((prev) => {
      const target = prev.panes[paneId];
      if (!target || index < 0 || index >= target.items.length) return prev;
      return {
        ...prev,
        panes: {
          ...prev.panes,
          [paneId]: { ...target, currentIndex: index }
        }
      };
    });
  }, []);

  const handleMoveItem = useCallback((paneId: string, index: number, direction: -1 | 1) => {
    setWorkspace((prev) => {
      const target = prev.panes[paneId];
      if (!target) return prev;
      const nextIndex = index + direction;
      if (nextIndex < 0 || nextIndex >= target.items.length) return prev;

      const nextItems = [...target.items];
      const [moved] = nextItems.splice(index, 1);
      nextItems.splice(nextIndex, 0, moved);

      let nextCurrent = target.currentIndex;
      if (target.currentIndex === index) {
        nextCurrent = nextIndex;
      } else if (target.currentIndex === nextIndex) {
        nextCurrent = index;
      }

      return {
        ...prev,
        panes: {
          ...prev.panes,
          [paneId]: { ...target, items: nextItems, currentIndex: nextCurrent }
        }
      };
    });
  }, []);

  const handleRemoveItem = useCallback((paneId: string, itemId: string) => {
    setWorkspace((prev) => {
      const target = prev.panes[paneId];
      if (!target) return prev;
      const idx = target.items.findIndex((i) => i.id === itemId);
      if (idx < 0) return prev;

      const nextItems = target.items.filter((i) => i.id !== itemId);
      const nextCurrent =
        nextItems.length === 0
          ? 0
          : Math.min(target.currentIndex, nextItems.length - 1);

      return {
        ...prev,
        panes: {
          ...prev.panes,
          [paneId]: { ...target, items: nextItems, currentIndex: nextCurrent }
        }
      };
    });
  }, []);

  const handleClearItems = useCallback((paneId: string) => {
    setWorkspace((prev) => {
      const target = prev.panes[paneId];
      if (!target) return prev;
      return {
        ...prev,
        panes: {
          ...prev.panes,
          [paneId]: { ...target, items: [], currentIndex: 0 }
        }
      };
    });
  }, []);

  const handleApplyTemplate = useCallback((template: LayoutTemplate) => {
    setWorkspace((prev) => applyLayoutTemplate(prev, template));
  }, []);

  const handleResizeSplit = useCallback((splitId: string, ratio: number) => {
    setWorkspace((prev) => ({
      ...prev,
      layout: updateSplitRatio(prev.layout, splitId, ratio)
    }));
  }, []);

  const handleSetAllPlaying = useCallback((isPlaying: boolean) => {
    setWorkspace((prev) => {
      const nextPanes: Record<string, PaneState> = {};
      for (const [id, pane] of Object.entries(prev.panes)) {
        nextPanes[id] = { ...pane, isPlaying };
      }
      return { ...prev, panes: nextPanes };
    });
  }, []);

  const handleMuteAll = useCallback(() => {
    setWorkspace((prev) => {
      const nextPanes: Record<string, PaneState> = {};
      for (const [id, pane] of Object.entries(prev.panes)) {
        nextPanes[id] = { ...pane, muted: true };
      }
      return { ...prev, panes: nextPanes };
    });
    pushToast('すべての動画をミュートにしました。');
  }, [pushToast]);

  const handleApplySlideshowToAll = useCallback(
    (patch: SlideshowSettingsPatch, closeAfterApply = false) => {
      const result = applySlideshowSettingsToAllImagePanes(workspaceRef.current, patch);
      if (result.updatedCount === 0) {
        pushToast('対象となる画像窓がありません。', 'error');
        return;
      }
      setWorkspace(result.state);
      if (closeAfterApply) {
        setBulkSlideshowModalOpen(false);
      }
      pushToast(
        `${result.updatedCount}個の画像窓に切り替え設定を一括適用しました。`,
        'success'
      );
    },
    [pushToast]
  );

  const handleOpenPresets = async () => {
    setPresetModalOpen(true);
    await refreshStorageSummary();
  };

  const handleSaveNewPreset = async (
    name: string,
    passcode?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await savePresetRecord({
      name,
      state: workspace,
      passcode: passcode || undefined
    });
    if (!res.ok || !res.preset) {
      return { ok: false, error: res.error ?? 'プリセットの保存に失敗しました。' };
    }
    const list = await listPresetItems();
    setPresets(list);
    await refreshStorageSummary();
    pushToast(
      res.preset.hasPasscode
        ? `プリセット「${res.preset.name}」をパスコード付きで保存しました。`
        : `プリセット「${res.preset.name}」を保存しました。`,
      'success'
    );
    return { ok: true };
  };

  const handleOverwritePreset = async (
    preset: PresetListItem,
    currentPasscode?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await savePresetRecord({
      id: preset.id,
      name: preset.name,
      state: workspace,
      currentPasscode
    });
    if (!res.ok || !res.preset) {
      return { ok: false, error: res.error ?? 'プリセットの上書き保存に失敗しました。' };
    }
    const list = await listPresetItems();
    setPresets(list);
    await refreshStorageSummary();
    pushToast(`プリセット「${res.preset.name}」を上書き保存しました。`, 'success');
    return { ok: true };
  };

  const handleLoadPreset = async (
    preset: PresetListItem,
    passcode?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await loadPresetRecord(preset.id, passcode);
    if (!res.ok || !res.preset) {
      return { ok: false, error: res.error ?? 'プリセットの読み込みに失敗しました。' };
    }

    setWorkspace(res.preset.state);
    setPresetModalOpen(false);

    if (res.missingCount && res.missingCount > 0) {
      pushToast(
        `プリセット「${res.preset.name}」を適用しました（${res.missingCount}件のメディアが端末に保存されていません）。`,
        'error'
      );
      return { ok: true };
    }
    pushToast(`プリセット「${res.preset.name}」を適用しました。`, 'success');
    return { ok: true };
  };

  const handleDeletePreset = async (
    preset: PresetListItem
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await deletePresetRecord(preset.id);
    if (!res.ok || !res.presets) {
      return { ok: false, error: res.error ?? 'プリセットの削除に失敗しました。' };
    }
    setPresets(res.presets);
    await refreshStorageSummary();
    pushToast('プリセットを削除しました。');
    return { ok: true };
  };

  const handleExportPreset = async (
    preset: PresetListItem,
    passcode?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const found = await getPresetForExport(preset.id, passcode);
    if (!found.ok || !found.preset) {
      return { ok: false, error: found.error ?? '書き出しに失敗しました。' };
    }
    downloadJsonFile(found.preset.name || 'octaview-preset', found.preset);
    pushToast('プリセットをJSONファイルへ書き出しました。', 'success');
    return { ok: true };
  };

  const handleUpdatePresetPasscode = async (
    id: string,
    currentPasscode: string | undefined,
    newPasscode: string | null
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await updatePresetPasscode({
      id,
      currentPasscode,
      newPasscode
    });
    if (!res.ok || !res.presets) {
      return { ok: false, error: res.error ?? 'パスコードの更新に失敗しました。' };
    }
    setPresets(res.presets);
    if (newPasscode === null || newPasscode === '') {
      pushToast('プリセットのパスコードを解除しました。', 'success');
    } else if (currentPasscode) {
      pushToast('プリセットのパスコードを変更しました。', 'success');
    } else {
      pushToast('プリセットに4桁パスコードを設定しました。', 'success');
    }
    return { ok: true };
  };

  const handleImportPreset = async () => {
    const rawText = await pickJsonFileText();
    if (!rawText) return;
    const res = await importPresetFromJson(rawText);
    if (res.ok && res.preset) {
      const list = await listPresetItems();
      setPresets(list);
      pushToast(`プリセット「${res.preset.name}」を読み込みました。`, 'success');
    } else if (res.error) {
      pushToast(res.error, 'error');
    }
  };

  const handleSaveNewLayoutTemplate = async (name: string) => {
    const blueprint = extractLayoutBlueprint(workspace);
    const saved = await saveLayoutTemplateRecord({
      name,
      layout: blueprint.layout,
      panes: blueprint.panes
    });
    const list = await listLayoutTemplates();
    setLayoutTemplates(list);
    pushToast(`レイアウトテンプレート「${saved.name}」を保存しました。`, 'success');
  };

  const handleOverwriteLayoutTemplate = async (template: CustomLayoutTemplateRecord) => {
    const blueprint = extractLayoutBlueprint(workspace);
    const saved = await saveLayoutTemplateRecord({
      id: template.id,
      name: template.name,
      layout: blueprint.layout,
      panes: blueprint.panes
    });
    const list = await listLayoutTemplates();
    setLayoutTemplates(list);
    pushToast(`テンプレート「${saved.name}」を現在の形で上書きしました。`, 'success');
  };

  const handleApplyCustomLayoutTemplate = (
    template: CustomLayoutTemplateRecord,
    mode: TemplateApplyMode
  ) => {
    setWorkspace((prev) => applyCustomLayoutTemplate(prev, template, mode));
    setLayoutTemplateModalOpen(false);
    pushToast(
      mode === 'keep-media'
        ? `テンプレート「${template.name}」の形を適用しました。`
        : `テンプレート「${template.name}」を空の枠で開きました。`,
      'success'
    );
  };

  const handleDeleteLayoutTemplate = async (id: string) => {
    const nextList = await deleteLayoutTemplateRecord(id);
    setLayoutTemplates(nextList);
    pushToast('レイアウトテンプレートを削除しました。');
  };

  /** 起動元ペイン矩形（またはワークスペース中央）から新規ワイプの初期位置比率を算出する */
  const computeInitialOverlayPos = useCallback((anchorRect?: DOMRect): { x: number; y: number } => {
    const existingCount = workspaceRef.current.overlays.length;
    const offset = existingCount * 0.035;
    const stageRect = workspaceStageRef.current?.getBoundingClientRect();

    if (anchorRect && stageRect && stageRect.width > 0 && stageRect.height > 0) {
      const targetX = anchorRect.left + anchorRect.width * 0.72 - stageRect.left;
      const targetY = anchorRect.top + anchorRect.height * 0.72 - stageRect.top;
      return {
        x: clampOverlayPosition(targetX / stageRect.width - offset),
        y: clampOverlayPosition(targetY / stageRect.height - offset)
      };
    }

    return {
      x: clampOverlayPosition(0.5 + offset),
      y: clampOverlayPosition(0.5 + offset)
    };
  }, []);

  const addOverlayFromMedia = useCallback(
    (
      media: {
        mediaKey: string;
        fileName: string;
        mimeType?: string;
        fileSize?: number;
      },
      anchorRect?: DOMRect,
      transform?: MediaTransform,
      sourceLabel?: string
    ) => {
      const pos = computeInitialOverlayPos(anchorRect);
      const result = addOverlayWipe(workspaceRef.current, {
        mediaKey: media.mediaKey,
        fileName: media.fileName,
        mimeType: media.mimeType,
        fileSize: media.fileSize,
        shape: 'circle',
        x: pos.x,
        y: pos.y,
        transform: transform ? { ...transform } : { ...DEFAULT_TRANSFORM }
      });
      if (!result.ok) {
        pushToast(result.reason ?? `ワイプは最大 ${MAX_OVERLAYS} 個までです。`, 'error');
        return;
      }
      setWorkspace(result.state);
      pushToast(
        sourceLabel
          ? `${sourceLabel}からワイプを追加しました: ${media.fileName}`
          : `ワイプを追加しました: ${media.fileName}`,
        'success'
      );
    },
    [computeInitialOverlayPos, pushToast]
  );

  const handleAddOverlayFromNewImage = useCallback(
    async (anchorRect?: DOMRect) => {
      if (workspaceRef.current.overlays.length >= MAX_OVERLAYS) {
        pushToast(`ワイプは最大 ${MAX_OVERLAYS} 個までです。`, 'error');
        return;
      }
      const selected = await pickSingleImageFile();
      if (!selected) return;
      registerMediaBlob(selected.mediaKey, selected.file);
      addOverlayFromMedia(selected, anchorRect);
    },
    [addOverlayFromMedia, pushToast]
  );

  const handleAddOverlayFromCurrentImage = useCallback(
    (paneId: string, anchorRect?: DOMRect) => {
      const targetPane = workspaceRef.current.panes[paneId];
      const currentItem = targetPane?.items[targetPane.currentIndex];
      if (!targetPane || targetPane.kind !== 'image' || !currentItem) {
        pushToast('切り抜き元の画像が表示されていません。', 'error');
        return;
      }
      addOverlayFromMedia(currentItem, anchorRect, currentItem.transform, '表示中の画像');
    },
    [addOverlayFromMedia, pushToast]
  );

  const handleAddOverlayFromVideoBlob = useCallback(
    (blob: Blob, fileName: string, anchorRect?: DOMRect) => {
      if (workspaceRef.current.overlays.length >= MAX_OVERLAYS) {
        pushToast(`ワイプは最大 ${MAX_OVERLAYS} 個までです。`, 'error');
        return;
      }
      const rand = Math.random().toString(36).slice(2, 8);
      const mediaKey = `overlay-capture:${Date.now()}:${rand}:${fileName}`;
      registerMediaBlob(mediaKey, blob);
      addOverlayFromMedia(
        {
          mediaKey,
          fileName,
          mimeType: blob.type || 'image/png',
          fileSize: blob.size
        },
        anchorRect,
        DEFAULT_TRANSFORM,
        '動画フレーム'
      );
    },
    [addOverlayFromMedia, pushToast]
  );

  const handleUpdateOverlay = useCallback((overlayId: string, patch: OverlayWipePatch) => {
    setWorkspace((prev) => updateOverlayWipe(prev, overlayId, patch));
  }, []);

  const handleRemoveOverlay = useCallback(
    (overlayId: string) => {
      setWorkspace((prev) => removeOverlayWipe(prev, overlayId));
      pushToast('ワイプを削除しました。');
    },
    [pushToast]
  );

  const handleBringOverlayToFront = useCallback((overlayId: string) => {
    setWorkspace((prev) => bringOverlayToFront(prev, overlayId));
  }, []);

  const handleSetAllOverlaysLocked = useCallback(
    (locked: boolean) => {
      setWorkspace((prev) => setAllOverlaysLocked(prev, locked));
      pushToast(
        locked
          ? 'すべてのワイプをロックしました。'
          : 'すべてのワイプのロックを解除しました。'
      );
    },
    [pushToast]
  );

  const handleSetAllOverlaysVisible = useCallback((visible: boolean) => {
    setWorkspace((prev) => setAllOverlaysVisible(prev, visible));
  }, []);

  const handleReplaceOverlayByDialog = useCallback(
    async (overlayId: string) => {
      const selected = await pickSingleImageFile();
      if (!selected) return;
      registerMediaBlob(selected.mediaKey, selected.file);
      setWorkspace((prev) =>
        updateOverlayWipe(prev, overlayId, {
          mediaKey: selected.mediaKey,
          fileName: selected.fileName,
          mimeType: selected.mimeType || undefined,
          fileSize: selected.fileSize,
          transform: { ...DEFAULT_TRANSFORM }
        })
      );
      pushToast(`ワイプ画像を差し替えました: ${selected.fileName}`, 'success');
    },
    [pushToast]
  );

  const handleReplaceOverlayByDataTransfer = useCallback(
    async (overlayId: string, dataTransfer: DataTransfer) => {
      const files = await extractDroppedFiles(dataTransfer, 'image');
      if (files.length === 0) {
        pushToast('ワイプに使える画像ファイルが見つかりませんでした。', 'error');
        return;
      }
      const next = files[0];
      registerMediaBlob(next.mediaKey, next.file);
      setWorkspace((prev) =>
        updateOverlayWipe(prev, overlayId, {
          mediaKey: next.mediaKey,
          fileName: next.fileName,
          mimeType: next.mimeType || undefined,
          fileSize: next.fileSize,
          transform: { ...DEFAULT_TRANSFORM }
        })
      );
      pushToast(`ワイプ画像を差し替えました: ${next.fileName}`, 'success');
    },
    [pushToast]
  );

  const paneIds = collectPaneIds(workspace.layout);
  const paneCount = paneIds.length;
  const videoCount = countVideoPanes(workspace.panes, workspace.layout);
  const imagePanes = paneIds
    .map((id) => workspace.panes[id])
    .filter((p): p is PaneState => Boolean(p && p.kind === 'image'));
  const activePane = workspace.panes[workspace.activePaneId];
  const initialBulkPane = activePane?.kind === 'image' ? activePane : imagePanes[0];
  const canSplit = paneCount < 8;
  const canClose = paneCount > 1;
  const canSwitchToVideo = videoCount < 3;
  const canAddOverlay = workspace.overlays.length < MAX_OVERLAYS;

  return (
    <div
      className={`app-shell ${isImmersive ? 'theater-mode' : ''} ${
        pseudoFullscreen ? 'app-fullscreen' : ''
      }`}
    >
      <div className="theater-hover-zone" />
      <TopToolbar
        paneCount={paneCount}
        videoCount={videoCount}
        imageCount={imagePanes.length}
        templateCount={layoutTemplates.length}
        overlays={workspace.overlays}
        theaterMode={isImmersive}
        isFullscreen={isFullscreen}
        canInstallPwa={Boolean(installPromptEvent)}
        onApplyTemplate={handleApplyTemplate}
        onOpenLayoutTemplates={() => setLayoutTemplateModalOpen(true)}
        onPlayAll={() => handleSetAllPlaying(true)}
        onPauseAll={() => handleSetAllPlaying(false)}
        onMuteAll={handleMuteAll}
        onOpenBulkSlideshow={() => setBulkSlideshowModalOpen(true)}
        onAddOverlayFromNewImage={() => {
          void handleAddOverlayFromNewImage();
        }}
        onUpdateOverlay={handleUpdateOverlay}
        onRemoveOverlay={handleRemoveOverlay}
        onBringOverlayToFront={handleBringOverlayToFront}
        onSetAllOverlaysLocked={handleSetAllOverlaysLocked}
        onSetAllOverlaysVisible={handleSetAllOverlaysVisible}
        onOpenPresets={() => {
          void handleOpenPresets();
        }}
        onToggleTheater={() => {
          if (pseudoFullscreen) {
            setPseudoFullscreen(false);
            setTheaterMode(false);
          } else {
            setTheaterMode((v) => !v);
          }
        }}
        onToggleFullscreen={() => {
          void handleToggleFullscreen();
        }}
        onInstallPwa={() => {
          void handleInstallPwa();
        }}
      />

      {isImmersive && (
        <button
          type="button"
          className="theater-exit-fab"
          title={
            pseudoFullscreen
              ? '全画面表示を解除 (Esc / F11)'
              : 'UIを再表示 (Hキー)'
          }
          onClick={() => {
            setPseudoFullscreen(false);
            setTheaterMode(false);
          }}
        >
          {pseudoFullscreen ? <Minimize2 size={14} /> : <Eye size={14} />}
          <span>{pseudoFullscreen ? '全画面解除' : 'UI表示'}</span>
        </button>
      )}

      <main ref={workspaceStageRef} className="workspace-stage">
        <SplitTree
          node={workspace.layout}
          onResizeSplit={handleResizeSplit}
          renderPane={(paneId) => {
            const pane = workspace.panes[paneId];
            if (!pane) return null;
            return (
              <MediaPane
                key={pane.id}
                pane={pane}
                isActive={workspace.activePaneId === pane.id}
                shortcutsEnabled={
                  !presetModalOpen && !layoutTemplateModalOpen && !bulkSlideshowModalOpen
                }
                canSplit={canSplit}
                canClose={canClose}
                canSwitchToVideo={canSwitchToVideo}
                canAddOverlay={canAddOverlay}
                onActivate={(id) => setWorkspace((prev) => ({ ...prev, activePaneId: id }))}
                onSplit={handleSplit}
                onClose={handleClosePane}
                onChangeKind={handleChangeKind}
                onSelectFiles={(id, kind) => {
                  void handleSelectFiles(id, kind);
                }}
                onSelectFolder={(id, kind) => {
                  void handleSelectFolder(id, kind);
                }}
                onAddPickedFiles={appendPickedFiles}
                onUpdatePane={handleUpdatePane}
                onApplySlideshowToAll={(patch) => handleApplySlideshowToAll(patch, false)}
                onUpdateItemTransform={handleUpdateItemTransform}
                onUpdateItemLoopRange={handleUpdateItemLoopRange}
                onStepIndex={handleStepIndex}
                onSelectIndex={handleSelectIndex}
                onMoveItem={handleMoveItem}
                onRemoveItem={handleRemoveItem}
                onClearItems={handleClearItems}
                onAddOverlayFromNewImage={(rect) => {
                  void handleAddOverlayFromNewImage(rect);
                }}
                onAddOverlayFromCurrentImage={handleAddOverlayFromCurrentImage}
                onAddOverlayFromVideoBlob={handleAddOverlayFromVideoBlob}
                onNotify={pushToast}
              />
            );
          }}
        />
        <OverlayLayer
          overlays={workspace.overlays}
          onUpdateOverlay={handleUpdateOverlay}
          onRemoveOverlay={handleRemoveOverlay}
          onBringToFront={handleBringOverlayToFront}
          onReplaceImageByDialog={(id) => {
            void handleReplaceOverlayByDialog(id);
          }}
          onReplaceImageByDataTransfer={(id, dt) => {
            void handleReplaceOverlayByDataTransfer(id, dt);
          }}
        />
      </main>

      {presetModalOpen && (
        <PresetModal
          presets={presets}
          storageSummary={storageSummary}
          onClose={() => setPresetModalOpen(false)}
          onSaveNew={handleSaveNewPreset}
          onOverwrite={handleOverwritePreset}
          onLoad={handleLoadPreset}
          onDelete={handleDeletePreset}
          onExport={handleExportPreset}
          onImport={handleImportPreset}
          onUpdatePasscode={handleUpdatePresetPasscode}
        />
      )}

      {layoutTemplateModalOpen && (
        <LayoutTemplateModal
          templates={layoutTemplates}
          onClose={() => setLayoutTemplateModalOpen(false)}
          onSaveNew={(name) => {
            void handleSaveNewLayoutTemplate(name);
          }}
          onOverwrite={(template) => {
            void handleOverwriteLayoutTemplate(template);
          }}
          onApply={handleApplyCustomLayoutTemplate}
          onDelete={(id) => {
            void handleDeleteLayoutTemplate(id);
          }}
        />
      )}

      {bulkSlideshowModalOpen && (
        <BulkSlideshowModal
          imagePanes={imagePanes}
          initialPane={initialBulkPane}
          onClose={() => setBulkSlideshowModalOpen(false)}
          onApply={(patch) => handleApplySlideshowToAll(patch, true)}
        />
      )}

      <div className="toast-stack">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast-item ${toast.kind}`}>
            {toast.text}
          </div>
        ))}
      </div>
    </div>
  );
}
