import React, { useEffect, useMemo, useRef, useState } from "react";
import { Folder, Search, Terminal, Columns2, Eye, Sun, Minus } from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useStore } from "../store";
import { api } from "../api";
import type { SearchResultItem } from "../types";
import { getParentPath } from "../utils";

interface CommandPaletteProps {
  onClose: () => void;
  onOpenCmd: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  onClose,
  onOpenCmd,
}) => {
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
  } = useStore();

  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [everythingActive, setEverythingActive] = useState(false);
  const [globalSearch, setGlobalSearch] = useState(false);
  const [searchError, setSearchError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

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

  const currentDir = getActiveTab(activePane)?.path || "C:\\";

  // Static quick jumps & commands
  const staticItems = useMemo(() => {
    const items: {
      id: string;
      label: string;
      hint: string;
      icon: React.ReactNode;
      run: () => void;
    }[] = [];

    Object.values(pinnedFolders).forEach((p) => {
      items.push({
        id: `pin-${p.path}`,
        label: p.label,
        hint: `固定 · ${p.path}`,
        icon: <Folder size={14} fill={p.color} color={p.color} />,
        run: () => navigate(p.path, activePane),
      });
    });

    favorites.forEach((f) => {
      items.push({
        id: `fav-${f.path}`,
        label: f.label,
        hint: `收藏 · ${f.path}`,
        icon: <Folder size={14} fill="var(--tf-folder)" color="var(--tf-folder)" />,
        run: () => navigate(f.path, activePane),
      });
    });

    workspaces.forEach((ws) => {
      items.push({
        id: `ws-${ws.id}`,
        label: `工作区：${ws.name}`,
        hint: "切换工作区",
        icon: <Folder size={14} color="var(--tf-accent)" />,
        run: () => applyWorkspace(ws),
      });
    });

    items.push(
      {
        id: "cmd-open",
        label: "在此处打开 CMD",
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
        id: "cmd-hidden",
        label: settings.showHidden ? "隐藏系统/隐藏文件" : "显示系统/隐藏文件",
        hint: "设置",
        icon: <Eye size={14} />,
        run: () => updateSettings({ showHidden: !settings.showHidden }),
      },
      {
        id: "cmd-theme",
        label: settings.theme === "dark" ? "切换到浅色模式" : "切换到深色模式",
        hint: "外观",
        icon: <Sun size={14} />,
        run: () =>
          updateSettings({ theme: settings.theme === "dark" ? "light" : "dark" }),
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
      (it) =>
        it.label.toLowerCase().includes(q) || it.hint.toLowerCase().includes(q)
    );
  }, [query, staticItems]);

  useEffect(() => {
    const q = query.trim();
    setSearchError("");
    setSearchResults([]);
    setSearching(q.length >= 2);
    if (q.length < 2) return;
    let active = true;
    const timer = window.setTimeout(() => {
      api.searchFiles(globalSearch ? "" : currentDir, q, 25)
        .then((items) => { if (active) setSearchResults(items); })
        .catch((error) => { if (active) setSearchError(String(error)); })
        .finally(() => { if (active) setSearching(false); });
    }, 280);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, currentDir, globalSearch]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-20 p-4"
      onClick={onClose}
    >
      <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.42)" }} />
      <div
        className="relative z-10 w-full max-w-xl rounded-xl flex flex-col max-h-[68vh]"
        style={{
          background: "var(--tf-elevated)",
          border: "1px solid var(--tf-border)",
          boxShadow: "var(--tf-shadow)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center gap-2.5 px-3.5 py-2.5"
          style={{ borderBottom: "1px solid var(--tf-border)" }}
        >
          <Search size={15} style={{ color: "var(--tf-muted)" }} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "Enter" && filtered.length > 0) {
                filtered[0].run();
                onClose();
              }
            }}
            placeholder={globalSearch ? "搜索 Everything 索引或输入命令…" : "搜索当前目录及子目录，或输入命令…"}
            className="flex-1 bg-transparent outline-none text-[14px] placeholder:text-[var(--tf-muted)]"
            style={{ color: "var(--tf-text)" }}
          />
          <span className="text-xs px-1.5 py-0.5 rounded shrink-0" style={{ color: "var(--tf-muted)", border: "1px solid var(--tf-border)" }}>
            Esc
          </span>
        </div>
        {everythingActive && (
          <div
            className="px-3.5 py-1.5 text-xs flex items-center gap-1.5"
            style={{
              background: "var(--tf-chrome)",
              borderBottom: "1px solid var(--tf-border)",
              color: "var(--tf-accent)",
            }}
          >
            <span style={{ color: "var(--tf-muted)" }}>搜索范围</span>
            {["当前目录及子目录", "全盘 · Everything"].map((label, index) => (
              <button
                key={label}
                type="button"
                aria-pressed={globalSearch === Boolean(index)}
                className="rounded px-2 py-1 cursor-pointer"
                style={globalSearch === Boolean(index)
                  ? { background: "var(--tf-elevated)", color: "var(--tf-accent)" }
                  : { color: "var(--tf-muted)" }}
                onClick={() => {
                  setGlobalSearch(Boolean(index));
                  inputRef.current?.focus();
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        <div className="overflow-y-auto p-1.5 text-[13.5px] space-y-0.5">
          {filtered.map((item) => (
            <button
              key={item.id}
              onClick={() => {
                item.run();
                onClose();
              }}
              className="tf-ctx-item w-full flex items-center justify-between gap-2 px-3 py-2 rounded-md cursor-pointer text-left"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {item.icon}
                <span className="truncate font-normal">{item.label}</span>
              </div>
              <span
                className="text-xs truncate max-w-[220px] shrink-0"
                style={{ color: "var(--tf-muted)" }}
              >
                {item.hint}
              </span>
            </button>
          ))}

          {query.trim().length >= 2 && (
            <>
              <div
                className="px-3 pt-2 pb-1 text-xs font-semibold"
                style={{ color: "var(--tf-muted)" }}
              >
                {searchError || (searching
                  ? (globalSearch ? "正在搜索全盘…" : "正在搜索当前目录…")
                  : `文件搜索结果（${searchResults.length}，最多显示 25 项）`)}
              </div>
              {searchResults.map((res) => (
                <button
                  key={res.path}
                  onClick={() => {
                    if (res.isDir) navigate(res.path, activePane);
                    else {
                      const parent = getParentPath(res.path);
                      if (parent) navigate(parent, activePane);
                    }
                    onClose();
                  }}
                  className="tf-ctx-item w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-md cursor-pointer text-left"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Folder
                      size={13}
                      fill={res.isDir ? "var(--tf-folder)" : "none"}
                      color={res.isDir ? "var(--tf-folder)" : "var(--tf-muted)"}
                    />
                    <span className="truncate">{res.name}</span>
                  </div>
                  <span
                    className="truncate max-w-[240px]"
                    style={{ color: "var(--tf-muted)" }}
                  >
                    {res.path}
                  </span>
                </button>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
