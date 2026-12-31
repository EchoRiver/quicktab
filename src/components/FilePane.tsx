import { createPortal } from "react-dom";
import { Computer, ComputerContext, computerItems } from "./Computer";
import { THIS_PC } from "../utils";
import { Monitor as ComputerIcon, ChevronRight } from "lucide-react";
import { BatchRename } from "./BatchRename";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { SHELL_THUMB_EXTS, Thumbnail } from "./Thumbnail";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Calculator,
  Check,
  Copy,
  ChevronDown,
  Eye,
  EyeOff,
  File,
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
  GitBranch,
  History,
  LayoutGrid,
  List,
  Pin,
  RefreshCw,
  Search,
  Terminal,
  X,
} from "lucide-react";
import { finishTransfer } from "../transfers";
import { transferWithConflict } from "../transferFlow";
import { BatchAttributesDialog } from "./BatchAttributes";
import { api } from "../api";
import { confirmDialog } from "../dialogs";
import { useStore } from "../store";
import { FolderIcon } from "./FolderIcon";
import { ModalShell } from "./Modals";
import type {
  ColumnWidths,
  EntryDetails,
  FileEntry,
  GitStatusInfo,
  PaneId,
  SortField,
} from "../types";
import {
  describeFileType,
  favoriteTarget,
  formatBytes,
  formatDate,
  formatDateTime,
  generateId,
  getParentPath,
  isArchiveExt,
  isSamePath,
  matchesFilter,
  normalizeWinPath,
  splitPathSegments,
  stripExtension,
  toForwardSlash,
} from "../utils";
import { ContextMenu, type ContextMenuState } from "./ContextMenu";

const byName = new Intl.Collator("zh-CN", { numeric: true });

interface FilePaneProps {
  addressHost?: HTMLElement | null;
  statusHost?: HTMLElement | null;
  paneId: PaneId;
  onPreview: (entry: FileEntry, allFiles: FileEntry[]) => void;
  onPromptInput: (opts: {
    title: string;
    placeholder?: string;
    defaultValue?: string;
    onConfirm: (val: string) => void;
  }) => void;
  onDropFilesToDir: (destDir: string, isCopy: boolean) => void;
  filterInputRef?: React.RefObject<HTMLInputElement>;
  pathInputRef?: React.RefObject<HTMLInputElement>;
}

const ROW_HEIGHT = 24;
const GRID_ROW_HEIGHT = 188;
const IMAGE_EXTS = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico"];
const DEFAULT_COLS: ColumnWidths = { type: 148, modified: 156, size: 96 };
const folderSizeCache = new Map<string, number>();

function getFileIcon(entry: FileEntry, pinColor?: string) {
  if (entry.isDir) {
    return <FolderIcon size={18} color={pinColor} />;
  }
  const e = entry.extension;
  if (IMAGE_EXTS.includes(e)) {
    return <FileImage size={18} className="shrink-0" style={{ color: "#10B981" }} />;
  }
  if (["mp4", "webm", "mov", "mkv", "avi"].includes(e)) {
    return <FileVideo size={18} className="shrink-0" style={{ color: "#8B5CF6" }} />;
  }
  if (["mp3", "wav", "ogg", "m4a", "flac"].includes(e)) {
    return <FileAudio size={18} className="shrink-0" style={{ color: "#D97706" }} />;
  }
  if (["zip", "rar", "7z", "tar", "gz", "iso"].includes(e)) {
    return <FileArchive size={18} className="shrink-0" style={{ color: "#B45309" }} />;
  }
  if (["xls", "xlsx", "csv", "tsv"].includes(e)) {
    return <FileSpreadsheet size={18} className="shrink-0" style={{ color: "#059669" }} />;
  }
  if (
    ["ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rs", "go", "java", "c", "cpp", "cs", "json", "html", "htm", "css", "scss", "sql", "sh", "bat", "cmd", "ps1", "xml", "yaml", "yml", "toml"].includes(e)
  ) {
    return <FileCode2 size={18} className="shrink-0" style={{ color: "#3B82F6" }} />;
  }
  if (["md", "txt", "log", "pdf", "doc", "docx", "rtf", "ppt", "pptx", "ini", "conf", "cfg", "env"].includes(e)) {
    return <FileText size={18} className="shrink-0" style={{ color: "var(--tf-muted)" }} />;
  }
  return <File size={18} className="shrink-0" style={{ color: "var(--tf-muted)" }} />;
}

