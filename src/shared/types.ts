// 共通型定義（UI / サービス / テスト間で共有）

/** 窓のメディア種別 */
export type MediaKind = 'image' | 'video';

/** 画像の切り替え演出種別 */
export type TransitionMode = 'instant' | 'fade';

/** 分割方向 */
export type SplitDirection = 'horizontal' | 'vertical';

/** テンプレート種別 */
export type LayoutTemplate = 'single' | 'split-h' | 'split-v' | 'grid-2x2';

/** オーバーレイワイプの切り抜き形状 */
export type OverlayShape = 'circle' | 'ellipse' | 'rect';

/** ワークスペース前面に重ねる切り抜き画像ワイプ（Web版） */
export interface OverlayWipe {
  id: string;
  /** IndexedDB / ランタイムレジストリ上のメディアキー */
  mediaKey: string;
  /** 表示用ファイル名 */
  fileName: string;
  /** MIMEタイプ（任意） */
  mimeType?: string;
  /** ファイルサイズ（バイト、任意） */
  fileSize?: number;
  /** 切り抜き形状 */
  shape: OverlayShape;
  /** ワークスペース領域に対する中心X位置（0.0〜1.0） */
  x: number;
  /** ワークスペース領域に対する中心Y位置（0.0〜1.0） */
  y: number;
  /** ワークスペース領域に対する幅比率（circle時は短辺基準で1:1維持） */
  width: number;
  /** ワークスペース領域に対する高さ比率（ellipse/rect時に使用） */
  height: number;
  /** ワイプ枠内での画像ズーム・パン */
  transform: MediaTransform;
  /** 不透明度（0.15〜1.0） */
  opacity: number;
  /** ロック状態（true でクリック透過＆誤操作防止） */
  locked: boolean;
  /** 表示/一時非表示 */
  visible: boolean;
}

/** メディアの回転角度（時計回り・90度単位） */
export type MediaRotation = 0 | 90 | 180 | 270;

/** メディア個別の拡大率と表示位置（コンテナ中心からの比率） */
export interface MediaTransform {
  /** 拡大倍率（1.0 = 等倍フィット） */
  scale: number;
  /** 横方向オフセット（コンテナ幅に対する比率。0 が中央） */
  panX: number;
  /** 縦方向オフセット（コンテナ高さに対する比率。0 が中央） */
  panY: number;
  /** 回転角度（時計回り・未指定は 0 度） */
  rotation?: MediaRotation;
}

/** 動画アイテム個別のA-Bループ区間（秒単位） */
export interface VideoLoopRange {
  /** A点（開始位置・秒。未設定は null） */
  startSec: number | null;
  /** B点（終了位置・秒。未設定は null） */
  endSec: number | null;
  /** A-Bループの有効/無効 */
  enabled: boolean;
}

/** プレイリスト内の1メディア項目（Web版） */
export interface MediaItem {
  id: string;
  /** IndexedDB / ランタイムレジストリ上のメディアキー */
  mediaKey: string;
  /** 表示用ファイル名 */
  fileName: string;
  /** MIMEタイプ（任意） */
  mimeType?: string;
  /** ファイルサイズ（バイト、任意） */
  fileSize?: number;
  /** アイテム固有のズーム・表示位置 */
  transform: MediaTransform;
  /** 動画アイテム固有のA-Bループ区間（任意） */
  loopRange?: VideoLoopRange;
}

/** ファイル選択・ドロップで取得したメディア情報 */
export interface PickedMediaFile {
  mediaKey: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  file: File;
}

/** 1つの窓（ペイン）の状態 */
export interface PaneState {
  id: string;
  kind: MediaKind;
  items: MediaItem[];
  currentIndex: number;
  /** 画像切り替え間隔（秒） */
  intervalSec: number;
  /** 画像切り替え演出 */
  transition: TransitionMode;
  /** フェード演出時間（ミリ秒） */
  fadeDurationMs: number;
  /** 再生中かどうか */
  isPlaying: boolean;
  /** ミュート状態（動画窓用、初期値は true） */
  muted: boolean;
  /** 音量（0.0〜1.0） */
  volume: number;
  /** リストループ再生（動画窓用） */
  loopList: boolean;
  /** 再生速度（動画窓用） */
  playbackRate: number;
}

