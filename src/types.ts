export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  isHidden: boolean;
  isSystem: boolean;
  size: number;
  modifiedMs: number;
  extension: string;
}

export interface DriveInfo {
  letter: string;
  path: string;
  label: string;
  totalBytes: number;
  freeBytes: number;
}

export interface KnownFolders {
  music?: string | null;
  videos?: string | null;
  objects?: string | null;
  desktop: string | null;
  downloads: string | null;
  documents: string | null;
  pictures: string | null;
  home: string | null;
}

export interface TextPreview {
  content: string;
  truncated: boolean;
  totalSize: number;
  encoding?: string;
}

export interface OperationResult {
  cancelled: boolean;
  succeeded: string[];
  skipped: string[];
  errors: string[];
  failedPaths?: string[];
  merged?: string[];
  createdPaths: string[];
}

export type ConflictPolicy = "rename" | "overwrite" | "skip";

export interface ConflictItem {
  name: string;
  source: string;
  destPath: string;
  sourceIsDir: boolean;
  destIsDir: boolean;
}

export interface EntryDetails {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  createdMs: number;
  modifiedMs: number;
  accessedMs: number;
  readonly: boolean;
  hidden: boolean;
  system: boolean;
  archive: boolean;
  isReparse: boolean;
  parent: string;
  folderBytes: number;
  folderFiles: number;
  folderDirs: number;
}

export type SortField = "name" | "modified" | "size" | "type";
export type SortOrder = "asc" | "desc";

export interface TabState {
  pinned?: boolean;
  id: string;
  title: string;
  path: string;
  history: string[];
  historyIndex: number;
  scrollTop: number;
  sortBy: SortField;
  sortOrder: SortOrder;
  selectedPaths: string[];
  filter: string;
}

export interface PinnedFolder {
  path: string;
  label: string;
  color: string;
  pinTopBar: boolean;
  pinInDir: boolean;
  order: number;
}

export interface FavoriteItem {
  group?: string;
  path: string;
  label: string;
  isFile?: boolean;
}

export interface Workspace {
  activePane?: PaneId;
  viewMode?: AppSettings["viewMode"];
  updatedAt?: number;
  id: string;
  name: string;
  splitEnabled: boolean;
  splitRatio: number;
  leftTabs: TabState[];
  leftActiveTabId: string;
  rightTabs: TabState[];
  rightActiveTabId: string | null;
}

export interface ColumnWidths {
  type: number;
  modified: number;
  size: number;
}

export interface VisibleColumns {
  type: boolean;
  modified: boolean;
  size: boolean;
}

export interface DirViewEntry {
  sortBy: SortField;
  sortOrder: SortOrder;
  viewMode?: "list" | "grid";
}

export interface AppSettings {
  favoriteGroups?: string[];
  theme: "system" | "dark" | "light";
  showHidden: boolean;
  defaultShell: "cmd" | "powershell" | "wt";
  viewMode: "list" | "grid";
  computerView?: "list" | "grid";
  startMinimized: boolean;
  sidebarWidth?: number;
  closeToTray?: boolean;
  globalHotkey?: boolean;
  doubleClickCloseTab?: boolean;
  favoriteCollapsedGroups?: string[];
  recentPaths?: string[];
  showFolderSizes?: boolean;
  columnWidths?: ColumnWidths;
  visibleColumns?: VisibleColumns;
  dirView?: Record<string, DirViewEntry>;
  singleClickOpen?: boolean;
  startupPath?: string;
  conflictDefault?: "ask" | "rename" | "overwrite" | "skip";
  powerAction?: "none" | "sleep" | "shutdown";
  searchHistory?: string[];
  savedSearches?: SavedSearch[];
  syncBrowse?: boolean;
}

export interface TransferProgress {
  jobId: string;
  currentFile: string;
  /** Bytes transferred for the current file. */
  transferredBytes: number;
  /** Size of the current file. */
  totalBytes: number;
  doneCount: number;
  totalCount: number;
  isMove: boolean;
  finished: boolean;
  cancelled: boolean;
  paused?: boolean;
  /** Bytes finished across the whole job. */
  overallBytes?: number;
  /** Total bytes of every source in the job. */
  overallTotal?: number;
}

export interface ClipboardFiles {
  paths: string[];
  isCut: boolean;
}

export interface ClipboardState {
  paths: string[];
  mode: "copy" | "cut";
}

export interface SearchResultItem {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  line?: number;
  snippet?: string;
}

export interface FolderSize {
  bytes: number;
  files: number;
  dirs: number;
}

export interface ArchiveEntry {
  name: string;
  size: number;
  compressedSize: number;
  isDir: boolean;
}

export interface DuplicateGroup {
  hash: string;
  size: number;
  paths: string[];
}

export type SearchMode = "name" | "content" | "wildcard" | "regex";

export interface SavedSearch {
  id: string;
  name: string;
  query: string;
  scope: "dir" | "global";
  mode: SearchMode;
}

export interface GitStatusInfo {
  root: string;
  branch: string;
  dirtyCount: number;
  statuses: Record<string, string>;
}

export interface TrashEntry {
  id: string;
  name: string;
  originalParent: string;
  originalPath: string;
  deletedMs: number;
  isDir: boolean;
}

export type UndoItem =
  | { kind: "rename"; from: string; to: string }
  | { kind: "delete"; paths: string[] }
  | { kind: "move" | "batchRename"; entries: { from: string; to: string }[] };

export const PIN_COLORS = [
  { name: "蓝", value: "#3B82F6" },
  { name: "琥珀黄", value: "#F59E0B" },
  { name: "翠绿", value: "#10B981" },
  { name: "青", value: "#06B6D4" },
  { name: "紫", value: "#8B5CF6" },
  { name: "玫红", value: "#F43F5E" },
  { name: "橙", value: "#F97316" },
  { name: "灰", value: "#6B7280" },
] as const;

export type PaneId = "left" | "right";
