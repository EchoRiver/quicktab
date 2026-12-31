import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Clock,
  Columns2,
  Copy,
  Eye,
  FileText,
  Folder,
  History,
  Minus,
  Monitor,
  Moon,
  Save,
  Search,
  Sun,
  Terminal,
  X,
} from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useStore } from "../store";
import { api } from "../api";
import { confirmDialog } from "../dialogs";
import { FolderIcon } from "./FolderIcon";
import type { SavedSearch, SearchMode, SearchResultItem } from "../types";
import { THIS_PC, formatBytes, getParentPath, isSamePath } from "../utils";

interface CommandPaletteProps {
  onClose: () => void;
  onOpenCmd: () => void;
}

type CommandEntry = {
  id: string;
  label: string;
  hint: string;
  icon: React.ReactNode;
  run: () => void | Promise<void>;
};

type PaletteEntry =
  | { kind: "command"; id: string; label: string; hint: string; icon: React.ReactNode; run: () => void | Promise<void> }
  | { kind: "file"; id: string; result: SearchResultItem }
  | { kind: "history"; id: string; query: string }
  | { kind: "saved"; id: string; saved: SavedSearch };

const MODE_LABELS: { value: SearchMode; label: string; hint: string }[] = [
  { value: "name", label: "文件名", hint: "按名称包含匹配" },
  { value: "content", label: "文件内容", hint: "在当前目录及子目录的文本文件中搜索内容（≤2MB）" },
  { value: "wildcard", label: "通配符", hint: "支持 * 和 ?，例如 *.log 或 报告?.docx" },
  { value: "regex", label: "正则", hint: "按正则表达式匹配文件名" },
];

