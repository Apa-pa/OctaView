import { describe, expect, it } from 'vitest';
import {
  applyCustomLayoutTemplate,
  applyLayoutTemplate,
  applySlideshowSettingsToAllImagePanes,
  changePaneKind,
  closePane,
  collectPaneIds,
  countPanes,
  countVideoPanes,
  createInitialWorkspace,
  extractLayoutBlueprint,
  splitPane,
  updateSplitRatio
} from '../src/shared/layout';
import { addOverlayWipe } from '../src/shared/overlay';
import { DEFAULT_TRANSFORM } from '../src/shared/transform';

describe('layout', () => {
  it('初回ワークスペースの分割方向を指定できる', () => {
    const horizontal = createInitialWorkspace('horizontal');
    expect(horizontal.layout.type).toBe('split');
    if (horizontal.layout.type === 'split') {
      expect(horizontal.layout.direction).toBe('horizontal');
    }

    const vertical = createInitialWorkspace('vertical');
    expect(vertical.layout.type).toBe('split');
    if (vertical.layout.type === 'split') {
      expect(vertical.layout.direction).toBe('vertical');
    }
  });

  it('最大8窓まで分割でき、9窓目は拒否される', () => {
    let state = createInitialWorkspace();
    for (let i = 0; i < 6; i += 1) {
      const targetId = collectPaneIds(state.layout)[0];
      const res = splitPane(state, targetId, i % 2 === 0 ? 'horizontal' : 'vertical');
      expect(res.ok).toBe(true);
      state = res.state;
    }
    expect(countPanes(state.layout)).toBe(8);

    const overflow = splitPane(state, collectPaneIds(state.layout)[0], 'horizontal');
    expect(overflow.ok).toBe(false);
  });

  it('動画窓は最大3個まで切り替え可能', () => {
    let state = applyLayoutTemplate(createInitialWorkspace(), 'grid-2x2');
    const ids = collectPaneIds(state.layout);
    for (let i = 0; i < 3; i += 1) {
      const res = changePaneKind(state, ids[i], 'video');
      expect(res.ok).toBe(true);
      state = res.state;
    }
    expect(countVideoPanes(state.panes, state.layout)).toBe(3);

    const fourth = changePaneKind(state, ids[3], 'video');
    expect(fourth.ok).toBe(false);
  });

  it('最後の1窓は閉じられない', () => {
    let state = createInitialWorkspace();
    const firstId = collectPaneIds(state.layout)[0];
    const closed = closePane(state, firstId);
    expect(closed.ok).toBe(true);
    state = closed.state;

    const lastId = collectPaneIds(state.layout)[0];
    const cannotClose = closePane(state, lastId);
    expect(cannotClose.ok).toBe(false);
  });

  it('スプリット比率を安全な範囲にクランプする', () => {
    const state = createInitialWorkspace();
    if (state.layout.type !== 'split') throw new Error('expected split');
    const low = updateSplitRatio(state.layout, state.layout.id, 0.01);
    const high = updateSplitRatio(state.layout, state.layout.id, 0.99);
    expect(low.type === 'split' ? low.ratio : 0).toBe(0.12);
    expect(high.type === 'split' ? high.ratio : 0).toBe(0.88);
  });

  it('カスタムレイアウトテンプレートをメディア引き継ぎあり/なしで適用できる', () => {
    let state = applyLayoutTemplate(createInitialWorkspace(), 'split-h');
    const [imgId, vidId] = collectPaneIds(state.layout);
    state = changePaneKind(state, vidId, 'video').state;
    state = {
      ...state,
      panes: {
        ...state.panes,
        [imgId]: {
          ...state.panes[imgId],
          intervalSec: 8,
          items: [
            {
              id: 'm1',
              mediaKey: 'file:a.jpg:10:1',
              fileName: 'a.jpg',
              transform: { ...DEFAULT_TRANSFORM }
            }
          ]
        },
        [vidId]: {
          ...state.panes[vidId],
          items: [
            {
              id: 'v1',
              mediaKey: 'file:b.mp4:20:2',
              fileName: 'b.mp4',
              transform: { ...DEFAULT_TRANSFORM }
            }
          ]
        }
      }
    };

    const blueprint = extractLayoutBlueprint(state);
    const template = {
      id: 'tmpl-1',
      name: 'テスト',
      updatedAt: new Date().toISOString(),
      ...blueprint
    };

    const kept = applyCustomLayoutTemplate(state, template, 'keep-media');
    const keptIds = collectPaneIds(kept.layout);
    expect(kept.panes[keptIds[0]].items).toHaveLength(1);
    expect(kept.panes[keptIds[0]].intervalSec).toBe(8);
    expect(kept.panes[keptIds[1]].items).toHaveLength(1);

    const empty = applyCustomLayoutTemplate(state, template, 'empty');
    const emptyIds = collectPaneIds(empty.layout);
    expect(empty.panes[emptyIds[0]].items).toHaveLength(0);
    expect(empty.panes[emptyIds[1]].items).toHaveLength(0);
  });

  it('全画像窓へスライドショー設定を一括適用できる（動画窓は変更しない）', () => {
    let state = applyLayoutTemplate(createInitialWorkspace(), 'grid-2x2');
    const ids = collectPaneIds(state.layout);
    state = changePaneKind(state, ids[3], 'video').state;
    const origVideoInterval = state.panes[ids[3]].intervalSec;

    const result = applySlideshowSettingsToAllImagePanes(state, {
      intervalSec: 12,
      transition: 'fade',
      fadeDurationMs: 800
    });
    expect(result.updatedCount).toBe(3);
    expect(result.state.panes[ids[0]].intervalSec).toBe(12);
    expect(result.state.panes[ids[0]].transition).toBe('fade');
    expect(result.state.panes[ids[0]].fadeDurationMs).toBe(800);
    expect(result.state.panes[ids[3]].intervalSec).toBe(origVideoInterval);
  });

  it('splitPane / closePane / applyLayoutTemplate / applyCustomLayoutTemplate でワイプが期待通りに維持・初期化される', () => {
    let ws = createInitialWorkspace();
    ws = addOverlayWipe(ws, {
      id: 'ov-1',
      mediaKey: 'k-ov-1',
      fileName: 'wipe.png',
      shape: 'ellipse'
    }).state;

    const firstId = collectPaneIds(ws.layout)[0];
    const afterSplit = splitPane(ws, firstId, 'horizontal').state;
    expect(afterSplit.overlays).toHaveLength(1);
    expect(afterSplit.overlays[0].id).toBe('ov-1');

    const afterClose = closePane(afterSplit, collectPaneIds(afterSplit.layout)[0]).state;
    expect(afterClose.overlays).toHaveLength(1);

    const afterTemplate = applyLayoutTemplate(afterClose, 'grid-2x2');
    expect(afterTemplate.overlays).toHaveLength(1);

    const blueprint = extractLayoutBlueprint(createInitialWorkspace());
    const tmpl = {
      id: 'tmpl-ov',
      name: 'ワイプ維持テスト',
      updatedAt: '2026-12-26T00:00:00.000Z',
      layout: blueprint.layout,
      panes: blueprint.panes
    };

    const kept = applyCustomLayoutTemplate(afterTemplate, tmpl, 'keep-media');
    expect(kept.overlays).toHaveLength(1);
    expect(kept.overlays[0].id).toBe('ov-1');

    const emptied = applyCustomLayoutTemplate(afterTemplate, tmpl, 'empty');
    expect(emptied.overlays).toEqual([]);
  });
});
