import {
  DEFAULT_FADE_MS,
  DEFAULT_INTERVAL_SEC,
  DEFAULT_TRANSITION,
  MAX_FADE_MS,
  MAX_INTERVAL_SEC,
  MAX_PANES,
  MAX_SPLIT_RATIO,
  MAX_VIDEO_PANES,
  MIN_FADE_MS,
  MIN_INTERVAL_SEC,
  MIN_SPLIT_RATIO
} from './constants';
import { clampNumber } from './transform';
import type {
  CustomLayoutTemplateRecord,
  LayoutNode,
  LayoutTemplate,
  MediaKind,
  PaneBlueprint,
  PaneState,
  SplitDirection,
  TemplateApplyMode,
  TransitionMode,
  WorkspaceState
} from './types';

/** 簡易なユニークID生成 */
export function generateId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const time = Date.now().toString(36).slice(-5);
  return `${prefix}-${time}-${rand}`;
}

/** デフォルト設定の窓状態を生成 */
export function createDefaultPane(kind: MediaKind = 'image', id?: string): PaneState {
  return {
    id: id ?? generateId('pane'),
    kind,
    items: [],
    currentIndex: 0,
    intervalSec: DEFAULT_INTERVAL_SEC,
    transition: DEFAULT_TRANSITION,
    fadeDurationMs: DEFAULT_FADE_MS,
    isPlaying: true,
    muted: true,
    volume: 0.8,
    loopList: true,
    playbackRate: 1.0
  };
}

/**
 * 初回起動時のデフォルトワークスペース（2分割の画像窓）
 * 縦長画面（スマホ等）では 'vertical'（上下2分割）、横長画面では 'horizontal'（左右2分割）を指定可能
 */
export function createInitialWorkspace(
  initialDirection: SplitDirection = 'horizontal'
): WorkspaceState {
  const firstPane = createDefaultPane('image', 'pane-1');
  const secondPane = createDefaultPane('image', 'pane-2');
  return {
    layout: {
      type: 'split',
      id: 'split-root',
      direction: initialDirection,
      ratio: 0.5,
      first: { type: 'leaf', paneId: firstPane.id },
      second: { type: 'leaf', paneId: secondPane.id }
    },
    panes: {
      [firstPane.id]: firstPane,
      [secondPane.id]: secondPane
    },
    activePaneId: firstPane.id,
    overlays: []
  };
}

/** レイアウト木に含まれる窓の ID を表示順（左/上優先）で収集 */
export function collectPaneIds(node: LayoutNode): string[] {
  if (node.type === 'leaf') {
    return [node.paneId];
  }
  return [...collectPaneIds(node.first), ...collectPaneIds(node.second)];
}

/** 現在の窓総数を返す */
export function countPanes(node: LayoutNode): number {
  return collectPaneIds(node).length;
}

/** 現在の動画窓数を返す */
export function countVideoPanes(panes: Record<string, PaneState>, layout?: LayoutNode): number {
  const targetIds = layout ? collectPaneIds(layout) : Object.keys(panes);
  let count = 0;
  for (const id of targetIds) {
    if (panes[id]?.kind === 'video') {
      count += 1;
    }
  }
  return count;
}

export interface LayoutMutationResult {
  ok: boolean;
  state: WorkspaceState;
  reason?: string;
  newPaneId?: string;
}

/**
 * 指定した窓を指定方向（左右=horizontal / 上下=vertical）に分割する
 */
export function splitPane(
  state: WorkspaceState,
  targetPaneId: string,
  direction: SplitDirection
): LayoutMutationResult {
  const currentCount = countPanes(state.layout);
  if (currentCount >= MAX_PANES) {
    return {
      ok: false,
      state,
      reason: `窓は最大 ${MAX_PANES} 個までです。`
    };
  }

  if (!state.panes[targetPaneId]) {
    return { ok: false, state, reason: '分割対象の窓が見つかりません。' };
  }

  const newPane = createDefaultPane('image');
  let replaced = false;

  const replaceLeaf = (node: LayoutNode): LayoutNode => {
    if (node.type === 'leaf') {
      if (node.paneId !== targetPaneId) return node;
      replaced = true;
      return {
        type: 'split',
        id: generateId('split'),
        direction,
        ratio: 0.5,
        first: { type: 'leaf', paneId: targetPaneId },
        second: { type: 'leaf', paneId: newPane.id }
      };
    }
    return {
      ...node,
      first: replaceLeaf(node.first),
      second: replaceLeaf(node.second)
    };
  };

  const nextLayout = replaceLeaf(state.layout);
  if (!replaced) {
    return { ok: false, state, reason: 'レイアウト木に対象の窓が見つかりません。' };
  }

  return {
    ok: true,
    newPaneId: newPane.id,
    state: {
      layout: nextLayout,
      panes: {
        ...state.panes,
        [newPane.id]: newPane
      },
      activePaneId: newPane.id,
      overlays: state.overlays
    }
  };
}