function modeLabel(mode: SearchMode): string {
  return MODE_LABELS.find((m) => m.value === mode)?.label || "文件名";
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ onClose, onOpenCmd }) => {
  const {
    pinnedFolders,
    favorites,
    workspaces,
    settings,
    activePane,
    getActiveTab,
    navigate,
    applyWorkspace,
    toggleSplit,
    updateSettings,
    setSelectedPaths,
    setRevealPath,
  } = useStore();

  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [everythingActive, setEverythingActive] = useState(false);
  const [globalSearch, setGlobalSearch] = useState(false);
  const [searchMode, setSearchMode] = useState<SearchMode>("name");
  const [searchError, setSearchError] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [savingSearch, setSavingSearch] = useState(false);
  const [saveName, setSaveName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const saveInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api
      .isEverythingRunning()
      .then(setEverythingActive)
      .catch((e) => {
        console.warn("[everything] check failed:", e);
        setEverythingActive(false);
      });
  }, []);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (savingSearch) saveInputRef.current?.focus();
  }, [savingSearch]);

  // Close on Escape even when focus is on a result button instead of the input.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const currentDir = getActiveTab(activePane)?.path || "C:\\";

  // Static quick jumps & commands
  const staticItems = useMemo(() => {
    const items: CommandEntry[] = [];

    Object.values(pinnedFolders).forEach((p) => {
      items.push({
        id: `pin-${p.path}`,
        label: p.label,
        hint: `固定 · ${p.path}`,
        icon: <FolderIcon size={15} color={p.color} />,
        run: () => navigate(p.path, activePane),
      });
    });

    favorites.forEach((f) => {
      items.push({
        id: `fav-${f.path}`,
        label: f.label,
        hint: `收藏 · ${f.path}`,
        icon: <FolderIcon size={15} />,
        run: () => {
          if (f.isFile) {
            void api.openPath(f.path).catch(() => {});
          } else {
            navigate(f.path, activePane);
          }
        },
      });
    });

    workspaces.forEach((ws) => {
      items.push({
        id: `ws-${ws.id}`,
        label: `工作区：${ws.name}`,
        hint: "切换工作区",
        icon: <Folder size={14} color="var(--tf-accent)" />,
        run: async () => {
          const ok = await confirmDialog({
            title: "切换工作区",
            message: `切换到「${ws.name}」将用其保存的标签页与分屏布局替换当前界面。`,
            detail: `包含 ${ws.leftTabs.length + (ws.splitEnabled ? ws.rightTabs.length : 0)} 个标签页${
              ws.splitEnabled ? "，左右分屏" : ""
            }`,
            confirmLabel: "切换",
          });
          if (ok) applyWorkspace(ws);
        },
      });
    });

    items.push(
      {
        id: "cmd-open",
        label: "在此处打开终端",
        hint: "Alt+T",
        icon: <Terminal size={14} />,
        run: onOpenCmd,
      },
      {
        id: "cmd-split",
        label: "切换左右分屏",
        hint: "Ctrl+E",
        icon: <Columns2 size={14} />,
        run: toggleSplit,
      },
      {
        id: "cmd-dup",
        label: "查找重复文件（当前目录及子目录）",
        hint: "工具",
        icon: <FileText size={14} />,
        run: () => {
          window.dispatchEvent(new CustomEvent("qt-open-duplicates"));
        },
      },
      {
        id: "cmd-hidden",
        label: settings.showHidden ? "隐藏系统/隐藏文件" : "显示系统/隐藏文件",
        hint: "设置",
        icon: <Eye size={14} />,
        run: () => updateSettings({ showHidden: !settings.showHidden }),
      },
      {
        id: "cmd-foldersize",
        label: settings.showFolderSizes ? "隐藏文件夹大小" : "显示文件夹大小（按需统计）",
        hint: "视图",
        icon: <Search size={14} />,
        run: () => updateSettings({ showFolderSizes: !settings.showFolderSizes }),
      },
      {
        id: "cmd-theme-light",
        label: "切换到浅色模式",
        hint: "外观",
        icon: <Sun size={14} />,
        run: () => updateSettings({ theme: "light" }),
      },
      {
        id: "cmd-theme-dark",
        label: "切换到深色模式",
        hint: "外观",
        icon: <Moon size={14} />,
        run: () => updateSettings({ theme: "dark" }),
      },
      {
        id: "cmd-theme-system",
        label: "外观跟随系统",
        hint: "外观",
        icon: <Monitor size={14} />,
        run: () => updateSettings({ theme: "system" }),
      },
      {
        id: "cmd-minimize",
        label: "最小化窗口",
        hint: "Ctrl+M",
        icon: <Minus size={14} />,
        run: () => void getCurrentWindow().minimize(),
      }
    );

    return items;
  }, [
    pinnedFolders,
    favorites,
    workspaces,
    settings,
    activePane,
    navigate,
    applyWorkspace,
    onOpenCmd,
    toggleSplit,
    updateSettings,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return staticItems.slice(0, 12);
    return staticItems.filter(
      (it) => it.label.toLowerCase().includes(q) || it.hint.toLowerCase().includes(q)
    );
  }, [query, staticItems]);

  useEffect(() => {
    const q = query.trim();
    setSearchError("");
    setSearchResults([]);
    setSearching(q.length >= 1);
    if (q.length < 1) return;
    let active = true;
    const timer = window.setTimeout(() => {
      const root = globalSearch && searchMode !== "content" ? "" : currentDir;
      if (root === THIS_PC) {
        setSearching(false);
        setSearchError("请先打开文件夹，或切换到全盘文件名搜索");
        return;
      }
      api
        .searchFiles(root, q, 25, searchMode)
        .then((items) => {
          if (active) setSearchResults(items);
        })
        .catch((error) => {
          if (active) setSearchError(String(error));
        })
        .finally(() => {
          if (active) setSearching(false);
        });
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, currentDir, globalSearch, searchMode]);

  const searchHistory = settings.searchHistory || [];
  const savedSearches = settings.savedSearches || [];
  const showSuggestions = query.trim().length === 0;

  const entries: PaletteEntry[] = useMemo(() => {
    const list: PaletteEntry[] = [];
    if (showSuggestions) {
      savedSearches.forEach((saved) => list.push({ kind: "saved", id: `saved-${saved.id}`, saved }));
      searchHistory.slice(0, 5).forEach((q) => list.push({ kind: "history", id: `hist-${q}`, query: q }));
    }
    filtered.forEach((item) => list.push({ kind: "command", ...item }));
    searchResults.forEach((result) =>
      list.push({ kind: "file", id: `file-${result.path}-${result.line ?? 0}`, result })
    );
    return list;
  }, [showSuggestions, savedSearches, searchHistory, filtered, searchResults]);

  // Keep the highlight in range whenever the list changes
  useEffect(() => {
    setActiveIndex((i) => (entries.length === 0 ? 0 : Math.min(i, entries.length - 1)));
  }, [entries]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  const rememberSearch = (q: string) => {
    const value = q.trim();
    if (!value) return;
    const state = useStore.getState();
    const next = [value, ...(state.settings.searchHistory || []).filter((x) => x !== value)].slice(0, 12);
    state.updateSettings({ searchHistory: next });
  };

  const openFileResult = async (res: SearchResultItem) => {
    if (res.isDir) {
      navigate(res.path, activePane);
      return;
    }
    const parent = getParentPath(res.path);
    if (!parent) return;
    navigate(parent, activePane);
    const state = useStore.getState();
    if (isSamePath(state.getActiveTab(activePane)?.path || "", parent)) {
      state.setSelectedPaths([res.path], activePane);
      state.setRevealPath(res.path);
    }
  };

  const applySaved = (saved: SavedSearch) => {
    setQuery(saved.query);
    setSearchMode(saved.mode);
    setGlobalSearch(saved.scope === "global");
    setActiveIndex(0);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const saveCurrentSearch = () => {
    const q = query.trim();
    if (!q) return;
    const name = saveName.trim() || q;
    const saved: SavedSearch = {
      id: Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3),
      name,
      query: q,
      scope: globalSearch ? "global" : "dir",
      mode: searchMode,
    };
    updateSettings({ savedSearches: [...savedSearches, saved] });
    setSavingSearch(false);
    setSaveName("");
    useStore.getState().showToast(`已保存搜索「${name}」`, "success");
  };

  const runEntry = async (entry: PaletteEntry | undefined) => {
    if (!entry) return;
    if (entry.kind === "command") {
      rememberSearch(query);
      onClose();
      await entry.run();
    } else if (entry.kind === "file") {
      rememberSearch(query);
      onClose();
      await openFileResult(entry.result);
    } else if (entry.kind === "history") {
      setQuery(entry.query);
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    } else if (entry.kind === "saved") {
      applySaved(entry.saved);
    }
  };

  const removeSaved = (id: string) => {
    updateSettings({ savedSearches: savedSearches.filter((s) => s.id !== id) });
  };

  const copyAllPaths = () => {
    if (searchResults.length === 0) return;
    void navigator.clipboard
      .writeText(searchResults.map((r) => r.path).join("\n"))
      .then(() => useStore.getState().showToast(`已复制 ${searchResults.length} 条结果路径`, "success"))
      .catch(() => useStore.getState().showToast("复制失败", "error"));
  };

  const renderRow = (entry: PaletteEntry, idx: number) => {
    const selected = activeIndex === idx;
    const common = {
      id: `palette-item-${idx}`,
      role: "option",
      "aria-selected": selected,
      "data-index": idx,
      onMouseMove: () => setActiveIndex(idx),
    };
    if (entry.kind === "saved") {
      return (
        <div key={entry.id} className="flex items-center gap-1">
          <button
            type="button"
            {...common}
            className="tf-ctx-item flex-1 min-w-0 flex items-center justify-between gap-2 px-3 py-1.5 rounded-md cursor-pointer text-left"
            style={selected ? { background: "var(--tf-accent-soft)" } : undefined}
            onClick={() => void runEntry(entry)}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Save size={13} style={{ color: "var(--tf-accent)" }} />
              <span className="truncate">{entry.saved.name}</span>
            </span>
            <span className="text-xs truncate max-w-[240px] shrink-0" style={{ color: "var(--tf-muted)" }}>
              {modeLabel(entry.saved.mode)} · {entry.saved.scope === "global" ? "全盘" : "当前目录"} · {entry.saved.query}
            </span>
          </button>
          <button
            type="button"
            aria-label={`删除保存的搜索 ${entry.saved.name}`}
            title="删除此保存的搜索"
            className="p-1.5 rounded cursor-pointer hover:bg-[var(--tf-hover)] shrink-0"
            style={{ color: "var(--tf-muted)" }}
            onClick={(e) => {
              e.stopPropagation();
              removeSaved(entry.saved.id);
            }}
          >
            <X size={12} />
          </button>
        </div>
      );
    }
    if (entry.kind === "history") {
      return (
        <button
          key={entry.id}
          type="button"
          {...common}
          className="tf-ctx-item w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-md cursor-pointer text-left"
          style={selected ? { background: "var(--tf-accent-soft)" } : undefined}
          onClick={() => void runEntry(entry)}
        >
          <span className="flex items-center gap-2 min-w-0">
            <History size={13} style={{ color: "var(--tf-muted)" }} />
            <span className="truncate">{entry.query}</span>
          </span>
          <span className="text-xs shrink-0" style={{ color: "var(--tf-muted)" }}>最近搜索</span>
        </button>
      );
    }
    if (entry.kind === "command") {
      return (
        <button
          key={entry.id}
          type="button"
          {...common}
          className="tf-ctx-item w-full flex items-center justify-between gap-2 px-3 py-2 rounded-md cursor-pointer text-left"
          style={selected ? { background: "var(--tf-accent-soft)" } : undefined}
          onClick={() => void runEntry(entry)}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            {entry.icon}
            <span className="truncate font-normal">{entry.label}</span>
          </span>
          <span className="text-xs truncate max-w-[220px] shrink-0" style={{ color: "var(--tf-muted)" }}>
            {entry.hint}
          </span>
        </button>
      );
    }
    const res = entry.result;
    return (
      <button
        key={entry.id}
        type="button"
        {...common}
        className="tf-ctx-item w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-md cursor-pointer text-left"
        style={selected ? { background: "var(--tf-accent-soft)" } : undefined}
        onClick={() => void runEntry(entry)}
      >
        <span className="flex items-start gap-2 min-w-0 flex-1">
          {res.isDir ? (
            <FolderIcon size={15} />
          ) : (
            <Folder size={13} color="var(--tf-muted)" className="mt-0.5 shrink-0" />
          )}
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 min-w-0">
              <span className="truncate">{res.name}</span>
              {!res.isDir && (
                <span className="text-[12px] tabular shrink-0" style={{ color: "var(--tf-muted)" }}>
                  {formatBytes(res.size)}
                </span>
              )}
            </span>
            {res.snippet ? (
              <span className="block text-xs truncate" style={{ color: "var(--tf-muted)" }}>
                {res.line ? `第 ${res.line} 行：` : ""}
                {res.snippet}
              </span>
            ) : (
              <span className="block text-[12px] truncate" style={{ color: "var(--tf-muted)" }}>
                {res.path}
              </span>
            )}
          </span>
        </span>
        {res.snippet && (
          <span className="text-[12px] truncate max-w-[180px] shrink-0" style={{ color: "var(--tf-muted)" }} title={res.path}>
            {res.path}
          </span>
        )}
      </button>
    );
  };

  const searchingLabel = searching
    ? globalSearch && searchMode !== "content"
      ? "正在搜索全盘…"
      : searchMode === "content"
        ? "正在搜索文件内容…"
        : "正在搜索当前目录及子目录…"
    : "";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="命令面板与搜索"
      className="fixed inset-0 z-50 flex items-start justify-center pt-16 p-4"
      onClick={onClose}
    >
      <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.42)" }} />
      <div
        className="relative z-10 w-full max-w-2xl rounded-xl flex flex-col max-h-[74vh]"
        style={{
          background: "var(--tf-elevated)",
          border: "1px solid var(--tf-border)",
          boxShadow: "var(--tf-shadow)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-3.5 py-2.5" style={{ borderBottom: "1px solid var(--tf-border)" }}>
          <Search size={15} style={{ color: "var(--tf-muted)" }} />
          <input
            ref={inputRef}
            value={query}
            aria-label="搜索或输入命令"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={entries[activeIndex] ? `palette-item-${activeIndex}` : undefined}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                if (entries.length) setActiveIndex((i) => (i + 1) % entries.length);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                if (entries.length) setActiveIndex((i) => (i - 1 + entries.length) % entries.length);
              } else if (e.key === "Home") {
                e.preventDefault();
                setActiveIndex(0);
              } else if (e.key === "End") {
                e.preventDefault();
                setActiveIndex(Math.max(0, entries.length - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                void runEntry(entries[activeIndex]);
              }
            }}
            placeholder={
              searchMode === "content"
                ? "搜索文件内容（当前目录及子目录，文本 ≤ 2MB）…"
                : searchMode === "wildcard"
                  ? "文件名通配符，例如 *.log 或 报告?.docx…"
                  : searchMode === "regex"
                    ? "文件名正则表达式，例如 ^IMG_\\d+\\.jpg$…"
                    : globalSearch
                      ? "搜索 Everything 索引（支持其语法），或输入命令…"
                      : "搜索当前目录及子目录，或输入命令…"
            }
            className="flex-1 bg-transparent outline-none text-[14px] placeholder:text-[var(--tf-muted)]"
            style={{ color: "var(--tf-text)" }}
          />
          {query.trim().length >= 1 && !savingSearch && (
            <button
              type="button"
              title="把当前条件保存为常用搜索"
              className="flex items-center gap-1 px-2 h-7 rounded-md text-xs cursor-pointer hover:bg-[var(--tf-hover)] shrink-0"
              style={{ color: "var(--tf-muted)", border: "1px solid var(--tf-border)" }}
              onClick={() => {
                setSaveName(query.trim().slice(0, 30));
                setSavingSearch(true);
              }}
            >
              <Save size={12} /> 保存搜索
            </button>
          )}
          <span className="text-xs px-1.5 py-0.5 rounded shrink-0" style={{ color: "var(--tf-muted)", border: "1px solid var(--tf-border)" }}>
            ↑↓ Enter · Esc
          </span>
        </div>

        {savingSearch && (
          <div className="flex items-center gap-2 px-3.5 py-2 text-xs" style={{ borderBottom: "1px solid var(--tf-border)", background: "var(--tf-chrome)" }}>
            <span style={{ color: "var(--tf-muted)" }}>保存为：</span>
            <input
              ref={saveInputRef}
              value={saveName}
              aria-label="保存的搜索名称"
              onChange={(e) => setSaveName(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") saveCurrentSearch();
                if (e.key === "Escape") setSavingSearch(false);
              }}
              className="flex-1 max-w-[280px] h-7 px-2 rounded-md outline-none"
              style={{ background: "var(--tf-surface)", border: "1px solid var(--tf-border)", color: "var(--tf-text)" }}
            />
            <button type="button" className="px-2 h-7 rounded-md cursor-pointer font-semibold" style={{ background: "var(--tf-accent)", color: "#fff" }} onClick={saveCurrentSearch}>
              保存
            </button>
            <button type="button" className="px-2 h-7 rounded-md cursor-pointer" style={{ color: "var(--tf-muted)" }} onClick={() => setSavingSearch(false)}>
              取消
            </button>
          </div>
        )}

        {/* Search mode & scope bar */}
        <div
          className="px-3.5 py-1.5 text-xs flex items-center gap-1.5 flex-wrap"
          style={{ background: "var(--tf-chrome)", borderBottom: "1px solid var(--tf-border)" }}
        >
          <span style={{ color: "var(--tf-muted)" }}>搜索方式</span>
          {MODE_LABELS.map((m) => {
            const disabled = m.value === "content" && globalSearch;
            return (
              <button
                key={m.value}
                type="button"
                title={disabled ? "全盘内容搜索暂不支持，请切换到当前目录" : m.hint}
                aria-pressed={searchMode === m.value}
                disabled={disabled}
                className="rounded px-2 py-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                style={
                  searchMode === m.value
                    ? { background: "var(--tf-elevated)", color: "var(--tf-accent)" }
                    : { color: "var(--tf-muted)" }
                }
                onClick={() => {
                  setSearchMode(m.value);
                  setActiveIndex(0);
                  inputRef.current?.focus();
                }}
              >
                {m.label}
              </button>
            );
          })}
          {everythingActive && (
            <>
              <span className="ml-2" style={{ color: "var(--tf-muted)" }}>范围</span>
              {["当前目录", "全盘 · Everything"].map((label, index) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={globalSearch === Boolean(index)}
                  className="rounded px-2 py-1 cursor-pointer"
                  style={
                    globalSearch === Boolean(index)
                      ? { background: "var(--tf-elevated)", color: "var(--tf-accent)" }
                      : { color: "var(--tf-muted)" }
                  }
                  onClick={() => {
                    const nextGlobal = Boolean(index);
                    setGlobalSearch(nextGlobal);
                    if (nextGlobal && searchMode === "content") setSearchMode("name");
                    setActiveIndex(0);
                    inputRef.current?.focus();
                  }}
                >
                  {label}
                </button>
              ))}
            </>
          )}
        </div>

        <div ref={listRef} id="palette-list" role="listbox" className="overflow-y-auto p-1.5 text-[14px] space-y-0.5">
          {showSuggestions && savedSearches.length > 0 && (
            <div className="px-3 pt-1.5 pb-1 text-xs font-semibold" style={{ color: "var(--tf-muted)" }}>
              已保存的搜索
            </div>
          )}
          {showSuggestions &&
            savedSearches.map((s) =>
              renderRow(
                { kind: "saved", id: `saved-${s.id}`, saved: s },
                entries.findIndex((e) => e.kind === "saved" && e.saved.id === s.id)
              )
            )}
          {showSuggestions && searchHistory.length > 0 && (
            <div className="px-3 pt-1.5 pb-1 text-xs font-semibold flex items-center gap-1.5" style={{ color: "var(--tf-muted)" }}>
              <Clock size={11} /> 最近搜索
            </div>
          )}
          {showSuggestions &&
            searchHistory.slice(0, 5).map((q) =>
              renderRow(
                { kind: "history", id: `hist-${q}`, query: q },
                entries.findIndex((e) => e.kind === "history" && e.query === q)
              )
            )}
          {filtered.length > 0 && (
            <div className="px-3 pt-1.5 pb-1 text-xs font-semibold" style={{ color: "var(--tf-muted)" }}>
              命令与快捷位置
            </div>
          )}
          {entries.map((entry, idx) => {
            if (entry.kind === "saved" || entry.kind === "history") return null;
            return renderRow(entry, idx);
          })}

          <div className="px-3 pt-2 pb-1 text-xs font-semibold flex items-center justify-between gap-2" style={{ color: "var(--tf-muted)" }}>
            <span>
              {searching ? (
                searchingLabel
              ) : searchError ? (
                <span style={{ color: "var(--tf-danger)" }}>{searchError}</span>
              ) : query.trim().length >= 1 ? (
                `搜索结果（${searchResults.length}${searchResults.length >= 25 ? "+" : ""}，最多 25 项）`
              ) : (
                "输入关键字搜索文件；支持 文件名 / 内容 / 通配符 / 正则"
              )}
            </span>
            {searchResults.length > 0 && (
              <button
                type="button"
                className="flex items-center gap-1 px-1.5 py-0.5 rounded cursor-pointer hover:bg-[var(--tf-hover)] shrink-0"
                style={{ color: "var(--tf-accent)" }}
                onClick={copyAllPaths}
              >
                <Copy size={11} /> 复制全部路径
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
