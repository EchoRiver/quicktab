import { record } from "./activity";
import { invoke } from "@tauri-apps/api/core";
import type {
  ClipboardFiles,
  ConflictPolicy,
  DriveInfo,
  FileEntry,
  GitStatusInfo,
  KnownFolders,
  OperationResult,
  SearchResultItem,
  TextPreview,
  TrashEntry,
} from "./types";

export const api = {
  listDir: (path: string, showHidden: boolean) =>
    invoke<FileEntry[]>("list_dir", { path, showHidden }),

  listDrives: () => invoke<DriveInfo[]>("list_drives"),

  getKnownFolders: () => invoke<KnownFolders>("get_known_folders"),

  getDiskFree: (path: string) => invoke<number | null>("get_disk_free", { path }),

  openPath: (path: string) => invoke<void>("open_path", { path }),

  revealInExplorer: (path: string) =>
    invoke<void>("reveal_in_explorer", { path }),

  openTerminal: (dirPath: string, shell: "cmd" | "powershell" | "wt" = "cmd") =>
    invoke<void>("open_terminal", { dirPath, shell }),

  openInVscode: (path: string) => invoke<void>("open_in_vscode", { path }),

  createDir: (parent: string, name: string) =>
    record("新建文件夹", parent + " / " + name, invoke<string>("create_dir", { parent, name })),

  createFile: (parent: string, name: string) =>
    record("新建文件", parent + " / " + name, invoke<string>("create_file", { parent, name })),

  batchRename: (changes: { path: string; newName: string }[]) =>
    record("批量重命名", changes[0]?.path ?? "", invoke<OperationResult>("batch_rename", { changes })),

  renameEntry: (path: string, newName: string) =>
    record("重命名", path + " → " + newName, invoke<string>("rename_entry", { path, newName })),

  deleteEntries: (paths: string[], permanent: boolean) =>
    record(permanent ? "永久删除" : "移入回收站", paths[0], invoke<OperationResult>("delete_entries", { paths, permanent })),

  copyOrMoveEntries: (
    sources: string[],
    destDir: string,
    isMove: boolean,
    conflict: ConflictPolicy = "rename"
  ) =>
    record(isMove ? "移动" : "复制", destDir, invoke<OperationResult>("copy_or_move_entries", {
      sources,
      destDir,
      isMove,
      conflict,
    })),

  copyOrMoveWithProgress: (
    jobId: string,
    sources: string[],
    destDir: string,
    isMove: boolean,
    conflict: ConflictPolicy = "rename"
  ) =>
    record(isMove ? "移动" : "复制", destDir, invoke<OperationResult>("copy_or_move_with_progress", {
      jobId,
      sources,
      destDir,
      isMove,
      conflict,
    })),

  restoreMove: (current: string, original: string) =>
    record("撤销移动", original, invoke<void>("restore_move", { current, original })),

  cancelTransfer: (jobId: string) =>
    invoke<void>("cancel_transfer", { jobId }),

  setClipboardFiles: (paths: string[], isCut: boolean) =>
    invoke<void>("set_clipboard_files", { paths, isCut }),

  getClipboardFiles: () =>
    invoke<ClipboardFiles>("get_clipboard_files"),

  readTextPreview: (path: string, maxBytes = 512 * 1024) =>
    invoke<TextPreview>("read_text_preview", { path, maxBytes }),

  loadAppJson: (name: string) =>
    invoke<string | null>("load_app_json", { name }),

  saveAppJson: (name: string, content: string) =>
    invoke<void>("save_app_json", { name, content }),

  pathExists: (path: string) => invoke<boolean>("path_exists", { path }),

  searchFiles: (root: string, query: string, maxResults = 80) =>
    invoke<SearchResultItem[]>("search_files", { root, query, maxResults }),

  isEverythingRunning: () => invoke<boolean>("is_everything_running"),

  getGitStatus: (dirPath: string) =>
    invoke<GitStatusInfo | null>("get_git_status", { dirPath }),

  openGitChangesTerminal: (repoRoot: string, shell: "cmd" | "powershell" | "wt" = "cmd") =>
    invoke<void>("open_git_changes_terminal", { repoRoot, shell }),

  watchDir: (paneId: string, path: string) =>
    invoke<void>("watch_dir", { paneId, path }),

  unwatchDir: (paneId: string) => invoke<void>("unwatch_dir", { paneId }),

  showNativeContextMenu: (path: string, paths?: string[]) =>
    invoke<void>("show_native_context_menu", { path, paths }),

  clearClipboardFiles: () => invoke<void>("clear_clipboard_files"),

  openRecycleBin: () => invoke<void>("open_recycle_bin"),

  listTrash: () => invoke<TrashEntry[]>("list_trash"),

  restoreTrash: (ids: string[]) => record("还原", "回收站", invoke<number>("restore_trash", { ids })),

  purgeTrash: (ids: string[]) => record("永久删除", "回收站", invoke<number>("purge_trash", { ids })),

  emptyTrash: () => record("清空", "回收站", invoke<number>("empty_trash")),

  getAutostart: () => invoke<boolean>("get_autostart"),

  setAutostart: (enabled: boolean, startMinimized: boolean) =>
    invoke<boolean>("set_autostart", { enabled, startMinimized }),

  hideWindow: () => invoke<void>("hide_window"),

  minimizeWindow: () => invoke<void>("minimize_window"),

  toggleMaximizeWindow: () => invoke<void>("toggle_maximize_window"),

  quitApp: () => invoke<void>("quit_app"),
};