/**
 * 指定した窓を閉じ、兄弟ノードを繰り上げる（最後の1窓は閉じられない）
 */
export function closePane(state: WorkspaceState, targetPaneId: string): LayoutMutationResult {
  const paneIds = collectPaneIds(state.layout);
  if (paneIds.length <= 1) {
    return {
      ok: false,
      state,
      reason: '最後の1窓は閉じられません。'
    };
  }

  const removeLeaf = (node: LayoutNode): LayoutNode | null => {
    if (node.type === 'leaf') {
      return node.paneId === targetPaneId ? null : node;
    }
    const nextFirst = removeLeaf(node.first);
    const nextSecond = removeLeaf(node.second);
    if (!nextFirst && !nextSecond) return null;
    if (!nextFirst) return nextSecond;
    if (!nextSecond) return nextFirst;
    return {
      ...node,
      first: nextFirst,
      second: nextSecond
    };
  };

  const nextLayout = removeLeaf(state.layout);
  if (!nextLayout) {
    return { ok: false, state, reason: '窓の削除に失敗しました。' };
  }

  const nextPanes = { ...state.panes };
  delete nextPanes[targetPaneId];

  const remainingIds = collectPaneIds(nextLayout);
  const nextActivePaneId =
    state.activePaneId === targetPaneId || !nextPanes[state.activePaneId]
      ? remainingIds[0]
      : state.activePaneId;

  return {
    ok: true,
    state: {
      layout: nextLayout,
      panes: nextPanes,
      activePaneId: nextActivePaneId,
      overlays: state.overlays
    }
  };
}

/**
 * 分割ノードの比率を更新する
 */
export function updateSplitRatio(layout: LayoutNode, splitId: string, ratio: number): LayoutNode {
  const clamped = clampNumber(ratio, MIN_SPLIT_RATIO, MAX_SPLIT_RATIO);
  if (layout.type === 'leaf') return layout;
  if (layout.id === splitId) {
    return {
      ...layout,
      ratio: clamped
    };
  }
  return {
    ...layout,
    first: updateSplitRatio(layout.first, splitId, clamped),
    second: updateSplitRatio(layout.second, splitId, clamped)
  };
}

/**
 * 窓の種別（画像 / 動画）を切り替える。動画窓の上限（3）をチェックする。
 */
export function changePaneKind(
  state: WorkspaceState,
  paneId: string,
  nextKind: MediaKind
): LayoutMutationResult {
  const target = state.panes[paneId];
  if (!target) {
    return { ok: false, state, reason: '対象の窓が見つかりません。' };
  }
  if (target.kind === nextKind) {
    return { ok: true, state };
  }

  if (nextKind === 'video') {
    const currentVideoCount = countVideoPanes(state.panes, state.layout);
    if (currentVideoCount >= MAX_VIDEO_PANES) {
      return {
        ok: false,
        state,
        reason: `動画窓は最大 ${MAX_VIDEO_PANES} 個までです。`
      };
    }
  }

  // 種別切り替え時は互換性のない登録済みリストをクリアする
  const updatedPane: PaneState = {
    ...target,
    kind: nextKind,
    items: [],
    currentIndex: 0,
    muted: true
  };

  return {
    ok: true,
    state: {
      ...state,
      panes: {
        ...state.panes,
        [paneId]: updatedPane
      }
    }
  };
}

/**
 * 1画面 / 2分割(左右) / 2分割(上下) / 4分割(2×2) テンプレートを適用する
 * 既存の窓を先頭から引き継ぎ、足りない分は新規画像窓で補充する
 */