/** 分割レイアウトを表す二分木ノード */
export type LayoutNode =
  | {
      type: 'leaf';
      paneId: string;
    }
  | {
      type: 'split';
      id: string;
      direction: SplitDirection;
      /** 第1領域の割合（0.12〜0.88） */
      ratio: number;
      first: LayoutNode;
      second: LayoutNode;
    };

/** ワークスペース全体の永続化状態 */
export interface WorkspaceState {
  layout: LayoutNode;
  panes: Record<string, PaneState>;
  activePaneId: string;
  /** 窓をまたいで前面表示するオーバーレイワイプ一覧（末尾が最前面） */
  overlays: OverlayWipe[];
}

/** 窓の形・設定のみを保持する設計図（メディア情報は含めない） */
export interface PaneBlueprint {
  id: string;
  kind: MediaKind;
  intervalSec: number;
  transition: TransitionMode;
  fadeDurationMs: number;
  muted: boolean;
  volume: number;
  loopList: boolean;
  playbackRate: number;
}

/** 保存済みカスタムレイアウトテンプレート */
export interface CustomLayoutTemplateRecord {
  id: string;
  name: string;
  updatedAt: string;
  layout: LayoutNode;
  panes: Record<string, PaneBlueprint>;
}

/** カスタムレイアウトテンプレート保存用ペイロード */
export interface SaveLayoutTemplateInput {
  id?: string;
  name: string;
  layout: LayoutNode;
  panes: Record<string, PaneBlueprint>;
}

/** レイアウトテンプレート適用時のメディア引き継ぎモード */
export type TemplateApplyMode = 'keep-media' | 'empty';

/** パスコードハッシュ保存形式（Web Crypto / 純JS互換 PBKDF2-SHA256） */
export interface PasscodeHash {
  algorithm: 'pbkdf2-sha256';
  iterations: number;
  salt: string;
  hash: string;
}

/** 保存済みプリセットレコード */
export interface PresetRecord {
  id: string;
  name: string;
  updatedAt: string;
  state: WorkspaceState;
  /** 設定されている場合のパスコードハッシュ */
  passcodeHash?: PasscodeHash;
}

/** プリセット一覧表示用サマリー（保護中プリセットのメディア詳細は含めない） */
export interface PresetListItem {
  id: string;
  name: string;
  updatedAt: string;
  hasPasscode: boolean;
  paneCount?: number;
  videoPaneCount?: number;
  imageMediaCount?: number;
  videoMediaCount?: number;
  overlayCount?: number;
}

/** プリセット保存用ペイロード */
export interface SavePresetInput {
  id?: string;
  name: string;
  state: WorkspaceState;
  /** 新規保存時に設定する4桁パスコード（任意） */
  passcode?: string;
  /** 保護済みプリセットを上書きする際の現在パスコード */
  currentPasscode?: string;
}

/** プリセット保存結果 */
export interface SavePresetResult {
  ok: boolean;
  preset?: PresetListItem;
  error?: string;
}

/** プリセット読み込み結果 */
export interface LoadPresetResult {
  ok: boolean;
  preset?: {
    id: string;
    name: string;
    updatedAt: string;
    state: WorkspaceState;
  };
  /** IndexedDB内にBlobが見つからなかったメディア件数 */
  missingCount?: number;
  error?: string;
}

/** プリセット削除結果 */
export interface DeletePresetResult {
  ok: boolean;
  presets?: PresetListItem[];
  error?: string;
}

/** プリセットのパスコード設定・変更・解除入力 */
export interface UpdatePresetPasscodeInput {
  id: string;
  currentPasscode?: string;
  newPasscode: string | null;
}

/** プリセットのパスコード更新結果 */
export interface UpdatePresetPasscodeResult {
  ok: boolean;
  presets?: PresetListItem[];
  error?: string;
}

/** プリセットのインポート結果 */
export interface ImportPresetResult {
  ok: boolean;
  preset?: PresetListItem;
  error?: string;
}

/** 端末ストレージ（IndexedDB）の使用状況サマリー */
export interface StorageSummary {
  presetCount: number;
  mediaBlobCount: number;
  totalBytes: number;
}
