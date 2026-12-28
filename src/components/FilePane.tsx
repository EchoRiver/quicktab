import { BatchRename } from "./BatchRename";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Thumbnail } from "./Thumbnail";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Eye,
  EyeOff,
  File,
  FileCode2,
  FileImage,
  FileText,
  FileVideo,
  Folder,
  GitBranch,
  LayoutGrid,
  List,
  Pin,
  RefreshCw,
  Search,
  Terminal,
} from "lucide-react";
import { finishTransfer } from "../transfers";
import { api } from "../api";
import { useStore } from "../store";
import { FolderIcon } from "./FolderIcon";
import type { FileEntry, GitStatusInfo, PaneId, SortField } from "../types";
import {
  favoriteTarget,
  formatBytes,
  formatDate,
  generateId,
  getParentPath,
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

const ROW_HEIGHT = 26;

function getFileIcon(entry: FileEntry, pinColor?: string) {
  if (entry.isDir) {
    return <FolderIcon size={16} color={pinColor} />;
  }
  const e = entry.extension;
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico"].includes(e)) {
    return <FileImage size={17} className="shrink-0" style={{ color: "#10B981" }} />;
  }
  if (["mp4", "webm", "mov", "mkv", "avi", "mp3", "wav"].includes(e)) {
    return <FileVideo size={17} className="shrink-0" style={{ color: "#8B5CF6" }} />;
  }
  if (["ts", "tsx", "js", "jsx", "py", "rs", "go", "java", "c", "cpp", "cs", "json", "html", "css"].includes(e)) {
    return <FileCode2 size={17} className="shrink-0" style={{ color: "#3B82F6" }} />;
  }
  if (["md", "txt", "log", "pdf", "doc", "docx"].includes(e)) {
    return <FileText size={17} className="shrink-0" style={{ color: "var(--tf-muted)" }} />;
  }
  return <File size={17} className="shrink-0" style={{ color: "var(--tf-muted)" }} />;
}