export function applyLayoutTemplate(
  state: WorkspaceState,
  template: LayoutTemplate
): WorkspaceState {
  const targetCountMap: Record<LayoutTemplate, number> = {
    single: 1,
    'split-h': 2,
    'split-v': 2,
    'grid-2x2': 4
  };
  const requiredCount = targetCountMap[template];
  const existingIds = collectPaneIds(state.layout);
  const keptIds: string[] = [];
  const nextPanes: Record<string, PaneState> = {};

  for (let i = 0; i < requiredCount; i += 1) {
    const existingId = existingIds[i];
    if (existingId && state.panes[existingId]) {
      keptIds.push(existingId);
      nextPanes[existingId] = state.panes[existingId];
    } else {
      const created = createDefaultPane('image');
      keptIds.push(created.id);
      nextPanes[created.id] = created;
    }
  }

  let nextLayout: LayoutNode;
  if (template === 'single') {
    nextLayout = { type: 'leaf', paneId: keptIds[0] };
  } else if (template === 'split-h') {
    nextLayout = {
      type: 'split',
      id: generateId('split'),
      direction: 'horizontal',
      ratio: 0.5,
      first: { type: 'leaf', paneId: keptIds[0] },
      second: { type: 'leaf', paneId: keptIds[1] }
    };
  } else if (template === 'split-v') {
    nextLayout = {
      type: 'split',
      id: generateId('split'),
      direction: 'vertical',
      ratio: 0.5,
      first: { type: 'leaf', paneId: keptIds[0] },
      second: { type: 'leaf', paneId: keptIds[1] }
    };
  } else {
    // 4分割（2×2）：上下に50%分割し、上下それぞれを左右50%分割
    nextLayout = {
      type: 'split',
      id: generateId('split'),
      direction: 'vertical',
      ratio: 0.5,
      first: {
        type: 'split',
        id: generateId('split'),
        direction: 'horizontal',
        ratio: 0.5,
        first: { type: 'leaf', paneId: keptIds[0] },
        second: { type: 'leaf', paneId: keptIds[1] }
      },
      second: {
        type: 'split',
        id: generateId('split'),
        direction: 'horizontal',
        ratio: 0.5,
        first: { type: 'leaf', paneId: keptIds[2] },
        second: { type: 'leaf', paneId: keptIds[3] }
      }
    };
  }

  const nextActivePaneId = nextPanes[state.activePaneId] ? state.activePaneId : keptIds[0];

  return {
    layout: nextLayout,
    panes: nextPanes,
    activePaneId: nextActivePaneId,
    overlays: state.overlays
  };
}

/**
 * 現在のワークスペースから、メディア情報を含まない窓の形・設定の設計図を抽出する
 */
export function extractLayoutBlueprint(state: WorkspaceState): {
  layout: LayoutNode;
  panes: Record<string, PaneBlueprint>;
} {
  const cloneNode = (node: LayoutNode): LayoutNode => {
    if (node.type === 'leaf') {
      return { type: 'leaf', paneId: node.paneId };
    }
    return {
      type: 'split',
      id: node.id,
      direction: node.direction,
      ratio: node.ratio,
      first: cloneNode(node.first),
      second: cloneNode(node.second)
    };
  };

  const panes: Record<string, PaneBlueprint> = {};
  for (const id of collectPaneIds(state.layout)) {
    const pane = state.panes[id] ?? createDefaultPane('image', id);
    panes[id] = {
      id,
      kind: pane.kind,
      intervalSec: pane.intervalSec,
      transition: pane.transition,
      fadeDurationMs: pane.fadeDurationMs,
      muted: pane.muted,
      volume: pane.volume,
      loopList: pane.loopList,
      playbackRate: pane.playbackRate
    };
  }

  return {
    layout: cloneNode(state.layout),
    panes
  };
}

/**
 * 保存済みカスタムレイアウトテンプレートを現在のワークスペースへ適用する
 * - keep-media: 同じ種別（画像/動画）の既存窓からメディアと再生状態を表示順で引き継ぐ
 * - empty: すべての窓を空の状態で開く
 */
