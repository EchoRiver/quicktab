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
}

export interface OperationResult {
  cancelled: boolean;
  succeeded: string[];
  skipped: string[];
  errors: string[];
  createdPaths: string[];
}

export type ConflictPolicy = "rename" | "overwrite" | "skip";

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

export interface AppSettings {
  favoriteGroups?: string[];
  theme: "system" | "dark" | "light";
  showHidden: boolean;
  defaultShell: "cmd" | "powershell" | "wt";
  viewMode: "list" | "grid";
  startMinimized: boolean;
  sidebarWidth?: number;
}

export interface TransferProgress {
  jobId: string;
  currentFile: string;
  transferredBytes: number;
  totalBytes: number;
  doneCount: number;
  totalCount: number;
  isMove: boolean;
  finished: boolean;
  cancelled: boolean;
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