export const FilePane: React.FC<FilePaneProps> = ({
  paneId,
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
    setClipboard,
    setDraggingPaths,
    setDragCursor,
    setDragHoverTarget,
    endPointerDrag,
    toggleFavorite,
    pinFolder,
    unpinFolder,
    updateSettings,
    showToast,
    pushUndo,
    rightTabs,
    rightActiveTabId,
    selectTab,
    closeTab,
  } = useStore();

  const tab = getActiveTab(paneId);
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

  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const [anchorIndex, setAnchorIndex] = useState<number | null>(null);
  const [dropTargetDir, setDropTargetDir] = useState<string | null>(null);
  const suppressClickRef = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  const scrollParentRef = useRef<HTMLDivElement>(null);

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
    };

    const onCancel = () => {
      cleanup();
      if (started) endPointerDrag();
    };

    const hasFolders = entry.isDir || (paths.length > 1 && selectedEntries.some(item => item.isDir));
    const hitTestTarget = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      if (!el) return null;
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
      setDragHoverTarget(hitTestTarget(me.clientX, me.clientY));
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
        const filePaths = new Set(entries.filter(item => !item.isDir).map(item => item.path));
        useStore.getState().addFavorites(paths, target.group, filePaths);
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
            dirs.length === 1
              ? "已在新标签页打开"
              : `已打开 ${dirs.length} 个新标签页`,
            "success"
          );
        }
      } else if (target?.kind === "trash") {
        endPointerDrag();
        try {
          const res = await api.deleteEntries(paths, false);
          if (res.errors.length > 0) showToast(res.errors[0], "error");
          else if (res.succeeded.length > 0) {
            showToast(`已移入回收站 ${res.succeeded.length} 项`, "success");
            await loadDir();
          }
        } catch (err) {
          showToast(String(err), "error");
        }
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
    const current = () => id === requestId.current && active();
    setLoading(true);
    setError(null);
    try {
      const list = await api.listDir(tab.path, settings.showHidden);
      if (!current()) return;
      setEntries(list);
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
    void loadDir();
    void api.watchDir(paneId, tab.path);
    return () => {
      void api.unwatchDir(paneId);
    };
  }, [tab.path, paneId, loadDir]);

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

  // Sort & filter (with Chinese pinyin initials + pinned-in-dir folders always on top!)
  const sortedEntries = useMemo(() => {

    const dirMult = tab.sortOrder === "asc" ? 1 : -1;
    return [...entries].sort((a, b) => {
      // Directories first
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      // Pinned-in-dir folders stay at very top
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
          return a.extension.localeCompare(b.extension) * dirMult || a.name.localeCompare(b.name) * dirMult;
        default:
          return byName.compare(a.name, b.name) * dirMult;
      }
    });
  }, [entries, tab.sortBy, tab.sortOrder, pinnedFolders]);

  const query = tab.filter.trim();
  const visibleEntries = useMemo(() => query
    ? sortedEntries.filter((entry) => matchesFilter(entry.name, query))
    : sortedEntries, [sortedEntries, query]);
  const grid = settings.viewMode === "grid";
  const [paneWidth, setPaneWidth] = useState(0);
  React.useLayoutEffect(() => {
    const el = scrollParentRef.current;
    if (!el || !grid) return;
    const measure = () => setPaneWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [grid]);
  const columns = grid ? Math.max(1, Math.floor((paneWidth - 20) / 140)) : 1;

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

  const virtualizer = useVirtualizer({
    count: Math.ceil(visibleEntries.length / columns),
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => grid ? 170 : ROW_HEIGHT,
    overscan: grid ? 2 : 12,
  });

  React.useLayoutEffect(() => { virtualizer.measure(); }, [grid, columns]);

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

  const selectedSet = useMemo(() => new Set(tab.selectedPaths), [tab.selectedPaths]);
  const cutSet = useMemo(
    () =>
      clipboard?.mode === "cut" ? new Set(clipboard.paths) : new Set<string>(),
    [clipboard]
  );

  const selectedEntries = useMemo(
    () => selectedSet.size ? visibleEntries.filter((e) => selectedSet.has(e.path)) : [],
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
      const ok = window.confirm(`确定永久删除这 ${paths.length} 项吗？此操作无法撤销。`);
      if (!ok) return;
    }
    try {
      const res = await api.deleteEntries(paths, permanent);
      if (res.errors.length > 0) {
        showToast(`删除出错: ${res.errors[0]}`, "error");
      } else {
        showToast(
          permanent
            ? `已永久删除 ${res.succeeded.length} 项`
            : `已移入回收站 ${res.succeeded.length} 项`,
          "success"
        );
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

    const jobId = generateId();
    try {
      const res = await api.copyOrMoveWithProgress(
        jobId,
        sources,
        tab.path,
        isMove,
        "rename"
      );
      finishTransfer(res, isMove ? "移动" : "复制");
      if (isMove && res.succeeded.length === sources.length) {
        setClipboard(null);
        void api.clearClipboardFiles().catch(() => {});
      }
      await loadDir();
    } catch (e) {
      showToast(String(e), "error");
    }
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
      case "openNewTab":
        if (target?.isDir) addTab(target.path, paneId, false);
        break;
      case "preview":
        if (target && !target.isDir) onPreview(target, visibleEntries);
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
                const result = await api.copyOrMoveWithProgress(generateId(), batchPaths, newDir, true);
                finishTransfer(result, "移动");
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
        await copyToClipboardText(
          batchPaths.map(toForwardSlash).join("\n"),
          "正斜杠路径 (/)"
        );
        break;
      case "copyName":
        if (target) await copyToClipboardText(target.name, "文件名");
        break;
      case "copyNameNoExt":
        if (target)
          await copyToClipboardText(
            stripExtension(target.name, target.isDir),
            "无扩展名文件名"
          );
        break;
      case "folderColor":
        if (target?.isDir && typeof payload === "string") useStore.getState().setFolderColor(target.path, payload);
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
        onPromptInput({
          title: "新建文件夹",
          placeholder: "请输入文件夹名称",
          onConfirm: async (name) => {
            try {
              const p = await api.createDir(tab.path, name);
              await loadDir();
              setSelectedPaths([p], paneId);
              showToast(`已新建「${name}」`, "success");
            } catch (e) {
              showToast(String(e), "error");
            }
          },
        });
        break;
      case "newFile":
        onPromptInput({
          title: "新建空文件",
          placeholder: "例如 notes.txt",
          onConfirm: async (name) => {
            try {
              const p = await api.createFile(tab.path, name);
              await loadDir();
              setSelectedPaths([p], paneId);
              showToast(`已新建「${name}」`, "success");
            } catch (e) {
              showToast(String(e), "error");
            }
          },
        });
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

  // Expose pane-specific commands via keyboard listener when focused
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !isFocused || document.querySelector('[aria-modal="true"]')) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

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
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (visibleEntries.length === 0) return;
        const curIdx =
          tab.selectedPaths.length > 0
            ? visibleEntries.findIndex(
                (x) => x.path === tab.selectedPaths[tab.selectedPaths.length - 1]
              )
            : -1;
        const nextIdx =
          e.key === "ArrowDown"
            ? Math.min(visibleEntries.length - 1, curIdx < 0 ? 0 : curIdx + columns)
            : Math.max(0, curIdx <= 0 ? 0 : curIdx - columns);
        setSelectedPaths([visibleEntries[nextIdx].path], paneId);
        setAnchorIndex(nextIdx);
        virtualizer.scrollToIndex(Math.floor(nextIdx / columns), { align: "auto" });
      } else if (e.key === "Enter" && selectedEntries.length === 1) {
        e.preventDefault();
        void handleOpenEntry(selectedEntries[0]);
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
        onPromptInput({
          title: "新建文件夹",
          placeholder: "请输入文件夹名称",
          onConfirm: async (name) => {
            try {
              const p = await api.createDir(tab.path, name);
              await loadDir();
              setSelectedPaths([p], paneId);
            } catch (err) {
              showToast(String(err), "error");
            }
          },
        });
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
      } else if (e.key === "Escape" && clipboard?.mode === "cut") {
        setClipboard(null);
      } else if (e.key === " " && selectedEntries.length >= 1) {
        e.preventDefault();
        onPreview(selectedEntries[0], visibleEntries);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const segments = splitPathSegments(tab.path);
  const canBack = tab.historyIndex > 0;
  const canForward = tab.historyIndex < tab.history.length - 1;
  const canUp = !!getParentPath(tab.path);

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

  const sortIndicator = (field: SortField) => {
    if (tab.sortBy !== field) return "";
    return tab.sortOrder === "asc" ? " ▲" : " ▼";
  };

  return (
    <div
      className="flex-1 min-w-0 flex flex-col h-full relative"
      style={{
        background: "var(--tf-surface)",
        outline:
          splitEnabled && isFocused ? "1px solid var(--tf-accent)" : "none",
        outlineOffset: "-1px",
      }}
      onMouseDown={() => setActivePane(paneId)}
      onClick={() => setCtxMenu(null)}
    >
      {/* Right pane mini tab strip when split enabled */}
      {splitEnabled && paneId === "right" && (
        <div
          data-drop-new-tab="right"
          className="flex items-center gap-1 px-2 pt-1 overflow-x-auto text-[13px] shrink-0"
          style={{
            background: "var(--tf-chrome)",
            borderBottom: "1px solid var(--tf-border)",
          }}
          onDragOver={(e) => {
            if (draggingPaths.length > 0) {
              e.preventDefault();
            }
          }}
          onDrop={async (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (draggingPaths.length === 0) return;
            const paths = [...draggingPaths];
            setDraggingPaths([]);
            let opened = 0;
            for (const p of paths) {
              try {
                if (await api.pathExists(p)) {
                  addTab(p, "right");
                  opened++;
                }
              } catch {
                // ignore
              }
            }
            if (opened === 0) showToast("请拖入文件夹以新建标签页", "info");
          }}
        >
          {rightTabs.map((t) => {
            const active = t.id === rightActiveTabId;
            return (
              <div
                key={t.id}
                onClick={() => selectTab(t.id, "right")}
                onDoubleClick={e => {
                  e.stopPropagation();
                  if (!(e.target as HTMLElement).closest("button")) closeTab(t.id, "right");
                }}
                className="flex items-center gap-1 px-2 py-1 rounded-t cursor-pointer"
                style={{
                  background: active ? "var(--tf-surface)" : "transparent",
                  color: active ? "var(--tf-text)" : "var(--tf-muted)",
                  borderBottom: active ? "2px solid var(--tf-accent)" : "2px solid transparent",
                }}
              >
                <span className="truncate max-w-[120px]">{t.title}</span>
                <button title={t.pinned ? "取消固定" : "固定标签"}
                  onClick={(e) => { e.stopPropagation(); useStore.getState().toggleTabPin(t.id, "right"); }}>
                  <Pin size={12} color={t.pinned ? "var(--tf-accent)" : "var(--tf-muted)"} fill={t.pinned ? "currentColor" : "none"} />
                </button>
                {!t.pinned && rightTabs.length > 1 && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(t.id, "right");
                    }}
                    className="opacity-60 hover:opacity-100"
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
          <button
            onClick={() => addTab(tab.path, "right", true)}
            className="px-1.5 py-0.5 rounded opacity-70 hover:opacity-100 cursor-pointer"
            style={{ color: "var(--tf-muted)" }}
          >
            +
          </button>
        </div>
      )}

      {/* Address & action toolbar */}
      <div
        className="flex items-center gap-1.5 px-2 py-1.5 shrink-0"
        style={{
          background: "var(--tf-surface)",
          borderBottom: "1px solid var(--tf-border)",
        }}
      >
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            disabled={!canBack}
            onClick={() => goBack(paneId)}
            title="后退 (Alt+←)"
            className="p-1.5 rounded-[2px] hover:bg-[var(--tf-hover)] disabled:opacity-30 cursor-pointer disabled:cursor-default"
            style={{ color: "var(--tf-muted)" }}
          >
            <ArrowLeft size={14} />
          </button>
          <button
            disabled={!canForward}
            onClick={() => goForward(paneId)}
            title="前进 (Alt+→)"
            className="p-1.5 rounded-[2px] hover:bg-[var(--tf-hover)] disabled:opacity-30 cursor-pointer disabled:cursor-default"
            style={{ color: "var(--tf-muted)" }}
          >
            <ArrowRight size={14} />
          </button>
          <button
            disabled={!canUp}
            onClick={() => goUp(paneId)}
            title="上级目录 (Backspace)"
            className="p-1.5 rounded-[2px] hover:bg-[var(--tf-hover)] disabled:opacity-30 cursor-pointer disabled:cursor-default"
            style={{ color: "var(--tf-muted)" }}
          >
            <ArrowUp size={14} />
          </button>
        </div>

        {/* Breadcrumb / editable address bar */}
        <div
          className="flex-1 min-w-0 h-7 px-2 rounded-[2px] flex items-center text-[13px] overflow-hidden cursor-text"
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
              value={pathDraft}
              onChange={(e) => setPathDraft(e.target.value)}
              onBlur={() => setEditingPath(false)}
              onKeyDown={async (e) => {
                if (e.key === "Escape") {
                  setEditingPath(false);
                } else if (e.key === "Enter") {
                  const raw = pathDraft.trim().toLowerCase();
                  if (raw === "cmd") {
                    setEditingPath(false);
                    await api.openTerminal(tab.path, "cmd");
                    return;
                  }
                  if (raw === "powershell" || raw === "pwsh") {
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
                  const ok = await api.pathExists(target);
                  if (ok) {
                    navigate(target, paneId);
                    setEditingPath(false);
                  } else {
                    showToast(`目录不存在: ${target}`, "error");
                  }
                }
              }}
              className="w-full bg-transparent outline-none text-[13.5px]"
              style={{ color: "var(--tf-text)" }}
            />
          ) : (
            <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
              <div className="flex items-center gap-0.5 overflow-x-auto whitespace-nowrap min-w-0">
                {segments.map((seg, i) => (
                  <React.Fragment key={seg.fullPath}>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(seg.fullPath, paneId);
                      }}
                      className="px-1.5 py-0.5 rounded hover:bg-[var(--tf-hover)] cursor-pointer transition"
                      style={{
                        color:
                          i === segments.length - 1
                            ? "var(--tf-text)"
                            : "var(--tf-muted)",
                        fontWeight: i === segments.length - 1 ? 600 : 400,
                      }}
                    >
                      {seg.label}
                    </button>
                    {i < segments.length - 1 && (
                      <span style={{ color: "var(--tf-muted)", opacity: 0.5 }}>
                        ›
                      </span>
                    )}
                  </React.Fragment>
                ))}
              </div>
              {gitInfo && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    navigate(gitInfo.root, paneId);
                  }}
                  title={`Git 仓库：${gitInfo.root}${
                    gitInfo.dirtyCount > 0 ? `（${gitInfo.dirtyCount} 项变更）` : "（工作区干净）"
                  }，点击跳转到根目录`}
                  className="shrink-0 flex items-center gap-1 px-2 py-0.5 rounded-full text-xs cursor-pointer transition hover:opacity-85 whitespace-nowrap"
                  style={{
                    background: "var(--tf-accent-soft)",
                    color: "var(--tf-accent)",
                  }}
                >
                  <GitBranch size={12} className="shrink-0" />
                  <span className="max-w-[110px] truncate">{gitInfo.branch}</span>
                  {gitInfo.dirtyCount > 0 && (
                    <span
                      className="px-1 rounded text-[11px] font-semibold tabular"
                      style={{ color: "#d97706" }}
                    >
                      •{gitInfo.dirtyCount}
                    </span>
                  )}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Filter input */}
        <div className="relative w-44 sm:w-52 shrink-0">
          <Search
            size={15}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: "var(--tf-muted)" }}
          />
          <input
            ref={filterInputRef}
            value={tab.filter}
            onChange={(e) => setFilter(e.target.value, paneId)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setFilter("", paneId);
                (e.target as HTMLInputElement).blur();
              }
            }}
            placeholder="搜索 / 过滤... (Ctrl+F)"
            className="w-full h-7 pl-7 pr-2 rounded-[2px] text-[12.5px] outline-none placeholder:text-[var(--tf-muted)]"
            style={{
              background: "var(--tf-surface)",
              border: "1px solid var(--tf-border)",
              color: "var(--tf-text)",
            }}
          />
        </div>

        {/* Quick actions */}
        <button
          onClick={() =>
            updateSettings({
              viewMode: settings.viewMode === "list" ? "grid" : "list",
            })
          }
          title={settings.viewMode === "list" ? "切换网格缩略图视图" : "切换列表视图"}
          className="p-2 rounded-lg hover:bg-[var(--tf-hover)] cursor-pointer shrink-0"
          style={{
            color: settings.viewMode === "grid" ? "var(--tf-accent)" : "var(--tf-muted)",
            background: settings.viewMode === "grid" ? "var(--tf-accent-soft)" : "transparent",
          }}
        >
          {settings.viewMode === "list" ? <LayoutGrid size={16} /> : <List size={16} />}
        </button>
        <button
          onClick={() => void api.openTerminal(tab.path, settings.defaultShell)}
          title="在此处打开 CMD (Alt+T)"
          className="p-2 rounded-lg hover:bg-[var(--tf-hover)] cursor-pointer shrink-0"
          style={{ color: "var(--tf-muted)" }}
        >
          <Terminal size={16} />
        </button>
        <button
          onClick={() => updateSettings({ showHidden: !settings.showHidden })}
          title={settings.showHidden ? "隐藏系统/隐藏文件" : "显示系统/隐藏文件"}
          className="p-2 rounded-lg hover:bg-[var(--tf-hover)] cursor-pointer shrink-0"
          style={{
            color: settings.showHidden ? "var(--tf-accent)" : "var(--tf-muted)",
          }}
        >
          {settings.showHidden ? <Eye size={16} /> : <EyeOff size={16} />}
        </button>
        <button
          onClick={() => void loadDir()}
          title="刷新 (F5)"
          className="p-2 rounded-lg hover:bg-[var(--tf-hover)] cursor-pointer shrink-0"
          style={{ color: "var(--tf-muted)" }}
        >
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
        </button>
      </div>

      {/* Column headers (List view only) */}
      {settings.viewMode === "list" && (
        <div
          className="flex items-center px-3 h-7 text-[12px] shrink-0 select-none"
          style={{
            color: "var(--tf-muted)",
            borderBottom: "1px solid var(--tf-border)",
            background: "var(--tf-surface)",
          }}
        >
          <button
            onClick={() => setSort("name", paneId)}
            className="flex-1 h-full text-left pr-2 cursor-pointer hover:bg-[var(--tf-hover)]"
            style={{ borderRight: "1px solid var(--tf-border)" }}
          >
            名称{sortIndicator("name")}
          </button>
          <button
            onClick={() => setSort("modified", paneId)}
            className="w-36 h-full shrink-0 text-left px-2 hidden md:block cursor-pointer hover:bg-[var(--tf-hover)]"
            style={{ borderRight: "1px solid var(--tf-border)" }}
          >
            修改日期{sortIndicator("modified")}
          </button>
          <button
            onClick={() => setSort("type", paneId)}
            className="w-20 h-full shrink-0 text-left px-2 hidden lg:block cursor-pointer hover:bg-[var(--tf-hover)]"
            style={{ borderRight: "1px solid var(--tf-border)" }}
          >
            类型{sortIndicator("type")}
          </button>
          <button
            onClick={() => setSort("size", paneId)}
            className="w-24 h-full shrink-0 text-right pl-2 cursor-pointer hover:bg-[var(--tf-hover)]"
          >
            大小{sortIndicator("size")}
          </button>
        </div>
      )}

      {/* Virtualized list body — double-click blank area goes UP! */}
      <div
        ref={scrollParentRef}
        className="flex-1 overflow-y-auto relative outline-none"
        tabIndex={0}
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.blank === "1") {
            goUp(paneId);
          }
        }}
        onContextMenu={(e) => void handleRowContextMenu(e, null)}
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
        {error ? (
          <div
            className="p-6 text-center text-[13px]"
            style={{ color: "var(--tf-danger)" }}
          >
            {error}
          </div>
        ) : visibleEntries.length === 0 && !loading ? (
          <div
            data-blank="1"
            className="p-10 text-center text-[13.5px] h-full"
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
              <div key={row.key} data-blank="1" className="absolute top-0 inset-x-4 grid gap-3 pt-2"
                style={{ transform: `translateY(${row.start}px)`, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
              {visibleEntries.slice(row.index * columns, (row.index + 1) * columns).map((entry, offset) => {
              const idx = row.index * columns + offset;
              const isSelected = selectedSet.has(entry.path);
              const isCut = cutSet.has(entry.path);
              const pinInfo = entry.isDir
                ? pinnedFolders[entry.path.toLowerCase()]
                : undefined;
              const isImage =
                !entry.isDir &&
                ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"].includes(
                  entry.extension
                );
              const isDropTarget =
                dropTargetDir === entry.path ||
                (dragHoverTarget?.kind === "dir" &&
                  isSamePath(dragHoverTarget.path, entry.path));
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
                  className={`tf-row ${isSelected ? "is-selected" : ""} flex flex-col min-w-0 items-center gap-2 p-2.5 rounded-xl cursor-pointer transition`}
                  style={{
                    opacity: isCut ? 0.42 : entry.isHidden ? 0.65 : 1,
                    outline: isDropTarget ? "1.5px solid var(--tf-accent)" : "none",
                  }}
                >
                  <div
                    className="relative w-full h-[112px] rounded-lg flex items-center justify-center overflow-hidden"
                    style={{ background: "var(--tf-chrome)" }}
                  >
                    {isImage ? (
                      <Thumbnail entry={entry} />
                    ) : entry.isDir ? (
                      <FolderIcon size={46} color={pinInfo?.color} />
                    ) : (
                      <div className="scale-[2.2] opacity-85">
                        {getFileIcon(entry)}
                      </div>
                    )}
                    {gitCode && (
                      <span
                        title={`Git: ${gitCode}`}
                        className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded text-[11px] font-semibold leading-none tabular"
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
                    <input ref={renameInputRef} className="w-full text-center text-[13px] border rounded"
                      value={renameDraft} onChange={(e) => setRenameDraft(e.target.value)}
                      onClick={(e) => e.stopPropagation()} onBlur={() => void commitRename()}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === "Enter") void commitRename();
                        if (e.key === "Escape") setRenamingPath(null);
                      }} />
                  ) : <div className="w-full text-center text-[13px] truncate" title={entry.name}>{entry.name}</div>}
                </div>
              );
              })}
              </div>
            ))}
          </div>
        ) : (
          <div
            data-blank="1"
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
              const pinInfo = entry.isDir
                ? pinnedFolders[entry.path.toLowerCase()]
                : undefined;
              const isRenaming = renamingPath === entry.path;
              const isDropTarget =
                dropTargetDir === entry.path ||
                (dragHoverTarget?.kind === "dir" &&
                  isSamePath(dragHoverTarget.path, entry.path));

              return (
                <div
                  key={entry.path}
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
                  className={`tf-row ${isSelected ? "is-selected" : ""} flex items-center px-3 text-[13px] cursor-pointer`}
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
                    {getFileIcon(entry, pinInfo?.color)}
                    {isRenaming ? (
                      <input
                        ref={renameInputRef}
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={() => void commitRename()}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === "Enter") void commitRename();
                          if (e.key === "Escape") setRenamingPath(null);
                        }}
                        onClick={(e) => e.stopPropagation()}
                        className="flex-1 min-w-0 px-1.5 py-0.5 rounded outline-none text-[13.5px]"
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
                        {(() => {
                          const code = gitInfo?.statuses[entry.path.toLowerCase()];
                          if (!code) return null;
                          const color =
                            code === "U" || code === "A"
                              ? "#16a34a"
                              : code === "D" || code === "!"
                                ? "#dc2626"
                                : code === "R"
                                  ? "#2563eb"
                                  : "#d97706";
                          return (
                            <span
                              title={`Git: ${code}`}
                              className="shrink-0 text-[11px] font-semibold px-1 rounded leading-tight tabular"
                              style={{ color }}
                            >
                              {code}
                            </span>
                          );
                        })()}
                      </span>
                    )}
                  </div>
                  <div
                    className="w-36 shrink-0 px-2 tabular hidden md:block text-[12.5px]"
                    style={{ color: "var(--tf-muted)" }}
                  >
                    {formatDate(entry.modifiedMs)}
                  </div>
                  <div
                    className="w-20 shrink-0 px-2 uppercase hidden lg:block truncate text-[12.5px]"
                    style={{ color: "var(--tf-muted)" }}
                  >
                    {entry.isDir ? "文件夹" : entry.extension || "文件"}
                  </div>
                  <div
                    className="w-24 shrink-0 pl-2 text-right tabular text-[12.5px]"
                    style={{ color: "var(--tf-muted)" }}
                  >
                    {entry.isDir ? "" : formatBytes(entry.size)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom status bar */}
      <div
        className="flex items-center justify-between px-4 py-2 text-[13px] tabular shrink-0 select-none"
        style={{
          background: "var(--tf-chrome)",
          borderTop: "1px solid var(--tf-border)",
          color: "var(--tf-muted)",
        }}
      >
        <div>
          {visibleEntries.length} 项
          {selectedEntries.length > 0 &&
            ` | 已选 ${selectedEntries.length} 项${
              selectedTotalSize > 0 ? ` (${formatBytes(selectedTotalSize)})` : ""
            }`}
          {clipboard?.mode === "cut" &&
            ` | 已剪切 ${clipboard.paths.length} 项`}
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden sm:inline">Shift+右键：系统菜单</span>
          {diskFree !== null && <span>剩余 {formatBytes(diskFree)}</span>}
        </div>
      </div>

      {renameItems.length > 0 && <BatchRename items={renameItems} all={entries}
        close={() => setRenameItems([])} refresh={() => { setSelectedPaths([], paneId); void loadDir(); }} />}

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
            ctxMenu.target?.isDir
              ? pinnedFolders[ctxMenu.target.path.toLowerCase()]
              : undefined
          }
          gitRoot={gitInfo?.root}
          gitDirtyCount={gitInfo?.dirtyCount}
          onClose={() => setCtxMenu(null)}
          onAction={(a, p) => void handleContextAction(a, p)}
        />
      )}
    </div>
  );
};