export function applyCustomLayoutTemplate(
  currentState: WorkspaceState,
  template: CustomLayoutTemplateRecord,
  mode: TemplateApplyMode
): WorkspaceState {
  const imageQueue: PaneState[] = [];
  const videoQueue: PaneState[] = [];

  if (mode === 'keep-media') {
    for (const oldId of collectPaneIds(currentState.layout)) {
      const pane = currentState.panes[oldId];
      if (!pane) continue;
      if (pane.kind === 'video') {
        videoQueue.push(pane);
      } else {
        imageQueue.push(pane);
      }
    }
  }

  const nextPanes: Record<string, PaneState> = {};
  const createdIds: string[] = [];

  const instantiateNode = (node: LayoutNode): LayoutNode => {
    if (node.type === 'leaf') {
      const blueprint = template.panes[node.paneId];
      const kind: MediaKind = blueprint?.kind === 'video' ? 'video' : 'image';
      const newPaneId = generateId('pane');
      const base = createDefaultPane(kind, newPaneId);

      const inherited =
        mode === 'keep-media'
          ? kind === 'video'
            ? videoQueue.shift()
            : imageQueue.shift()
          : undefined;

      nextPanes[newPaneId] = {
        ...base,
        intervalSec: blueprint?.intervalSec ?? base.intervalSec,
        transition: blueprint?.transition ?? base.transition,
        fadeDurationMs: blueprint?.fadeDurationMs ?? base.fadeDurationMs,
        muted: blueprint?.muted ?? base.muted,
        volume: blueprint?.volume ?? base.volume,
        loopList: blueprint?.loopList ?? base.loopList,
        playbackRate: blueprint?.playbackRate ?? base.playbackRate,
        items: inherited
          ? inherited.items.map((item) => ({
              ...item,
              transform: { ...item.transform },
              ...(item.loopRange ? { loopRange: { ...item.loopRange } } : {})
            }))
          : [],
        currentIndex: inherited ? inherited.currentIndex : 0,
        isPlaying: inherited ? inherited.isPlaying : true
      };
      createdIds.push(newPaneId);
      return { type: 'leaf', paneId: newPaneId };
    }

    return {
      type: 'split',
      id: generateId('split'),
      direction: node.direction,
      ratio: node.ratio,
      first: instantiateNode(node.first),
      second: instantiateNode(node.second)
    };
  };

  const nextLayout = instantiateNode(template.layout);

  return {
    layout: nextLayout,
    panes: nextPanes,
    activePaneId: createdIds[0] ?? '',
    overlays:
      mode === 'keep-media'
        ? currentState.overlays.map((o) => ({
            ...o,
            transform: { ...o.transform }
          }))
        : []
  };
}

/** 一括編集用スライドショー切り替え設定パッチ */
export interface SlideshowSettingsPatch {
  intervalSec?: number;
  transition?: TransitionMode;
  fadeDurationMs?: number;
}

/**
 * レイアウト内のすべての画像窓にスライドショー切り替え設定を一括適用する（動画窓は変更しない）
 */
export function applySlideshowSettingsToAllImagePanes(
  state: WorkspaceState,
  patch: SlideshowSettingsPatch
): { state: WorkspaceState; updatedCount: number } {
  const paneIds = collectPaneIds(state.layout);
  let updatedCount = 0;
  const nextPanes: Record<string, PaneState> = { ...state.panes };

  for (const id of paneIds) {
    const pane = state.panes[id];
    if (!pane || pane.kind !== 'image') continue;

    nextPanes[id] = {
      ...pane,
      ...(patch.intervalSec !== undefined
        ? { intervalSec: clampNumber(patch.intervalSec, MIN_INTERVAL_SEC, MAX_INTERVAL_SEC) }
        : {}),
      ...(patch.transition !== undefined
        ? { transition: patch.transition === 'fade' ? 'fade' : 'instant' }
        : {}),
      ...(patch.fadeDurationMs !== undefined
        ? { fadeDurationMs: clampNumber(patch.fadeDurationMs, MIN_FADE_MS, MAX_FADE_MS) }
        : {})
    };
    updatedCount += 1;
  }

  if (updatedCount === 0) {
    return { state, updatedCount: 0 };
  }

  return {
    state: {
      ...state,
      panes: nextPanes
    },
    updatedCount
  };
}