function nextFreeName(entries: FileEntry[], base: string, ext = ""): string {
  const taken = new Set(entries.map((e) => e.name.toLowerCase()));
  if (!taken.has((base + ext).toLowerCase())) return base + ext;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base} (${i})${ext}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${base} (${Date.now()})${ext}`;
}

const PropertiesDialog: React.FC<{
  entry: FileEntry;
  onClose: () => void;
  onChanged: () => void;
}> = ({ entry, onClose, onChanged }) => {
  const [details, setDetails] = useState<EntryDetails | null>(null);
  const [error, setError] = useState("");
  const [readonly, setReadonly] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [system, setSystem] = useState(false);
  const [saving, setSaving] = useState(false);
  const { showToast } = useStore();

  useEffect(() => {
    let active = true;
    setDetails(null);
    setError("");
    api
      .getEntryDetails(entry.path)
      .then((d) => {
        if (!active) return;
        setDetails(d);
        setReadonly(d.readonly);
        setHidden(d.hidden);
        setSystem(d.system);
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [entry.path]);

  const dirty =
    details !== null &&
    (details.readonly !== readonly || details.hidden !== hidden || details.system !== system);

  const applyAttributes = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    try {
      await api.setEntryAttributes(entry.path, readonly, hidden, system);
      showToast("已更新文件属性", "success");
      onChanged();
      onClose();
    } catch (e) {
      showToast(String(e), "error");
    } finally {
      setSaving(false);
    }
  };

  const row = (label: string, value: React.ReactNode) => (
    <div className="grid grid-cols-[96px_1fr] gap-2 py-1 text-[14px]">
      <span style={{ color: "var(--tf-muted)" }}>{label}</span>
      <span className="break-all select-text">{value}</span>
    </div>
  );

  return (
    <ModalShell title="属性" onClose={onClose}>
      {error ? (
        <div style={{ color: "var(--tf-danger)" }}>{error}</div>
      ) : !details ? (
        <div className="py-6 text-center" style={{ color: "var(--tf-muted)" }}>
          正在读取属性…
        </div>
      ) : (
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 pb-2 mb-2" style={{ borderBottom: "1px solid var(--tf-border)" }}>
            {getFileIcon(entry)}
            <span className="font-semibold truncate text-[15px]">{details.name}</span>
          </div>
          {row("类型", describeFileType(entry.extension, details.isDir))}
          {row(
            "位置",
            <button
              className="text-left break-all cursor-pointer hover:underline"
              style={{ color: "var(--tf-accent)" }}
              title="在资源管理器中显示"
              onClick={() => void api.revealInExplorer(details.parent || details.path)}
            >
              {details.parent || details.path}
            </button>
          )}
          {row("大小", details.isDir ? "—" : `${formatBytes(details.size)}（${details.size.toLocaleString()} 字节）`)}
          {details.isDir &&
            row(
              "包含",
              `${details.folderFiles} 个文件，${details.folderDirs} 个文件夹（直接子项共 ${formatBytes(details.folderBytes)}）`
            )}
          {row("创建时间", formatDateTime(details.createdMs))}
          {row("修改时间", formatDateTime(details.modifiedMs))}
          {row("访问时间", formatDateTime(details.accessedMs))}
          {row("链接/重解析点", details.isReparse ? "是" : "否")}
          <div className="pt-2 mt-2 space-y-2" style={{ borderTop: "1px solid var(--tf-border)" }}>
            <div className="text-[14px] font-semibold">属性</div>
            <div className="flex flex-wrap gap-4 text-[14px]">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={readonly} onChange={(e) => setReadonly(e.target.checked)} className="accent-[var(--tf-accent)]" />
                只读
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} className="accent-[var(--tf-accent)]" />
                隐藏
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={system} onChange={(e) => setSystem(e.target.checked)} className="accent-[var(--tf-accent)]" />
                系统
              </label>
            </div>
            <div className="flex items-center justify-between pt-2">
              <button
                className="text-xs cursor-pointer hover:underline"
                style={{ color: "var(--tf-accent)" }}
                onClick={() => void api.openWith(details.path).catch((e) => showToast(String(e), "error"))}
              >
                选择打开方式…
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="px-3 h-8 rounded-md text-[14px] cursor-pointer hover:bg-[var(--tf-hover)]"
                  style={{ color: "var(--tf-muted)" }}
                  onClick={onClose}
                >
                  关闭
                </button>
                <button
                  type="button"
                  disabled={!dirty || saving}
                  className="px-3 h-8 rounded-md text-[14px] font-semibold cursor-pointer disabled:opacity-40"
                  style={{ background: "var(--tf-accent)", color: "#fff" }}
                  onClick={() => void applyAttributes()}
                >
                  {saving ? "应用中…" : "应用属性"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </ModalShell>
  );
};

export const FilePane: React.FC<FilePaneProps> = ({
  paneId,
  addressHost,
  statusHost,
  onPreview,
  onPromptInput,
  onDropFilesToDir,
  filterInputRef,
  pathInputRef,
}) => {
  const {
    activePane,
    splitEnabled,
    settings,
    clipboard,
    draggingPaths,
    dragHoverTarget,
    favorites,
    pinnedFolders,
    lastVisitedChild,
    refreshTick,
    revealPath,
    getActiveTab,
    setActivePane,
    navigate,
    addTab,
    goBack,
    goForward,
    goUp,
    setSort,
    setFilter,
    setSelectedPaths,
    setScrollTop,
    setClipboard,
    setDraggingPaths,
    setDragCursor,
    setDragHoverTarget,
    endPointerDrag,
    toggleFavorite,
    setRevealPath,
    bumpRefresh,
    pinFolder,
    unpinFolder,
    updateSettings,
    showToast,
    pushUndo,
    rightTabs,
    rightActiveTabId,
    selectTab,
    closeTab,
    closeLeftTabs,
    closeRightTabs,
    closeOtherTabs,
    reorderTabs,
    toggleTabPin,
  } = useStore();

  const tab = getActiveTab(paneId);
  const home = tab.path === THIS_PC;
  const system = React.useContext(ComputerContext);
  const pcItems = home ? computerItems(system,tab.filter) : null;
  const place = (host: HTMLElement | null | undefined, row: React.ReactNode) => host ? createPortal(row,host) : row;
  const refresh = () => home ? system.refresh() : void loadDir();
  const isFocused = activePane === paneId;

  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [diskFree, setDiskFree] = useState<number | null>(null);
  const [gitInfo, setGitInfo] = useState<GitStatusInfo | null>(null);

  const [editingPath, setEditingPath] = useState(false);
  const [pathDraft, setPathDraft] = useState(tab.path);

  const [renameItems, setRenameItems] = useState<FileEntry[]>([]);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const renameInputRef = useRef<HTMLInputElement>(null);

  const [creating, setCreating] = useState<{
    isDir: boolean;
    name: string;
    error: string;
  } | null>(null);
  const createInputRef = useRef<HTMLInputElement>(null);
  const creatingRef = useRef<{ isDir: boolean; name: string; error: string } | null>(null);
  creatingRef.current = creating;

  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const [anchorIndex, setAnchorIndex] = useState<number | null>(null);
  const [dropTargetDir, setDropTargetDir] = useState<string | null>(null);
  const suppressClickRef = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const tabHoverTimer = useRef<number | null>(null);
  const tabHoverId = useRef<string | null>(null);

  const [showHistory, setShowHistory] = useState(false);
  const [siblings, setSiblings] = useState<FileEntry[] | null>(null);
  const [showSiblings, setShowSiblings] = useState(false);
  const [rightTabMenu, setRightTabMenu] = useState<{ x: number; y: number; tabId: string; idx: number } | null>(null);
  const [detailsEntry, setDetailsEntry] = useState<FileEntry | null>(null);
  const [batchAttrPaths, setBatchAttrPaths] = useState<string[] | null>(null);
  const [colWidths, setColWidths] = useState<ColumnWidths>(settings.columnWidths ?? DEFAULT_COLS);
  const [folderSizes, setFolderSizes] = useState<Record<string, number | "loading" | "error">>({});
  const [marquee, setMarquee] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const suppressBlankClickRef = useRef(false);
  const archiveBusyRef = useRef(false);
  const filterContainerRef = useRef<HTMLDivElement>(null);
  const currentCrumbRef = useRef<HTMLButtonElement>(null);
  const typeAheadRef = useRef<{ buffer: string; timer: number | undefined }>({
    buffer: "",
    timer: undefined,
  });

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      if (tabHoverTimer.current) window.clearTimeout(tabHoverTimer.current);
      if (typeAheadRef.current.timer) window.clearTimeout(typeAheadRef.current.timer);
    };
  }, []);

  useEffect(() => {
    if (settings.columnWidths) setColWidths(settings.columnWidths);
  }, [settings.columnWidths]);

  // Close popovers on outside mouse-down
  useEffect(() => {
    if (!showHistory && !showSiblings && !rightTabMenu) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("[data-popover]")) return;
      setShowHistory(false);
      setShowSiblings(false);
      setRightTabMenu(null);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [showHistory, showSiblings, rightTabMenu]);

  const scrollParentRef = useRef<HTMLDivElement>(null);
  const pendingRestoreRef = useRef<number | null>(null);
  const scrollSaveRaf = useRef<number | null>(null);

  const clearTabHover = () => {
    if (tabHoverTimer.current) {
      window.clearTimeout(tabHoverTimer.current);
      tabHoverTimer.current = null;
    }
    tabHoverId.current = null;
  };

  const beginPointerDrag = (e: React.MouseEvent, entry: FileEntry) => {
    if (e.button !== 0 || renamingPath === entry.path) return;
    dragCleanupRef.current?.();
    const startX = e.clientX;
    const startY = e.clientY;
    const paths = selectedSet.has(entry.path) ? tab.selectedPaths : [entry.path];
    let started = false;

    const cleanup = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onCancel);
      dragCleanupRef.current = null;
      clearTabHover();
    };

    const onCancel = () => {
      cleanup();
      if (started) endPointerDrag();
    };

    const hasFolders = entry.isDir || (paths.length > 1 && selectedEntries.some((item) => item.isDir));
    const hitTestTarget = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      if (!el) return null;
      const tabEl = el.closest("[data-tab-switch]") as HTMLElement | null;
      if (tabEl?.dataset.tabSwitch) {
        return {
          kind: "tab" as const,
          tabId: tabEl.dataset.tabSwitch,
          pane: (tabEl.dataset.tabPane === "right" ? "right" : "left") as PaneId,
          path: tabEl.dataset.tabPath || "",
        };
      }
      const group = favoriteTarget(x, y);
      if (group !== undefined && (hasFolders || !el.closest("[data-drop-dir]"))) {
        return { kind: "favorite" as const, group };
      }
      if (el.closest("[data-drop-trash]")) {
        return { kind: "trash" as const };
      }
      const newTabEl = el.closest("[data-drop-new-tab]") as HTMLElement | null;
      if (newTabEl) {
        const pane = (newTabEl.dataset.dropNewTab === "right" ? "right" : "left") as PaneId;
        return { kind: "new-tab" as const, pane };
      }
      const dirEl = el.closest("[data-drop-dir]") as HTMLElement | null;
      const dirPath = dirEl?.dataset.dropDir;
      if (dirPath && !paths.some((p) => isSamePath(p, dirPath))) {
        return { kind: "dir" as const, path: dirPath };
      }
      return null;
    };

    const onMove = (me: MouseEvent) => {
      if (!started) {
        if (Math.hypot(me.clientX - startX, me.clientY - startY) < 6) return;
        started = true;
        setDraggingPaths(paths);
      }
      setDragCursor({ x: me.clientX, y: me.clientY });
      const target = hitTestTarget(me.clientX, me.clientY);
      setDragHoverTarget(target);
      if (target?.kind === "tab") {
        if (tabHoverId.current !== target.tabId) {
          clearTabHover();
          tabHoverId.current = target.tabId;
          const tabId = target.tabId;
          const pane = target.pane;
          tabHoverTimer.current = window.setTimeout(() => {
            selectTab(tabId, pane);
            tabHoverTimer.current = null;
          }, 400);
        }
      } else if (tabHoverId.current) {
        clearTabHover();
      }
    };

    const onUp = async (ue: MouseEvent) => {
      cleanup();
      if (!started) return;

      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 80);

      const target = hitTestTarget(ue.clientX, ue.clientY);
      if (target?.kind === "favorite") {
        endPointerDrag();
        const filePaths = new Set(entries.filter((item) => !item.isDir).map((item) => item.path));
        useStore.getState().addFavorites(paths, target.group, filePaths);
      } else if (target?.kind === "tab") {
        endPointerDrag();
        if (target.path) onDropFilesToDir(target.path, ue.ctrlKey);
      } else if (target?.kind === "new-tab") {
        endPointerDrag();
        const dirs: string[] = [];
        for (const p of paths) {
          try {
            if (await api.pathExists(p)) dirs.push(p);
          } catch {
            // ignore
          }
        }
        if (dirs.length === 0) {
          showToast("请拖入文件夹以新建标签页", "info");
        } else {
          for (const d of dirs) addTab(d, target.pane);
          showToast(
            dirs.length === 1 ? "已在新标签页打开" : `已打开 ${dirs.length} 个新标签页`,
            "success"
          );
        }
      } else if (target?.kind === "trash") {
        endPointerDrag();
        try {
          const res = await api.deleteEntries(paths, false);
          if (res.errors.length > 0) showToast(res.errors[0], "error");
          else if (res.succeeded.length > 0) {
            pushUndo({ kind: "delete", paths: res.succeeded });
            showToast(`已移入回收站 ${res.succeeded.length} 项`, "success", {
              label: "撤销",
              run: async () => {
                try {
                  const n = await api.restoreRecentTrash(res.succeeded);
                  showToast(n > 0 ? `已还原 ${n} 项` : "回收站中找不到可还原的记录", n > 0 ? "success" : "info");
                  useStore.getState().bumpRefresh();
                } catch (e) {
                  showToast(String(e), "error");
                }
              },
            });
          }
        } catch (err) {
          showToast(String(err), "error");
        }
        setSelectedPaths([], paneId);
      } else if (target?.kind === "dir") {
        onDropFilesToDir(target.path, ue.ctrlKey);
        endPointerDrag();
      } else {
        endPointerDrag();
      }
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onCancel);
  };

  const requestId = useRef(0);
  const loadDir = useCallback(async () => {
    const active = () => isSamePath(useStore.getState().getActiveTab(paneId)?.path || "", tab.path);
    if (!active()) return;
    const id = ++requestId.current;
    if (tab.path === THIS_PC) {
      setLoading(false);
      setError(null);
      setDiskFree(null);
      setGitInfo(null);
      return;
    }
    const current = () => id === requestId.current && active();
    setLoading(true);
    setError(null);
    try {
      const list = await api.listDir(tab.path, settings.showHidden);
      if (!current()) return;
      setEntries(list);
      const restore = pendingRestoreRef.current;
      if (restore !== null && restore > 0) {
        pendingRestoreRef.current = null;
        window.setTimeout(() => {
          const el = scrollParentRef.current;
          if (el) el.scrollTop = restore;
        }, 0);
      }
      void api.getDiskFree(tab.path).catch(() => null).then((free) => {
        if (current()) setDiskFree(free);
      });
      void api.getGitStatus(tab.path).catch(() => null).then((info) => {
        if (current()) setGitInfo(info);
      });
    } catch (e) {
      if (!current()) return;
      setError(String(e));
      setEntries([]);
    } finally {
      if (current()) setLoading(false);
    }
  }, [tab.path, settings.showHidden, paneId]);

  useEffect(() => {
    setPathDraft(tab.path);
    setEntries([]);
    setAnchorIndex(null);
    setCreating(null);
    setRenamingPath(null);
    setShowHistory(false);
    setShowSiblings(false);
    setSiblings(null);
    pendingRestoreRef.current = tab.scrollTop || null;
    const el = scrollParentRef.current;
    if (el) el.scrollTop = 0;
    void loadDir();
    if (tab.path === THIS_PC) return;
    void api.watchDir(paneId, tab.path);
    return () => {
      void api.unwatchDir(paneId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.path, paneId, loadDir]);

  // Reload on global refresh signal (after transfers, undo, recycle bin restore)
  useEffect(() => {
    if (refreshTick > 0) void loadDir();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick]);

  // Real-time external change refresh
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    listen<{ paneId: string; path: string }>("dir-changed", (ev) => {
      if (ev.payload.paneId === paneId && isSamePath(ev.payload.path, tab.path)) {
        void loadDir();
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [paneId, tab.path, loadDir]);

  // Scroll current breadcrumb segment into view
  useEffect(() => {
    currentCrumbRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tab.path]);

  // Sort & filter (with Chinese pinyin initials + pinned-in-dir folders always on top!)
  const sortedEntries = useMemo(() => {
    const dirMult = tab.sortOrder === "asc" ? 1 : -1;
    return [...entries].sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      if (a.isDir && b.isDir) {
        const aPin = pinnedFolders[a.path.toLowerCase()]?.pinInDir ? 1 : 0;
        const bPin = pinnedFolders[b.path.toLowerCase()]?.pinInDir ? 1 : 0;
        if (aPin !== bPin) return bPin - aPin;
      }
      switch (tab.sortBy) {
        case "modified":
          return (a.modifiedMs - b.modifiedMs) * dirMult;
        case "size":
          return (a.size - b.size) * dirMult;
        case "type":
          return describeFileType(a.extension, a.isDir).localeCompare(describeFileType(b.extension, b.isDir), "zh-CN") * dirMult || byName.compare(a.name, b.name) * dirMult;
        default:
          return byName.compare(a.name, b.name) * dirMult;
      }
    });
  }, [entries, tab.sortBy, tab.sortOrder, pinnedFolders]);

  const query = tab.filter.trim();
  const visibleEntries = useMemo(
    () => (query ? sortedEntries.filter((entry) => matchesFilter(entry.name, query)) : sortedEntries),
    [sortedEntries, query]
  );
  const grid = settings.viewMode === "grid";
  const [paneWidth, setPaneWidth] = useState(0);
  React.useLayoutEffect(() => {
    const el = scrollParentRef.current;
    if (!el) return;
    const measure = () => setPaneWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const columns = grid ? Math.max(1, Math.floor((paneWidth - 20) / 140)) : 1;
  const showDate = paneWidth >= 430;
  const showType = paneWidth >= 560;

  // Highlight last visited child folder when returning via Back/Up
  useEffect(() => {
    const childPath = lastVisitedChild[tab.path.toLowerCase()];
    if (!childPath || visibleEntries.length === 0) return;
    const idx = visibleEntries.findIndex((e) => isSamePath(e.path, childPath));
    if (idx >= 0 && tab.selectedPaths.length === 0) {
      setSelectedPaths([visibleEntries[idx].path], paneId);
      virtualizer.scrollToIndex(Math.floor(idx / columns), { align: "center" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.path, visibleEntries.length]);

  // Reveal a path requested by search or other panes (select + scroll once loaded)
  useEffect(() => {
    if (!revealPath || visibleEntries.length === 0) return;
    const idx = visibleEntries.findIndex((e) => isSamePath(e.path, revealPath));
    if (idx < 0) return;
    setSelectedPaths([visibleEntries[idx].path], paneId);
    setAnchorIndex(idx);
    virtualizer.scrollToIndex(Math.floor(idx / columns), { align: "center" });
    setRevealPath(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealPath, visibleEntries.length, columns]);

  const virtualizer = useVirtualizer({
    count: Math.ceil(visibleEntries.length / columns),
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => (grid ? GRID_ROW_HEIGHT : ROW_HEIGHT),
    overscan: grid ? 2 : 12,
  });

  React.useLayoutEffect(() => {
    virtualizer.measure();
  }, [grid, columns]);

  // Auto-select stem ONLY (without extension) when F2 rename starts
  useEffect(() => {
    if (!renamingPath) return;
    const timer = window.setTimeout(() => {
      const inp = renameInputRef.current;
      if (!inp) return;
      inp.focus();
      const target = entries.find((e) => e.path === renamingPath);
      if (target && !target.isDir) {
        const dotIdx = renameDraft.lastIndexOf(".");
        if (dotIdx > 0) inp.setSelectionRange(0, dotIdx);
        else inp.select();
      } else {
        inp.select();
      }
    }, 10);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renamingPath]);

  // Focus the inline creation input and select the file stem
  useEffect(() => {
    if (!creating) return;
    const timer = window.setTimeout(() => {
      const inp = createInputRef.current;
      if (!inp) return;
      inp.focus();
      const dot = !creating.isDir ? creating.name.lastIndexOf(".") : -1;
      if (dot > 0) inp.setSelectionRange(0, dot);
      else inp.select();
    }, 10);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [creating !== null]);

  const selectedSet = useMemo(() => new Set(tab.selectedPaths), [tab.selectedPaths]);
  const cutSet = useMemo(
    () => (clipboard?.mode === "cut" ? new Set(clipboard.paths) : new Set<string>()),
    [clipboard]
  );

  const selectedEntries = useMemo(
    () => (selectedSet.size ? visibleEntries.filter((e) => selectedSet.has(e.path)) : []),
    [visibleEntries, selectedSet]
  );

  const selectedTotalSize = useMemo(
    () => selectedEntries.reduce((acc, e) => acc + (e.isDir ? 0 : e.size), 0),
    [selectedEntries]
  );

  const startRename = useCallback((entry: FileEntry) => {
    setRenamingPath(entry.path);
    setRenameDraft(entry.name);
  }, []);

  const startCreate = useCallback(
    (isDir: boolean, presetBase?: string) => {
      setRenamingPath(null);
      const name = isDir
        ? nextFreeName(entries, "新建文件夹")
        : nextFreeName(entries, presetBase || "新建文本文档", ".txt");
      setCreating({ isDir, name, error: "" });
      setSelectedPaths([], paneId);
      window.setTimeout(() => scrollParentRef.current?.scrollTo({ top: 0 }), 0);
    },
    [entries, paneId, setSelectedPaths]
  );

  const commitCreate = async () => {
    const current = creatingRef.current;
    if (!current) return;
    const name = current.name.trim();
    if (!name) {
      creatingRef.current = null;
      setCreating(null);
      return;
    }
    try {
      const p = current.isDir
        ? await api.createDir(tab.path, name)
        : await api.createFile(tab.path, name);
      creatingRef.current = null;
      setCreating(null);
      await loadDir();
      setSelectedPaths([p], paneId);
      showToast(`已新建「${name}」`, "success");
    } catch (e) {
      if (creatingRef.current) {
        const next = { ...current, error: String(e) };
        creatingRef.current = next;
        setCreating(next);
      }
      showToast(String(e), "error");
    }
  };

  const commitRename = async () => {
    if (!renamingPath) return;
    const oldPath = renamingPath;
    const newName = renameDraft.trim();
    const entry = entries.find((e) => e.path === oldPath);
    setRenamingPath(null);
    if (!newName || !entry || newName === entry.name) return;
    try {
      const newPath = await api.renameEntry(oldPath, newName);
      pushUndo({ kind: "rename", from: oldPath, to: newPath });
      setSelectedPaths([newPath], paneId);
      await loadDir();
      showToast("已重命名 (Ctrl+Z 可撤销)", "success");
    } catch (e) {
      showToast(String(e), "error");
    }
  };

  const handleOpenEntry = async (entry: FileEntry) => {
    if (entry.isDir) {
      navigate(entry.path, paneId);
    } else {
      try {
        await api.openPath(entry.path);
      } catch (e) {
        showToast(String(e), "error");
      }
    }
  };

  const handleDelete = async (paths: string[], permanent = false) => {
    if (paths.length === 0) return;
    if (permanent) {
      const names = paths.slice(0, 5).map((p) => p.split(/[\\/]/).pop() || p);
      const ok = await confirmDialog({
        title: "永久删除",
        message: `确定永久删除这 ${paths.length} 项吗？此操作无法撤销。`,
        detail: names.join("、") + (paths.length > names.length ? ` 等 ${paths.length} 项` : ""),
        confirmLabel: "永久删除",
        danger: true,
      });
      if (!ok) return;
    }
    try {
      const res = await api.deleteEntries(paths, permanent);
      if (res.errors.length > 0) {
        const suffix = res.errors.length > 1 ? `（另有 ${res.errors.length - 1} 条错误，详见任务中心）` : "";
        showToast(`删除出错: ${res.errors[0]}${suffix}`, "error");
      } else if (res.succeeded.length > 0) {
        if (permanent) {
          showToast(`已永久删除 ${res.succeeded.length} 项`, "success");
        } else {
          pushUndo({ kind: "delete", paths: res.succeeded });
          const undoPaths = res.succeeded;
          showToast(`已移入回收站 ${res.succeeded.length} 项（Ctrl+Z 可撤销）`, "success", {
            label: "撤销",
            run: async () => {
              try {
                const n = await api.restoreRecentTrash(undoPaths);
                showToast(n > 0 ? `已还原 ${n} 项` : "回收站中找不到可还原的记录", n > 0 ? "success" : "info");
                useStore.getState().bumpRefresh();
              } catch (err) {
                showToast(String(err), "error");
              }
            },
          });
        }
      }
      setSelectedPaths([], paneId);
      await loadDir();
    } catch (e) {
      showToast(String(e), "error");
    }
  };

  const handlePaste = async () => {
    let sources: string[] = [];
    let isMove = false;
    try {
      const sys = await api.getClipboardFiles();
      if (sys.paths.length > 0) {
        sources = sys.paths;
        isMove = sys.isCut;
      }
    } catch {
      // ignore system clipboard failure and fallback to internal clipboard
    }
    if (sources.length === 0 && clipboard && clipboard.paths.length > 0) {
      sources = clipboard.paths;
      isMove = clipboard.mode === "cut";
    }
    if (sources.length === 0) return;

    const res = await transferWithConflict(sources, tab.path, isMove);
    if (!res) return;
    const clean = (res.skipped?.length ?? 0) === 0 && (res.errors?.length ?? 0) === 0;
    if (isMove && clean) {
      setClipboard(null);
      void api.clearClipboardFiles().catch(() => {});
    }
    await loadDir();
  };

  const copyToClipboardText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`已复制${label}`, "success");
    } catch {
      showToast("复制失败", "error");
    }
  };

  const handleContextAction = async (action: string, payload?: unknown) => {
    if (!ctxMenu) return;
    const target = ctxMenu.target;
    const batchPaths =
      target && selectedSet.has(target.path)
        ? tab.selectedPaths
        : target
          ? [target.path]
          : [];

    switch (action) {
      case "open":
        if (target) await handleOpenEntry(target);
        break;
      case "openWith":
        if (target) {
          try {
            await api.openWith(target.path);
          } catch (e) {
            showToast(String(e), "error");
          }
        }
        break;
      case "openNewTab":
        if (target?.isDir) addTab(target.path, paneId, false);
        break;
      case "preview":
        if (target && !target.isDir) onPreview(target, visibleEntries);
        break;
      case "properties":
        if (target) setDetailsEntry(target);
        break;
      case "copy":
        if (batchPaths.length) {
          setClipboard({ paths: batchPaths, mode: "copy" });
          void api.setClipboardFiles(batchPaths, false).catch(() => {});
          showToast(`已复制 ${batchPaths.length} 项（已同步系统剪贴板）`);
        }
        break;
      case "cut":
        if (batchPaths.length) {
          setClipboard({ paths: batchPaths, mode: "cut" });
          void api.setClipboardFiles(batchPaths, true).catch(() => {});
          showToast(`已剪切 ${batchPaths.length} 项（已同步系统剪贴板）`);
        }
        break;
      case "paste":
        await handlePaste();
        break;
      case "moveToNewFolder":
        if (batchPaths.length) {
          onPromptInput({
            title: "将选中项移入新建文件夹",
            placeholder: "输入新文件夹名称",
            defaultValue: "新建文件夹",
            onConfirm: async (name) => {
              try {
                const newDir = await api.createDir(tab.path, name);
                await transferWithConflict(batchPaths, newDir, true);
                await loadDir();
              } catch (e) {
                showToast(String(e), "error");
              }
            },
          });
        }
        break;
      case "rename":
        if (batchPaths.length > 1 && selectedEntries.length > 1) setRenameItems(selectedEntries);
        else if (target) startRename(target);
        break;
      case "delete":
        await handleDelete(batchPaths, false);
        break;
      case "copyPath":
        await copyToClipboardText(batchPaths.join("\n"), "完整路径 (\\)");
        break;
      case "copyPathForward":
        await copyToClipboardText(batchPaths.map(toForwardSlash).join("\n"), "正斜杠路径 (/)");
        break;
      case "copyName":
        if (target) await copyToClipboardText(target.name, "文件名");
        break;
      case "copyNameNoExt":
        if (target) await copyToClipboardText(stripExtension(target.name, target.isDir), "无扩展名文件名");
        break;
      case "copyNameList":
        if (batchPaths.length) {
          await copyToClipboardText(
            batchPaths.map((p) => p.split(/[\\/]/).pop() || p).join("\n"),
            `文件名列表（${batchPaths.length} 项）`
          );
        }
        break;
      case "compressZip":
        await runArchiveCreate(batchPaths);
        break;
      case "extractHere":
        if (target && !target.isDir) await runArchiveExtract(target.path, false);
        break;
      case "extractToFolder":
        if (target && !target.isDir) await runArchiveExtract(target.path, true);
        break;
      case "batchAttributes":
        if (batchPaths.length) setBatchAttrPaths(batchPaths);
        break;
      case "folderColor":
        if (target && typeof payload === "string") useStore.getState().setFolderColor(target.path, payload);
        break;
      case "pinTop":
        if (target?.isDir) {
          const existing = pinnedFolders[target.path.toLowerCase()];
          if (existing?.pinTopBar) unpinFolder(target.path, "top");
          else pinFolder(target.path, existing?.color || "", true, false);
        }
        break;
      case "pinInDir":
        if (target?.isDir) {
          const existing = pinnedFolders[target.path.toLowerCase()];
          if (existing?.pinInDir) unpinFolder(target.path, "dir");
          else pinFolder(target.path, existing?.color || "", false, true);
        }
        break;
      case "unpinAll":
        if (target?.isDir) unpinFolder(target.path, "all");
        break;
      case "toggleFavorite":
        if (target?.isDir) toggleFavorite(target.path);
        break;
      case "openCmd":
        await api.openTerminal(target?.isDir ? target.path : tab.path, settings.defaultShell);
        break;
      case "openCmdDir":
        await api.openTerminal(tab.path, settings.defaultShell);
        break;
      case "openVscode":
        if (target) await api.openInVscode(target.path);
        break;
      case "revealExplorer":
        if (target) await api.revealInExplorer(target.path);
        break;
      case "revealDirExplorer":
        await api.revealInExplorer(tab.path);
        break;
      case "copyDirPath":
        await copyToClipboardText(tab.path, "当前目录路径 (\\)");
        break;
      case "copyDirPathForward":
        await copyToClipboardText(toForwardSlash(tab.path), "正斜杠目录路径 (/)");
        break;
      case "newFolder":
        startCreate(true);
        break;
      case "newTextFile":
        startCreate(false, "新建文本文档");
        break;
      case "newFile":
        startCreate(false);
        break;
      case "refresh":
        await loadDir();
        break;
      case "openGitRoot":
        if (gitInfo?.root) navigate(gitInfo.root, paneId);
        break;
      case "openGitChanges":
        if (gitInfo?.root) {
          await api.openGitChangesTerminal(gitInfo.root, settings.defaultShell);
        }
        break;
      case "nativeMenu":
        if (target) {
          try {
            await api.showNativeContextMenu(target.path, batchPaths);
          } catch (e) {
            showToast(String(e), "error");
          }
        }
        break;
      case "nativeMenuDir":
        try {
          await api.showNativeContextMenu(tab.path);
        } catch (e) {
          showToast(String(e), "error");
        }
        break;
    }
  };

  useEffect(() => {
    const handle = (e:Event) => {
      if (!isFocused) return;
      const action = (e as CustomEvent<string>).detail;
      if (action === "address") {
        setPathDraft(tab.path);
        setEditingPath(true);
        requestAnimationFrame(()=>pathInputRef?.current?.select());
      }
      if (action === "refresh") refresh();
      if (!home && (action === "folder" || action === "text")) startCreate(action==="folder");
    };
    window.addEventListener("explorer-action",handle);
    return ()=>window.removeEventListener("explorer-action",handle);
  });

  // Expose pane-specific commands via keyboard listener when focused
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        !isFocused ||
        document.querySelector('[aria-modal="true"],[role="menu"]')
      )
        return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (home) {
        if (e.key === "F5") { e.preventDefault(); system.refresh(); }
        if (e.altKey && e.key === "ArrowLeft") { e.preventDefault(); goBack(paneId); }
        if (e.altKey && e.key === "ArrowRight") { e.preventDefault(); goForward(paneId); }
        return;
      }
      const moveSelection = (nextIdx: number, extend: boolean) => {
        if (visibleEntries.length === 0) return;
        const clamped = Math.max(0, Math.min(visibleEntries.length - 1, nextIdx));
        if (extend) {
          const curIdx =
            tab.selectedPaths.length > 0
              ? visibleEntries.findIndex((x) => x.path === tab.selectedPaths[tab.selectedPaths.length - 1])
              : clamped;
          const base = anchorIndex ?? (curIdx >= 0 ? curIdx : clamped);
          const start = Math.min(base, clamped);
          const end = Math.max(base, clamped);
          setSelectedPaths(visibleEntries.slice(start, end + 1).map((x) => x.path), paneId);
          if (anchorIndex === null) setAnchorIndex(base);
        } else {
          setSelectedPaths([visibleEntries[clamped].path], paneId);
          setAnchorIndex(clamped);
        }
        virtualizer.scrollToIndex(Math.floor(clamped / columns), { align: "auto" });
      };

      const currentIdx = () => {
        if (tab.selectedPaths.length === 0) return -1;
        const last = tab.selectedPaths[tab.selectedPaths.length - 1];
        return visibleEntries.findIndex((x) => x.path === last);
      };

      const isNavKey = ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End", "PageDown", "PageUp"].includes(e.key);

      if (e.key === "F5") {
        e.preventDefault();
        void loadDir();
      } else if (e.key === "F2" && selectedEntries.length > 1) {
        e.preventDefault();
        setRenameItems(selectedEntries);
      } else if (e.key === "F2" && selectedEntries.length === 1) {
        e.preventDefault();
        startRename(selectedEntries[0]);
      } else if (e.key === "Delete") {
        e.preventDefault();
        void handleDelete(tab.selectedPaths, e.shiftKey);
      } else if (e.key === "Backspace" || (e.altKey && e.key === "ArrowUp")) {
        e.preventDefault();
        goUp(paneId);
      } else if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        goBack(paneId);
      } else if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        goForward(paneId);
      } else if (isNavKey && !e.altKey) {
        if (visibleEntries.length === 0) {
          e.preventDefault();
          return;
        }
        e.preventDefault();
        const cur = currentIdx();
        const pageRows = Math.max(1, Math.floor((scrollParentRef.current?.clientHeight || 400) / (grid ? GRID_ROW_HEIGHT : ROW_HEIGHT)));
        let next = cur < 0 ? 0 : cur;
        switch (e.key) {
          case "ArrowDown":
            next = cur < 0 ? 0 : cur + columns;
            break;
          case "ArrowUp":
            next = cur < 0 ? 0 : cur - columns;
            break;
          case "ArrowLeft":
            if (!grid) return;
            next = cur < 0 ? 0 : cur - 1;
            break;
          case "ArrowRight":
            if (!grid) return;
            next = cur < 0 ? 0 : cur + 1;
            break;
          case "Home":
            next = 0;
            break;
          case "End":
            next = visibleEntries.length - 1;
            break;
          case "PageDown":
            next = (cur < 0 ? 0 : cur) + pageRows * columns;
            break;
          case "PageUp":
            next = (cur < 0 ? 0 : cur) - pageRows * columns;
            break;
        }
        moveSelection(next, e.shiftKey);
      } else if (e.key === "Enter" && selectedEntries.length === 1) {
        e.preventDefault();
        void handleOpenEntry(selectedEntries[0]);
      } else if (e.altKey && e.key === "Enter" && selectedEntries.length === 1) {
        e.preventDefault();
        setDetailsEntry(selectedEntries[0]);
      } else if (e.ctrlKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelectedPaths(visibleEntries.map((x) => x.path), paneId);
      } else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        if (tab.selectedPaths.length > 0) {
          void copyToClipboardText(tab.selectedPaths.join("\n"), "完整路径");
        }
      } else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        startCreate(true);
      } else if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "c") {
        if (tab.selectedPaths.length > 0) {
          setClipboard({ paths: tab.selectedPaths, mode: "copy" });
          void api.setClipboardFiles(tab.selectedPaths, false).catch(() => {});
          showToast(`已复制 ${tab.selectedPaths.length} 项（已同步系统剪贴板）`);
        }
      } else if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "x") {
        if (tab.selectedPaths.length > 0) {
          setClipboard({ paths: tab.selectedPaths, mode: "cut" });
          void api.setClipboardFiles(tab.selectedPaths, true).catch(() => {});
          showToast(`已剪切 ${tab.selectedPaths.length} 项（已同步系统剪贴板）`);
        }
      } else if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "v") {
        void handlePaste();
      } else if (e.key === "Escape") {
        if (creating) {
          setCreating(null);
        } else if (clipboard?.mode === "cut") {
          setClipboard(null);
        }
      } else if (e.key === " " && selectedEntries.length >= 1) {
        e.preventDefault();
        onPreview(selectedEntries[0], visibleEntries);
      } else if (
        e.key.length === 1 &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        e.key !== " " &&
        visibleEntries.length > 0
      ) {
        // Type-ahead: jump to the next item whose name starts with the typed prefix
        const ta = typeAheadRef.current;
        if (ta.timer) window.clearTimeout(ta.timer);
        ta.buffer += e.key.toLowerCase();
        ta.timer = window.setTimeout(() => {
          typeAheadRef.current.buffer = "";
        }, 900);
        const prefix = ta.buffer;
        const cur = currentIdx();
        const ordered = [
          ...visibleEntries.slice(cur + 1),
          ...visibleEntries.slice(0, cur + 1),
        ];
        const hit = ordered.find((item) => item.name.toLowerCase().startsWith(prefix));
        if (hit) {
          const idx = visibleEntries.findIndex((x) => x.path === hit.path);
          if (idx >= 0) moveSelection(idx, false);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const handleRowClick = (e: React.MouseEvent, entry: FileEntry, idx: number) => {
    setActivePane(paneId);
    setCtxMenu(null);
    if (e.shiftKey && anchorIndex !== null) {
      const start = Math.min(anchorIndex, idx);
      const end = Math.max(anchorIndex, idx);
      const range = visibleEntries.slice(start, end + 1).map((x) => x.path);
      setSelectedPaths(range, paneId);
    } else if (e.ctrlKey) {
      const next = selectedSet.has(entry.path)
        ? tab.selectedPaths.filter((p) => p !== entry.path)
        : [...tab.selectedPaths, entry.path];
      setSelectedPaths(next, paneId);
      setAnchorIndex(idx);
    } else {
      setSelectedPaths([entry.path], paneId);
      setAnchorIndex(idx);
      if (settings.singleClickOpen && !suppressClickRef.current) {
        void handleOpenEntry(entry);
      }
    }
  };

  const handleRowContextMenu = async (
    e: React.MouseEvent,
    entry: FileEntry | null
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setActivePane(paneId);
    if (entry && !selectedSet.has(entry.path)) {
      setSelectedPaths([entry.path], paneId);
      const idx = visibleEntries.findIndex((x) => x.path === entry.path);
      if (idx >= 0) setAnchorIndex(idx);
    }

    // Shift + Right-Click: Pop up Windows native IContextMenu on demand!
    if (e.shiftKey) {
      setCtxMenu(null);
      const p = entry ? entry.path : tab.path;
      const batch =
        entry && selectedSet.has(entry.path)
          ? tab.selectedPaths
          : entry
            ? [entry.path]
            : [tab.path];
      try {
        await api.showNativeContextMenu(p, batch);
      } catch (err) {
        showToast(String(err), "error");
      }
      return;
    }

    setCtxMenu({
      x: e.clientX,
      y: e.clientY,
      target: entry,
      dirPath: tab.path,
    });
  };

  const visibleCols = settings.visibleColumns ?? { type: true, modified: true, size: true };

  const folderSizeLabel = (entry: FileEntry): string => {
    const v = folderSizeOf(entry);
    if (v === undefined || v === "loading") return "…";
    if (v === "error") return "—";
    return formatBytes(v as number);
  };

  const startColResize = (col: keyof ColumnWidths, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = colWidths[col];
    let latest = { ...colWidths };
    const onMove = (ev: MouseEvent) => {
      const w = Math.max(56, Math.min(420, Math.round(startW + (ev.clientX - startX))));
      latest = { ...latest, [col]: w };
      setColWidths(latest);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      updateSettings({ columnWidths: latest });
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const resetColWidth = (col: keyof ColumnWidths) => {
    const next = { ...colWidths, [col]: DEFAULT_COLS[col] };
    setColWidths(next);
    updateSettings({ columnWidths: next });
  };

  const folderSizeOf = (entry: FileEntry): number | "loading" | "error" | undefined => {
    if (!settings.showFolderSizes) return undefined;
    const key = `${entry.path}|${entry.modifiedMs}`;
    const cached = folderSizeCache.get(key);
    if (cached !== undefined) return cached;
    return folderSizes[key];
  };

  // On-demand recursive folder sizes with a small worker pool (2 at a time).
  useEffect(() => {
    if (!settings.showFolderSizes) return;
    const queue = visibleEntries
      .filter((e) => e.isDir)
      .filter((e) => folderSizeCache.get(`${e.path}|${e.modifiedMs}`) === undefined)
      .slice(0, 400);
    if (queue.length === 0) return;
    let cancelled = false;
    let cursor = 0;
    const worker = async () => {
      while (!cancelled && cursor < queue.length) {
        const entry = queue[cursor++];
        const key = `${entry.path}|${entry.modifiedMs}`;
        if (folderSizeCache.has(key)) continue;
        setFolderSizes((prev) => (prev[key] ? prev : { ...prev, [key]: "loading" }));
        try {
          const res = await api.getFolderSize(entry.path);
          folderSizeCache.set(key, res.bytes);
          if (!cancelled) setFolderSizes((prev) => ({ ...prev, [key]: res.bytes }));
        } catch {
          if (!cancelled) setFolderSizes((prev) => ({ ...prev, [key]: "error" }));
        }
      }
    };
    void worker();
    void worker();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.showFolderSizes, visibleEntries]);

  const runArchiveCreate = async (paths: string[]) => {
    if (paths.length === 0 || archiveBusyRef.current) return;
    archiveBusyRef.current = true;
    try {
      const first = paths[0].split(/[\\/]/).pop() || "打包";
      const base = paths.length === 1 ? stripExtension(first, false) : "压缩包";
      const zipName = nextFreeName(entries, base, ".zip");
      const dest = `${tab.path.replace(/[\\/]+$/, "")}\\${zipName}`;
      const bytes = await api.archiveCreate(dest, paths);
      showToast(`已创建「${zipName}」（${formatBytes(bytes)}）`, "success");
      await loadDir();
      setSelectedPaths([dest], paneId);
    } catch (e) {
      showToast(String(e), "error");
    } finally {
      archiveBusyRef.current = false;
    }
  };

  const runArchiveExtract = async (archivePath: string, toFolder: boolean) => {
    if (archiveBusyRef.current) return;
    archiveBusyRef.current = true;
    try {
      const name = archivePath.split(/[\\/]/).pop() || "archive";
      let dest = tab.path;
      if (toFolder) {
        const folderName = nextFreeName(entries, stripExtension(name, false));
        dest = await api.createDir(tab.path, folderName);
      }
      const count = await api.archiveExtract(archivePath, dest);
      showToast(`已解压 ${count} 个文件${toFolder ? `到「${dest.split(/[\\/]/).pop()}」` : "到当前目录"}`, "success");
      await loadDir();
      if (toFolder) setSelectedPaths([dest], paneId);
    } catch (e) {
      showToast(String(e), "error");
    } finally {
      archiveBusyRef.current = false;
    }
  };

  // Marquee (rubber-band) selection starting on blank space
  const onBlankMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (!(target === e.currentTarget || target.dataset.blank === "1")) return;
    if (renamingPath || creating) return;
    const host = paneRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const additive = e.ctrlKey || e.metaKey;
    const baseSelection = tab.selectedPaths;
    let active = false;
    const onMove = (me: MouseEvent) => {
      if (!active && Math.hypot(me.clientX - startX, me.clientY - startY) < 5) return;
      active = true;
      const left = Math.min(startX, me.clientX);
      const top = Math.min(startY, me.clientY);
      setMarquee({
        left: left - rect.left,
        top: top - rect.top,
        width: Math.abs(me.clientX - startX),
        height: Math.abs(me.clientY - startY),
      });
    };
    const onUp = (me: MouseEvent) => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setMarquee(null);
      if (!active) return;
      suppressBlankClickRef.current = true;
      window.setTimeout(() => {
        suppressBlankClickRef.current = false;
      }, 140);
      const box = {
        left: Math.min(startX, me.clientX),
        top: Math.min(startY, me.clientY),
        right: Math.max(startX, me.clientX),
        bottom: Math.max(startY, me.clientY),
      };
      const els = scrollParentRef.current?.querySelectorAll<HTMLElement>("[data-entry-index]") ?? [];
      const hits: string[] = [];
      els.forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top) {
          const idx = Number(el.dataset.entryIndex);
          const item = visibleEntries[idx];
          if (item) hits.push(item.path);
        }
      });
      if (additive) {
        setSelectedPaths(Array.from(new Set([...baseSelection, ...hits])), paneId);
      } else if (hits.length > 0) {
        setSelectedPaths(hits, paneId);
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const sortIndicator = (field: SortField) => {
    if (tab.sortBy !== field) return "";
    return tab.sortOrder === "asc" ? " ▲" : " ▼";
  };

  const shellName =
    settings.defaultShell === "powershell"
      ? "终端 (PowerShell)"
      : settings.defaultShell === "wt"
        ? "终端 (Windows Terminal)"
        : "终端 (CMD)";

  const segments = [{label:THIS_PC, fullPath:THIS_PC}, ...(home ? [] : splitPathSegments(tab.path).map(seg=>{
    const volume=system.drives.find(d=>isSamePath(d.path,seg.fullPath));
    return volume ? {...seg,label:volume.label+" ("+volume.letter+")"} : seg;
  }))];
  const canBack = tab.historyIndex > 0;
  const canForward = tab.historyIndex < tab.history.length - 1;
  const canUp = !home;

  const openSiblings = async () => {
    if (showSiblings) {
      setShowSiblings(false);
      return;
    }
    const parent = getParentPath(tab.path);
    if (!parent) return;
    setShowSiblings(true);
    setSiblings(null);
    try {
      const list = await api.listDir(parent, settings.showHidden);
      setSiblings(list.filter((e) => e.isDir));
    } catch {
      setSiblings([]);
    }
  };

  const gitBadge = gitInfo && (
    <button
      onClick={(e) => {
        e.stopPropagation();
        navigate(gitInfo.root, paneId);
      }}
      title={`Git 仓库：${gitInfo.root}${
        gitInfo.dirtyCount > 0 ? `（${gitInfo.dirtyCount} 项变更）` : "（工作区干净）"
      }，点击跳转到根目录`}
      className="shrink-0 flex items-center gap-1 px-2 py-0.5 rounded-full text-xs cursor-pointer transition hover:opacity-85 whitespace-nowrap"
      style={{ background: "var(--tf-accent-soft)", color: "var(--tf-accent)" }}
    >
      <GitBranch size={12} className="shrink-0" />
      <span className="max-w-[110px] truncate">{gitInfo.branch}</span>
      {gitInfo.dirtyCount > 0 && (
        <span className="px-1 rounded text-[12px] font-semibold tabular" style={{ color: "#d97706" }}>
          •{gitInfo.dirtyCount}
        </span>
      )}
    </button>
  );

  return (
    <div
      ref={paneRef}
      className="flex-1 min-w-0 flex flex-col h-full relative"
      style={{
        background: "var(--tf-surface)",
        outline: splitEnabled && isFocused ? "1px solid var(--tf-accent)" : "none",
        outlineOffset: "-1px",
      }}
      onMouseDown={() => setActivePane(paneId)}
      onClick={() => setCtxMenu(null)}
    >
      {marquee && (
        <div
          className="absolute z-30 pointer-events-none rounded-sm"
          style={{
            left: marquee.left,
            top: marquee.top,
            width: marquee.width,
            height: marquee.height,
            background: "var(--tf-accent-soft)",
            border: "1px solid var(--tf-accent)",
          }}
        />
      )}
      {/* Right pane mini tab strip when split enabled (same capabilities as the left strip) */}
      {splitEnabled && paneId === "right" && (
        <div
          className="flex items-center gap-0.5 px-2 h-10 overflow-x-auto text-[13.5px] shrink-0"
          style={{
            background: "var(--tf-chrome)",
            borderBottom: "1px solid var(--tf-border)",
          }}
        >
          {rightTabs.map((t, idx) => {
            const active = t.id === rightActiveTabId;
            const isHover = dragHoverTarget?.kind === "tab" && dragHoverTarget.tabId === t.id;
            return (
              <div
                key={t.id}
                data-tab-switch={t.id}
                data-tab-pane="right"
                data-tab-path={t.path}
                data-drop-dir={t.path}
                title={t.path}
                onMouseDown={(e) => {
                  if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
                  if (rightTabs.length <= 1) return;
                  const startX = e.clientX;
                  let cur = idx;
                  let started = false;
                  const onMove = (me: MouseEvent) => {
                    if (!started) {
                      if (Math.abs(me.clientX - startX) < 6) return;
                      started = true;
                    }
                    const el = document.elementFromPoint(me.clientX, me.clientY)?.closest("[data-tab-switch]") as HTMLElement | null;
                    if (el && el.dataset.tabPane === "right" && el.dataset.tabSwitch) {
                      const targetIdx = rightTabs.findIndex((x) => x.id === el.dataset.tabSwitch);
                      if (targetIdx >= 0 && targetIdx !== cur) {
                        reorderTabs("right", cur, targetIdx);
                        cur = targetIdx;
                      }
                    }
                  };
                  const onUp = () => {
                    window.removeEventListener("mousemove", onMove);
                    window.removeEventListener("mouseup", onUp);
                  };
                  window.addEventListener("mousemove", onMove);
                  window.addEventListener("mouseup", onUp);
                }}
                onClick={() => selectTab(t.id, "right")}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    closeTab(t.id, "right");
                  }
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (settings.doubleClickCloseTab && !(e.target as HTMLElement).closest("button")) closeTab(t.id, "right");
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setRightTabMenu({ x: e.clientX, y: e.clientY, tabId: t.id, idx });
                }}
                className="group flex items-center gap-1.5 px-2.5 h-[32px] rounded-t-md cursor-pointer shrink-0 min-w-[104px] max-w-[208px] hover:bg-[var(--tf-hover)]"
                style={{
                  background: active ? "var(--tf-surface)" : "transparent",
                  color: active ? "var(--tf-text)" : "var(--tf-muted)",
                  borderTop: `1px solid ${isHover || active ? (isHover ? "var(--tf-accent)" : "var(--tf-border)") : "transparent"}`,
                  borderLeft: `1px solid ${isHover || active ? (isHover ? "var(--tf-accent)" : "var(--tf-border)") : "transparent"}`,
                  borderRight: `1px solid ${isHover || active ? (isHover ? "var(--tf-accent)" : "var(--tf-border)") : "transparent"}`,
                  borderBottom: active ? "1px solid var(--tf-surface)" : "1px solid transparent",
                  marginBottom: active ? "-1px" : "0",
                }}
              >
                <FolderIcon size={14} color={pinnedFolders[t.path.toLowerCase()]?.color} muted={!active} />
                <span className="truncate flex-1">{t.title}</span>
                {t.pinned && <Pin size={11} className="shrink-0" color="var(--tf-accent)" />}
                {!t.pinned && rightTabs.length > 1 && (
                  <button
                    title="关闭 (Ctrl+W)"
                    aria-label={`关闭标签 ${t.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(t.id, "right");
                    }}
                    className={`p-0.5 rounded hover:bg-[var(--tf-hover)] ${active ? "opacity-60 hover:opacity-100" : "opacity-0 group-hover:opacity-70"}`}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            );
          })}
          <div className="flex-1 min-w-2 h-full" data-drop-new-tab="right" />
          <button
            data-drop-new-tab="right"
            title="新建右栏标签页 (Ctrl+T)，也可拖入文件夹"
            aria-label="新建右栏标签页"
            onClick={() => addTab(tab.path, "right", true)}
            className="tf-tool-btn"
            style={{ width: 26, height: 26 }}
          >
            +
          </button>
        </div>
      )}

      {/* Address & action toolbar */}
      {place(addressHost, (
      <div
        className="classic-address relative flex items-center shrink-0"
        style={{
          background: "var(--tf-surface)",
          borderBottom: "1px solid var(--tf-border)",
        }}
      >
        <div className="flex items-center gap-0.5 shrink-0 relative" data-popover>
          <button
            disabled={!canBack}
            onClick={() => goBack(paneId)}
            title="后退 (Alt+←)，右键查看历史"
            aria-label="后退"
            className="tf-tool-btn"
            onContextMenu={(e) => {
              e.preventDefault();
              if (tab.historyIndex > 0) setShowHistory((v) => !v);
            }}
          >
            <ArrowLeft size={15} />
          </button>
          <button
            disabled={!canForward}
            onClick={() => goForward(paneId)}
            title="前进 (Alt+→)"
            aria-label="前进"
            className="tf-tool-btn"
          >
            <ArrowRight size={15} />
          </button>
          <button
            disabled={!canUp}
            onClick={() => goUp(paneId)}
            title="上级目录 (Backspace)"
            aria-label="上级目录"
            className="tf-tool-btn"
          >
            <ArrowUp size={15} />
          </button>
          <button
            title="历史路径"
            aria-label="历史路径"
            className="tf-tool-btn"
            style={{ width: 22 }}
            onClick={() => setShowHistory((v) => !v)}
          >
            <History size={13} />
          </button>
          {showHistory && (
            <div
              className="absolute left-0 top-9 z-40 w-[320px] max-h-[320px] overflow-y-auto rounded-lg py-1 text-[14px]"
              style={{
                background: "var(--tf-elevated)",
                border: "1px solid var(--tf-border)",
                boxShadow: "var(--tf-shadow)",
              }}
            >
              <div className="px-3 py-1 text-xs font-semibold" style={{ color: "var(--tf-muted)" }}>
                此标签页的浏览历史
              </div>
              {tab.history.map((h, i) => (
                <button
                  key={`${h}-${i}`}
                  onClick={() => {
                    useStore.setState((st) => {
                      const tabs = paneId === "left" ? st.leftTabs : st.rightTabs;
                      const activeId = paneId === "left" ? st.leftActiveTabId : st.rightActiveTabId;
                      const nextTabs = tabs.map((t) =>
                        t.id === activeId
                          ? { ...t, path: normalizeWinPath(h), title: h.split(/[\\/]/).filter(Boolean).pop() || h, historyIndex: i, selectedPaths: [], filter: "", scrollTop: 0 }
                          : t
                      );
                      return paneId === "left" ? { leftTabs: nextTabs } : { rightTabs: nextTabs };
                    });
                    setShowHistory(false);
                  }}
                  className="w-full text-left px-3 py-1.5 flex items-center gap-2 cursor-pointer hover:bg-[var(--tf-hover)]"
                  style={{
                    background: i === tab.historyIndex ? "var(--tf-accent-soft)" : undefined,
                    color: i === tab.historyIndex ? "var(--tf-accent)" : "var(--tf-text)",
                  }}
                >
                  <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: i === tab.historyIndex ? "var(--tf-accent)" : "transparent" }} />
                  <span className="truncate">{h}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div
          className="crumbs flex-1 min-w-0 h-9 px-2 rounded-lg flex items-center text-[14px] overflow-hidden cursor-text"
          style={{
            background: "var(--tf-surface)",
            border: "1px solid var(--tf-border)",
          }}
          onClick={() => {
            setPathDraft(tab.path);
            setEditingPath(true);
            window.setTimeout(() => pathInputRef?.current?.select(), 0);
          }}
        >
          {editingPath ? (
            <input
              ref={pathInputRef}
              autoFocus
              aria-label="路径"
              value={pathDraft}
              onChange={(e) => setPathDraft(e.target.value)}
              onBlur={() => setEditingPath(false)}
              onKeyDown={async (e) => {
                if (e.key === "Escape") {
                  setEditingPath(false);
                } else if (e.key === "Enter") {
                  const raw = pathDraft.trim().toLowerCase();
                  if (home && ["cmd","ps","powershell","pwsh","wt","code","code .","explorer","explorer ."].includes(raw)) {
                    showToast("请先打开文件夹");
                    return;
                  }
                  if (raw === "cmd") {
                    setEditingPath(false);
                    await api.openTerminal(tab.path, "cmd");
                    return;
                  }
                  if (raw === "ps" || raw === "pwsh" || raw === "powershell") {
                    setEditingPath(false);
                    await api.openTerminal(tab.path, "powershell");
                    return;
                  }
                  if (raw === "wt") {
                    setEditingPath(false);
                    await api.openTerminal(tab.path, "wt");
                    return;
                  }
                  if (raw === "code" || raw === "code .") {
                    setEditingPath(false);
                    await api.openInVscode(tab.path);
                    return;
                  }
                  if (raw === "explorer" || raw === "explorer .") {
                    setEditingPath(false);
                    await api.revealInExplorer(tab.path);
                    return;
                  }
                  const target = normalizeWinPath(pathDraft);
                  const ok = target === THIS_PC || await api.pathExists(target);
                  if (ok) {
                    navigate(target, paneId);
                    setEditingPath(false);
                  } else {
                    showToast(`目录不存在: ${target}`, "error");
                  }
                }
              }}
              className="w-full bg-transparent outline-none text-[14px]"
              style={{ color: "var(--tf-text)" }}
            />
          ) : (
            <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
              <div className="flex items-center gap-0.5 overflow-x-auto whitespace-nowrap min-w-0">
                <ComputerIcon size={16} color="#4386b3" fill="#71c6ff" className="shrink-0"/>
                <ChevronRight size={12}/>
                {segments.map((seg, i) => (
                  <React.Fragment key={seg.fullPath}>
                    <button
                      ref={i === segments.length - 1 ? currentCrumbRef : undefined}
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(seg.fullPath, paneId);
                      }}
                      className="px-1.5 py-0.5 rounded hover:bg-[var(--tf-hover)] cursor-pointer transition shrink-0"
                      style={{
                        color: i === segments.length - 1 ? "var(--tf-text)" : "var(--tf-muted)",
                        fontWeight: i === segments.length - 1 ? 600 : 400,
                      }}
                    >
                      {seg.label}
                    </button>
                    {i < segments.length - 1 && (
                      <span style={{ color: "var(--tf-muted)", opacity: 0.5 }}>›</span>
                    )}
                  </React.Fragment>
                ))}
                <button
                  hidden={home || !getParentPath(tab.path)}
                  title="切换到同级文件夹"
                  aria-label="切换到同级文件夹"
                  className="p-1 rounded hover:bg-[var(--tf-hover)] cursor-pointer shrink-0"
                  style={{ color: "var(--tf-muted)" }}
                  onClick={(e) => {
                    e.stopPropagation();
                    void openSiblings();
                  }}
                >
                  <ChevronDown size={13} />
                </button>
              </div>
              {gitBadge}
            </div>
          )}
        </div>

        {showSiblings && !editingPath && (
          <div
            data-popover
            className="absolute z-40 w-[300px] max-h-[340px] overflow-y-auto rounded-lg py-1 text-[14px]"
            style={{
              right: 220,
              top: 42,
              background: "var(--tf-elevated)",
              border: "1px solid var(--tf-border)",
              boxShadow: "var(--tf-shadow)",
            }}
          >
            <div className="px-3 py-1 text-xs font-semibold" style={{ color: "var(--tf-muted)" }}>
              同级文件夹
            </div>
            {siblings === null ? (
              <div className="px-3 py-2 text-xs" style={{ color: "var(--tf-muted)" }}>正在读取…</div>
            ) : siblings.length === 0 ? (
              <div className="px-3 py-2 text-xs" style={{ color: "var(--tf-muted)" }}>没有同级文件夹</div>
            ) : (
              siblings.map((s) => (
                <button
                  key={s.path}
                  onClick={() => {
                    setShowSiblings(false);
                    navigate(s.path, paneId);
                  }}
                  className="w-full text-left px-3 py-1.5 flex items-center gap-2 cursor-pointer hover:bg-[var(--tf-hover)]"
                  style={{
                    background: isSamePath(s.path, tab.path) ? "var(--tf-accent-soft)" : undefined,
                    color: isSamePath(s.path, tab.path) ? "var(--tf-accent)" : "var(--tf-text)",
                  }}
                >
                  <FolderIcon size={14} />
                  <span className="truncate">{s.name}</span>
                </button>
              ))
            )}
          </div>
        )}

        <button type="button" title="刷新 (F5)" className="classic-refresh" onClick={refresh}>
          <RefreshCw size={13} className={loading?"animate-spin":""}/>
        </button>
        {/* Filter input */}
        <div ref={filterContainerRef} className="classic-search relative shrink-0">
          <Search
            size={15}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: "var(--tf-muted)" }}
          />
          <input
            ref={filterInputRef}
            value={tab.filter}
            aria-label="过滤当前目录"
            onChange={(e) => setFilter(e.target.value, paneId)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setFilter("", paneId);
                (e.target as HTMLInputElement).blur();
              }
            }}
            placeholder={`在 ${tab.title} 中搜索`}
            className="w-full h-9 pl-7 pr-6 rounded-lg text-[13.5px] outline-none placeholder:text-[var(--tf-muted)]"
            style={{
              background: "var(--tf-surface)",
              border: "1px solid var(--tf-border)",
              color: "var(--tf-text)",
            }}
          />
          {tab.filter && (
            <button
              title="清除过滤 (Esc)"
              aria-label="清除过滤"
              onClick={() => setFilter("", paneId)}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded hover:bg-[var(--tf-hover)] cursor-pointer"
              style={{ color: "var(--tf-muted)" }}
            >
              <X size={12} />
            </button>
          )}
        </div>

      </div>
      ))}

      {/* Column headers (List view only) */}
      {!home && settings.viewMode === "list" && (
        <div
          className="classic-columns flex items-center px-3 h-8 text-[13px] shrink-0 select-none"
          style={{
            color: "var(--tf-muted)",
            borderBottom: "1px solid var(--tf-border)",
            background: "var(--tf-surface)",
          }}
        >
          <button
            onClick={() => setSort("name", paneId)}
            className="flex-1 min-w-0 h-full text-left pr-2 cursor-pointer hover:bg-[var(--tf-hover)]"
            style={{ borderRight: "1px solid var(--tf-border)" }}
          >
            名称{sortIndicator("name")}
          </button>
          {visibleCols.type && showType && (
            <button
              onClick={() => setSort("type", paneId)}
              className="relative h-full shrink-0 text-left pl-2 pr-1 cursor-pointer hover:bg-[var(--tf-hover)]"
              style={{ width: colWidths.type, borderRight: "1px solid var(--tf-border)" }}
              title="拖动右侧边缘调整列宽，双击恢复默认宽度"
            >
              类型{sortIndicator("type")}
              <span
                role="separator"
                aria-orientation="vertical"
                aria-label="调整“类型”列宽"
                className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-[var(--tf-accent)]"
                onMouseDown={(e) => startColResize("type", e)}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  resetColWidth("type");
                }}
              />
            </button>
          )}
          {visibleCols.modified && showDate && (
            <button
              onClick={() => setSort("modified", paneId)}
              className="relative h-full shrink-0 text-left pl-2 pr-1 cursor-pointer hover:bg-[var(--tf-hover)]"
              style={{ width: colWidths.modified, borderRight: "1px solid var(--tf-border)" }}
              title="拖动右侧边缘调整列宽，双击恢复默认宽度"
            >
              修改日期{sortIndicator("modified")}
              <span
                role="separator"
                aria-orientation="vertical"
                aria-label="调整“修改日期”列宽"
                className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-[var(--tf-accent)]"
                onMouseDown={(e) => startColResize("modified", e)}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  resetColWidth("modified");
                }}
              />
            </button>
          )}
          {visibleCols.size && (
            <button
              onClick={() => setSort("size", paneId)}
              className="relative h-full shrink-0 text-right pl-2 pr-1 cursor-pointer hover:bg-[var(--tf-hover)]"
              style={{ width: colWidths.size }}
              title="拖动右侧边缘调整列宽，双击恢复默认宽度"
            >
              大小{sortIndicator("size")}
              <span
                role="separator"
                aria-orientation="vertical"
                aria-label="调整“大小”列宽"
                className="absolute left-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-[var(--tf-accent)]"
                onMouseDown={(e) => startColResize("size", e)}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  resetColWidth("size");
                }}
              />
            </button>
          )}
        </div>
      )}

      {/* Inline creation row */}
      {creating && (
        <div
          className="flex items-center gap-2 px-3 h-10 text-[14px] shrink-0"
          style={{ background: "var(--tf-accent-soft)", borderBottom: "1px solid var(--tf-border)" }}
        >
          {creating.isDir ? (
            <FolderIcon size={16} />
          ) : (
            <FileText size={16} style={{ color: "var(--tf-muted)" }} />
          )}
          <input
            ref={createInputRef}
            aria-label={creating.isDir ? "新文件夹名称" : "新文件名称"}
            value={creating.name}
            onChange={(e) => setCreating({ ...creating, name: e.target.value, error: "" })}
            onBlur={() => {
              window.setTimeout(() => {
                if (creatingRef.current) void commitCreate();
              }, 120);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") {
                e.preventDefault();
                void commitCreate();
              } else if (e.key === "Escape") {
                creatingRef.current = null;
                setCreating(null);
              }
            }}
            className="w-72 h-8 px-2 rounded-md outline-none text-[14px]"
            style={{
              background: "var(--tf-surface)",
              border: "1px solid var(--tf-accent)",
              color: "var(--tf-text)",
            }}
          />
          <span className="text-xs" style={{ color: "var(--tf-muted)" }}>
            Enter 确定 · Esc 取消
          </span>
          {creating.error && (
            <span className="text-xs truncate" role="alert" style={{ color: "var(--tf-danger)" }}>
              {creating.error}
            </span>
          )}
        </div>
      )}

      {/* Virtualized list body — double-click blank area goes UP! */}
      <div
        ref={scrollParentRef}
        className="flex-1 overflow-y-auto relative outline-none"
        tabIndex={0}
        aria-label="文件列表"
        onScroll={(e) => {
          const top = e.currentTarget.scrollTop;
          if (scrollSaveRaf.current) return;
          scrollSaveRaf.current = window.requestAnimationFrame(() => {
            scrollSaveRaf.current = null;
            setScrollTop(top, paneId);
          });
        }}
        onMouseDown={home ? undefined : onBlankMouseDown}
        onClick={(e) => {
          const t = e.target as HTMLElement;
          if (suppressBlankClickRef.current) return;
          if ((t === e.currentTarget || t.dataset.blank === "1") && tab.selectedPaths.length > 0) {
            setSelectedPaths([], paneId);
          }
        }}
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.blank === "1") {
            goUp(paneId);
          }
        }}
        onContextMenu={home ? undefined : (e) => void handleRowContextMenu(e, null)}
        onDragOver={(e) => {
          if (draggingPaths.length > 0) e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDropTargetDir(null);
          if (draggingPaths.length > 0) {
            onDropFilesToDir(tab.path, e.ctrlKey);
          }
        }}
      >
        {home ? <Computer pane={paneId} filter={tab.filter}/> : error ? (
          <div className="p-8 flex flex-col items-center gap-3 text-center text-[14px]" style={{ color: "var(--tf-danger)" }}>
            <div className="break-all max-w-[520px]" role="alert">{error}</div>
            <div className="flex gap-2">
              <button
                className="px-3 h-8 rounded-md text-[14px] font-semibold cursor-pointer"
                style={{ background: "var(--tf-accent)", color: "#fff" }}
                onClick={() => void loadDir()}
              >
                重试
              </button>
              {canUp && (
                <button
                  className="px-3 h-8 rounded-md text-[14px] cursor-pointer"
                  style={{ border: "1px solid var(--tf-border)", color: "var(--tf-text)" }}
                  onClick={() => goUp(paneId)}
                >
                  返回上级目录
                </button>
              )}
            </div>
          </div>
        ) : visibleEntries.length === 0 && !loading ? (
          <div
            data-blank="1"
            className="p-10 text-center text-[14px] h-full"
            style={{ color: "var(--tf-muted)" }}
          >
            {tab.filter ? `没有匹配 “${tab.filter}” 的文件` : "此文件夹为空（双击空白处返回上级）"}
          </div>
        ) : settings.viewMode === "grid" ? (
          <div
            data-blank="1"
            className="relative"
            style={{ height: virtualizer.getTotalSize() }}
          >
            {virtualizer.getVirtualItems().map((row) => (
              <div
                key={row.key}
                data-blank="1"
                className="absolute top-0 inset-x-3 grid gap-2 pt-2"
                style={{
                  transform: `translateY(${row.start}px)`,
                  gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                }}
              >
                {visibleEntries
                  .slice(row.index * columns, (row.index + 1) * columns)
                  .map((entry, offset) => {
                    const idx = row.index * columns + offset;
                    const isSelected = selectedSet.has(entry.path);
                    const isCut = cutSet.has(entry.path);
                    const pinInfo = pinnedFolders[entry.path.toLowerCase()];
                    const isImage =
                      !entry.isDir &&
                      (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"].includes(entry.extension) ||
                        SHELL_THUMB_EXTS.includes(entry.extension));
                    const isDropTarget =
                      dropTargetDir === entry.path ||
                      (dragHoverTarget?.kind === "dir" && isSamePath(dragHoverTarget.path, entry.path));
                    const gitCode = gitInfo?.statuses[entry.path.toLowerCase()];
                    const gitColor =
                      gitCode === "U" || gitCode === "A"
                        ? "#16a34a"
                        : gitCode === "D" || gitCode === "!"
                          ? "#dc2626"
                          : gitCode === "R"
                            ? "#2563eb"
                            : "#d97706";

                    return (
                      <div
                        key={entry.path}
                        role="option"
                        aria-selected={isSelected}
                        data-entry-index={idx}
                        data-drop-dir={entry.isDir ? entry.path : undefined}
                        onMouseDown={(e) => beginPointerDrag(e, entry)}
                        onClick={(e) => {
                          if (suppressClickRef.current) return;
                          handleRowClick(e, entry, idx);
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          void handleOpenEntry(entry);
                        }}
                        onContextMenu={(e) => void handleRowContextMenu(e, entry)}
                        className={`tf-row ${isSelected ? "is-selected" : ""} ${!isFocused ? "is-inactive" : ""} flex flex-col min-w-0 items-center gap-1.5 p-2 rounded-lg cursor-pointer transition`}
                        style={{
                          opacity: isCut ? 0.42 : entry.isHidden ? 0.65 : 1,
                          outline: isDropTarget ? "1.5px solid var(--tf-accent)" : "none",
                        }}
                      >
                        <div className="relative w-full h-[112px] rounded-md flex items-center justify-center overflow-hidden">
                          {isImage ? (
                            <Thumbnail entry={entry} />
                          ) : entry.isDir ? (
                            <FolderIcon size={46} color={pinInfo?.color} />
                          ) : (
                            <div className="relative scale-[1.9] opacity-85">
                              {getFileIcon(entry)}
                              {pinInfo?.color && (
                                <span
                                  className="absolute -right-2 -top-2 w-2.5 h-2.5 rounded-full border"
                                  style={{ background: pinInfo.color, borderColor: "var(--tf-surface)" }}
                                />
                              )}
                            </div>
                          )}
                          {gitCode && (
                            <span
                              title={`Git: ${gitCode}`}
                              className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded text-[12px] font-semibold leading-none tabular"
                              style={{
                                color: gitColor,
                                background: "var(--tf-elevated)",
                                border: "1px solid var(--tf-border)",
                              }}
                            >
                              {gitCode}
                            </span>
                          )}
                        </div>
                        {renamingPath === entry.path ? (
                          <input
                            ref={renameInputRef}
                            className="w-full text-center text-[14px] border rounded outline-none h-6"
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onClick={(e) => e.stopPropagation()}
                            onBlur={() => void commitRename()}
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.key === "Enter") void commitRename();
                              if (e.key === "Escape") setRenamingPath(null);
                            }}
                          />
                        ) : (
                          <>
                            <div className="w-full text-center text-[14px] truncate" title={entry.name}>
                              {entry.name}
                            </div>
                            <div
                              className="w-full text-center text-[12px] truncate tabular"
                              style={{ color: "var(--tf-muted)" }}
                            >
                              {entry.isDir
                                ? settings.showFolderSizes
                                  ? `文件夹 · ${folderSizeLabel(entry)}`
                                  : "文件夹"
                                : `${formatBytes(entry.size)} · ${formatDate(entry.modifiedMs)}`}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
              </div>
            ))}
          </div>
        ) : (
          <div
            data-blank="1"
            role="listbox"
            aria-multiselectable="true"
            aria-label="文件"
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: "100%",
              position: "relative",
            }}
          >
            {virtualizer.getVirtualItems().map((vRow) => {
              const entry = visibleEntries[vRow.index];
              const isSelected = selectedSet.has(entry.path);
              const isCut = cutSet.has(entry.path);
              const pinInfo = pinnedFolders[entry.path.toLowerCase()];
              const isRenaming = renamingPath === entry.path;
              const isDropTarget =
                dropTargetDir === entry.path ||
                (dragHoverTarget?.kind === "dir" && isSamePath(dragHoverTarget.path, entry.path));
              const gitCode = gitInfo?.statuses[entry.path.toLowerCase()];
              const gitColor =
                gitCode === "U" || gitCode === "A"
                  ? "#16a34a"
                  : gitCode === "D" || gitCode === "!"
                    ? "#dc2626"
                    : gitCode === "R"
                      ? "#2563eb"
                      : "#d97706";

              return (
                <div
                  key={entry.path}
                  role="option"
                  aria-selected={isSelected}
                  data-entry-index={vRow.index}
                  data-drop-dir={entry.isDir ? entry.path : undefined}
                  onMouseDown={(e) => beginPointerDrag(e, entry)}
                  onClick={(e) => {
                    if (suppressClickRef.current) return;
                    handleRowClick(e, entry, vRow.index);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    void handleOpenEntry(entry);
                  }}
                  onContextMenu={(e) => void handleRowContextMenu(e, entry)}
                  className={`tf-row ${isSelected ? "is-selected" : ""} ${!isFocused ? "is-inactive" : ""} flex items-center px-3 text-[14px] cursor-pointer`}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: `${ROW_HEIGHT}px`,
                    transform: `translateY(${vRow.start}px)`,
                    opacity: isCut ? 0.42 : entry.isHidden ? 0.65 : 1,
                    outline: isDropTarget ? "1px solid var(--tf-accent)" : "none",
                  }}
                >
                  <div className="flex-1 min-w-0 flex items-center gap-2 pr-2">
                    {!entry.isDir && pinInfo?.color && (
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        title="颜色标记"
                        style={{ background: pinInfo.color }}
                      />
                    )}
                    {getFileIcon(entry, entry.isDir ? pinInfo?.color : undefined)}
                    {isRenaming ? (
                      <input
                        ref={renameInputRef}
                        value={renameDraft}
                        aria-label="重命名"
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={() => void commitRename()}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === "Enter") void commitRename();
                          if (e.key === "Escape") setRenamingPath(null);
                        }}
                        onClick={(e) => e.stopPropagation()}
                        className="flex-1 min-w-0 px-1.5 py-0.5 rounded outline-none text-[14px]"
                        style={{
                          background: "var(--tf-chrome)",
                          border: "1px solid var(--tf-accent)",
                          color: "var(--tf-text)",
                        }}
                      />
                    ) : (
                      <span className="truncate flex items-center gap-1.5">
                        <span className="truncate">{entry.name}</span>
                        {pinInfo?.pinInDir && (
                          <Pin
                            size={11}
                            color={pinInfo.color || "var(--tf-folder)"}
                            className="shrink-0 opacity-90"
                          />
                        )}
                        {gitCode && (
                          <span
                            title={`Git: ${gitCode}`}
                            className="shrink-0 text-[12px] font-semibold px-1 rounded leading-tight tabular"
                            style={{ color: gitColor }}
                          >
                            {gitCode}
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                  {visibleCols.type && showType && (
                    <div
                      className="shrink-0 px-2 truncate text-[13.5px]"
                      style={{ color: "var(--tf-muted)", width: colWidths.type }}
                      title={entry.extension ? `.${entry.extension}` : undefined}
                    >
                      {describeFileType(entry.extension, entry.isDir)}
                    </div>
                  )}
                  {visibleCols.modified && showDate && (
                    <div
                      className="shrink-0 px-2 tabular text-[13.5px] truncate"
                      style={{ color: "var(--tf-muted)", width: colWidths.modified }}
                    >
                      {formatDate(entry.modifiedMs)}
                    </div>
                  )}
                  {visibleCols.size && (
                    <div
                      className="shrink-0 pl-2 text-right tabular text-[13.5px] truncate"
                      style={{ color: "var(--tf-muted)", width: colWidths.size }}
                    >
                      {entry.isDir
                        ? settings.showFolderSizes
                          ? folderSizeLabel(entry)
                          : ""
                        : formatBytes(entry.size)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom status bar */}
      {place(statusHost, (
      <div
        className="classic-status flex items-center justify-between tabular shrink-0 select-none"
        style={{
          background: "var(--tf-chrome)",
          borderTop: "1px solid var(--tf-border)",
          color: "var(--tf-muted)",
        }}
      >
        <div className="truncate">
          {pcItems ? pcItems.folders.length + pcItems.drives.length : visibleEntries.length} 个项目
          {selectedEntries.length > 0 &&
            ` | 已选 ${selectedEntries.length} 项${
              selectedTotalSize > 0 ? ` (${formatBytes(selectedTotalSize)})` : ""
            }`}
          {clipboard?.mode === "cut" && ` | 已剪切 ${clipboard.paths.length} 项`}
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {!home && diskFree !== null && <span>剩余 {formatBytes(diskFree)}</span>}
          <button title="详细信息" onClick={()=>updateSettings(home ? {computerView:"list"} : {viewMode:"list"})} aria-pressed={(home ? settings.computerView ?? "grid" : settings.viewMode)==="list"}><List size={16}/></button>
          <button title="大图标" onClick={()=>updateSettings(home ? {computerView:"grid"} : {viewMode:"grid"})} aria-pressed={(home ? settings.computerView ?? "grid" : settings.viewMode)==="grid"}><LayoutGrid size={15}/></button>
        </div>
      </div>
      ))}

      {renameItems.length > 0 && (
        <BatchRename
          items={renameItems}
          all={entries}
          close={() => setRenameItems([])}
          refresh={() => {
            setSelectedPaths([], paneId);
            void loadDir();
          }}
        />
      )}

      {/* Right tab context menu */}
      {rightTabMenu && (() => {
        const t = rightTabs.find((x) => x.id === rightTabMenu.tabId);
        const isPinned = !!t?.pinned;
        return (
          <div
            role="menu"
            className="fixed z-50 rounded-lg py-1 text-[14px] w-[184px] select-none"
            style={{
              left: Math.min(rightTabMenu.x, window.innerWidth - 196),
              top: Math.min(rightTabMenu.y, window.innerHeight - 230),
              background: "var(--tf-elevated)",
              border: "1px solid var(--tf-border)",
              boxShadow: "var(--tf-shadow)",
            }}
            onContextMenu={(e) => e.preventDefault()}
            data-popover
          >
            {[
              {
                label: isPinned ? "取消固定标签" : "固定标签",
                disabled: false,
                run: () => toggleTabPin(rightTabMenu.tabId, "right"),
              },
              {
                label: "关闭",
                disabled: rightTabs.length <= 1 || isPinned,
                run: () => closeTab(rightTabMenu.tabId, "right"),
              },
              {
                label: "关闭左侧",
                disabled: rightTabMenu.idx <= 0,
                run: () => closeLeftTabs(rightTabMenu.tabId, "right"),
              },
              {
                label: "关闭右侧",
                disabled: rightTabMenu.idx >= rightTabs.length - 1,
                run: () => closeRightTabs(rightTabMenu.tabId, "right"),
              },
              {
                label: "关闭其他",
                disabled: rightTabs.length <= 1,
                run: () => closeOtherTabs(rightTabMenu.tabId, "right"),
              },
            ].map((item) => (
              <button
                key={item.label}
                role="menuitem"
                disabled={item.disabled}
                className="w-full text-left px-3 py-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[var(--tf-hover)]"
                onClick={() => {
                  item.run();
                  setRightTabMenu(null);
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        );
      })()}

      {batchAttrPaths && (
        <BatchAttributesDialog
          paths={batchAttrPaths}
          onClose={() => setBatchAttrPaths(null)}
          onDone={() => {
            setBatchAttrPaths(null);
            void loadDir();
          }}
        />
      )}

      {detailsEntry && (
        <PropertiesDialog
          entry={detailsEntry}
          onClose={() => setDetailsEntry(null)}
          onChanged={() => void loadDir()}
        />
      )}

      {/* Minimalist instant context menu */}
      {ctxMenu && (
        <ContextMenu
          menu={ctxMenu}
          hasClipboard={!!clipboard && clipboard.paths.length > 0}
          selectedCount={
            ctxMenu.target && selectedSet.has(ctxMenu.target.path)
              ? tab.selectedPaths.length
              : ctxMenu.target
                ? 1
                : 0
          }
          isFavorite={
            !!ctxMenu.target?.isDir &&
            favorites.some((f) => isSamePath(f.path, ctxMenu.target!.path))
          }
          pinnedInfo={
            ctxMenu.target ? pinnedFolders[ctxMenu.target.path.toLowerCase()] : undefined
          }
          gitRoot={gitInfo?.root}
          gitDirtyCount={gitInfo?.dirtyCount}
          shellLabel={shellName}
          onClose={() => setCtxMenu(null)}
          onAction={(a, p) => void handleContextAction(a, p)}
        />
      )}
    </div>
  );
};
