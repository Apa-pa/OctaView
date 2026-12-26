// アプリ全体で共有する定数定義

/** 同時表示できる最大窓数 */
export const MAX_PANES = 8;

/** 同時に配置できる動画窓の最大数 */
export const MAX_VIDEO_PANES = 3;

/** 対応する画像拡張子（小文字） */
export const IMAGE_EXTENSIONS = [
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.avif',
  '.bmp'
] as const;

/** 対応する動画拡張子（小文字、iPhone/iPad撮影動画 .mov / .m4v を含む） */
export const VIDEO_EXTENSIONS = ['.mp4', '.m4v', '.mov', '.webm'] as const;

/** スプリット境界の最小・最大比率 */
export const MIN_SPLIT_RATIO = 0.12;
export const MAX_SPLIT_RATIO = 0.88;

/** ズーム倍率の最小・最大値 */
export const MIN_SCALE = 1.0;
export const MAX_SCALE = 8.0;

/** 画像切り替え間隔（秒）の最小・最大値・デフォルト */
export const MIN_INTERVAL_SEC = 0.5;
export const MAX_INTERVAL_SEC = 300;
export const DEFAULT_INTERVAL_SEC = 5;

/** 画像切り替え演出のデフォルト */
export const DEFAULT_TRANSITION = 'instant' as const;

/** フェードアニメーション時間（ミリ秒）の最小・最大値・デフォルト */
export const MIN_FADE_MS = 100;
export const MAX_FADE_MS = 3000;
export const DEFAULT_FADE_MS = 600;

/** プリセット保護用パスコードの桁数と正規表現（4桁数字） */
export const PASSCODE_LENGTH = 4;
export const PASSCODE_REGEX = /^\d{4}$/;

/** パスコードハッシュ計算のPBKDF2反復回数 */
export const PASSCODE_ITERATIONS = 100000;

/** 同時配置できるオーバーレイワイプの最大数 */
export const MAX_OVERLAYS = 3;

/** オーバーレイワイプのサイズ比率（ワークスペース基準） */
export const MIN_OVERLAY_SIZE = 0.08;
export const MAX_OVERLAY_SIZE = 0.9;
export const DEFAULT_OVERLAY_SIZE = 0.28;

/** オーバーレイワイプの不透明度範囲・デフォルト */
export const MIN_OVERLAY_OPACITY = 0.15;
export const MAX_OVERLAY_OPACITY = 1.0;
export const DEFAULT_OVERLAY_OPACITY = 1.0;
