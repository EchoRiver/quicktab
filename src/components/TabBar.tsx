import { THIS_PC } from "../utils";
import React, { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Columns2,
  ListChecks,
  Pin,
  Folder,
  FolderKanban,
  Link2,
  Monitor,
  Moon,
  Plus,
  Settings,
  Sun,
  X,
} from "lucide-react";
import { api } from "../api";
import { useStore } from "../store";
import { FolderIcon } from "./FolderIcon";
import { PIN_COLORS, type PaneId, type PinnedFolder } from "../types";
import { isSamePath } from "../utils";

interface TabBarProps {
  onOpenTasks: () => void;
  onOpenWorkspaces: () => void;
  onOpenSettings: () => void;
  onDropFilesToDir: (destDir: string, isCopy: boolean) => void;
}

export const TabBar: React.FC<TabBarProps> = ({
  onOpenTasks,
  onOpenWorkspaces,
  onOpenSettings,
  onDropFilesToDir,
}) => {
  const {
    leftTabs,
    rightTabs,
    leftActiveTabId,
    activePane,
    pinnedFolders,
    settings,
    draggingPaths,
    dragHoverTarget,
    selectTab,
    addTab,
    closeTab,
    toggleTabPin,
    closeLeftTabs,
    closeRightTabs,
    closeOtherTabs,
    toggleSplit,
    splitEnabled,
    updateSettings,
    pinFolder,
    unpinFolder,
    navigate,
    reorderTabs,
    setDraggingPaths,
    showToast,
  } = useStore();

  const hoverTimer = useRef<number | null>(null);
  const [hoverTabId, setHoverTabId] = useState<string | null>(null);
  const [dragTabIndex, setDragTabIndex] = useState<number | null>(null);
  const [dropTabIndex, setDropTabIndex] = useState<number | null>(null);
  const [dropNewTab, setDropNewTab] = useState(false);
  const suppressTabClickRef = useRef(false);
  const tabDragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      tabDragCleanupRef.current?.();
    };
  }, []);

  const beginTabPointerDrag = (e: React.MouseEvent, startIdx: number) => {
    if (e.button !== 0 || leftTabs.length <= 1) return;
    if ((e.target as HTMLElement).closest("button")) return;
    e.stopPropagation();
    tabDragCleanupRef.current?.();

    const startX = e.clientX;
    let currentIdx = startIdx;
    let started = false;

    const cleanup = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onUp);
      tabDragCleanupRef.current = null;
    };

    const onMove = (me: MouseEvent) => {
      if (!started) {
        if (Math.abs(me.clientX - startX) < 6) return;
        started = true;
        setDragTabIndex(currentIdx);
      }
      const el = document.elementFromPoint(me.clientX, me.clientY) as HTMLElement | null;
      const tabEl = el?.closest("[data-tab-index]") as HTMLElement | null;
      if (tabEl) {
        const targetIdx = Number(tabEl.dataset.tabIndex);
        if (!Number.isNaN(targetIdx) && targetIdx !== currentIdx) {
          reorderTabs("left", currentIdx, targetIdx);
          currentIdx = targetIdx;
          setDragTabIndex(targetIdx);
          setDropTabIndex(targetIdx);
        }
      }
    };

    const onUp = () => {
      cleanup();
      if (started) {
        suppressTabClickRef.current = true;
        window.setTimeout(() => {
          suppressTabClickRef.current = false;
        }, 80);
      }
      setDragTabIndex(null);
      setDropTabIndex(null);
    };

    tabDragCleanupRef.current = cleanup;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onUp);
  };
  const [pinMenu, setPinMenu] = useState<{
    x: number;
    y: number;
    pin: PinnedFolder;
  } | null>(null);
  const [tabMenu, setTabMenu] = useState<{
    x: number;
    y: number;
    tabId: string;
    idx: number;
  } | null>(null);

  useEffect(() => {
    if (!tabMenu && !pinMenu) return;
    const closeAll = () => {
      setTabMenu(null);
      setPinMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAll();
    };
    window.addEventListener("click", closeAll);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", closeAll);
      window.removeEventListener("keydown", onKey);
    };
  }, [tabMenu, pinMenu]);

  const appWin = getCurrentWindow();

  const topPins = Object.values(pinnedFolders)
    .filter((p) => p.pinTopBar)
    .sort((a, b) => a.order - b.order);

  const currentTab =
    leftTabs.find((t) => t.id === leftActiveTabId) || leftTabs[0];

  const clearHoverTimer = () => {
    if (hoverTimer.current) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
    setHoverTabId(null);
  };

  const handleTabDragOver = (
    e: React.DragEvent,
    tabId: string,
    pane: PaneId
  ) => {
    if (draggingPaths.length === 0) return;
    e.preventDefault();
    if (hoverTabId !== tabId) {
      clearHoverTimer();
      setHoverTabId(tabId);
      hoverTimer.current = window.setTimeout(() => {
        selectTab(tabId, pane);
        hoverTimer.current = null;
      }, 400);
    }
  };

  const handleTabDrop = (e: React.DragEvent, destPath: string) => {
    e.preventDefault();
    e.stopPropagation();
    clearHoverTimer();
    setDropNewTab(false);
    if (draggingPaths.length > 0) {
      onDropFilesToDir(destPath, e.ctrlKey);
    }
  };

  const getDraggedPaths = (e: React.DragEvent): string[] => {
    if (draggingPaths.length > 0) return draggingPaths;
    try {
      const raw = e.dataTransfer.getData("application/x-tabfiler-paths");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore malformed payload
    }
    return [];
  };

  const hasDraggedFiles = (e: React.DragEvent): boolean =>
    draggingPaths.length > 0 ||
    Array.from(e.dataTransfer.types || []).includes("application/x-tabfiler-paths");

  const handleDropNewTabs = async (e: React.DragEvent, pane: PaneId) => {
    e.preventDefault();
    e.stopPropagation();
    setDropNewTab(false);
    if (dragTabIndex !== null) return;

    const paths = getDraggedPaths(e);
    if (paths.length === 0) return;
    setDraggingPaths([]);

    const dirs: string[] = [];
    for (const p of paths) {
      try {
        if (await api.pathExists(p)) dirs.push(p);
      } catch {
        // ignore invalid path
      }
    }

    if (dirs.length === 0) {
      showToast("请拖入文件夹以新建标签页", "info");
      return;
    }

    for (const dir of dirs) {
      addTab(dir, pane);
    }
    showToast(
      dirs.length === 1 ? "已在新标签页打开" : `已打开 ${dirs.length} 个新标签页`,
      "success"
    );
  };

  const isNewTabHovered =
    dropNewTab ||
    (dragHoverTarget?.kind === "new-tab" && dragHoverTarget.pane === "left");

  return (
    <div
      className="classic-title flex items-center justify-between pl-2 h-10 gap-1 shrink-0 select-none relative"
      style={{
        background: "var(--tf-chrome)",
        borderBottom: "1px solid var(--tf-border)",
      }}
      onClick={() => setPinMenu(null)}
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget) {
          void api.toggleMaximizeWindow();
        }
      }}
    >
      <button className="pc-shortcut" title="此电脑" onClick={()=>navigate(THIS_PC, activePane)}><Monitor size={16} fill="#59b5ff" color="#376e98"/></button>
      {/* Left: Pinned folders + Explorer-style Tabs */}
      <div className="flex items-end gap-1 min-w-0 overflow-x-auto flex-1 h-full pt-1">

        {/* Pinned colored folders */}
        {topPins.length > 0 && (
          <div
            className="flex items-center gap-1.5 pr-2.5 mr-1 shrink-0"
            style={{ borderRight: "1px solid var(--tf-border)" }}
          >
            {topPins.map((pin) => {
              const isActive = isSamePath(currentTab?.path || "", pin.path);
              return (
                <button
                  key={pin.path}
                  data-drop-dir={pin.path}
                  title={`${pin.label} (${pin.path})\n左键切换，右键改色/取消固定`}
                  onClick={(e) => {
                    if (e.ctrlKey || e.metaKey) {
                      addTab(pin.path, activePane, false);
                      return;
                    }
                    // Only reuse a tab in the pane the user is actually working in.
                    const paneTabs = activePane === "left" ? leftTabs : rightTabs;
                    const existing = paneTabs.find((t) => isSamePath(t.path, pin.path));
                    if (existing) selectTab(existing.id, activePane);
                    else navigate(pin.path, activePane);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setPinMenu({ x: e.clientX, y: e.clientY, pin });
                  }}
                  onDragOver={(e) => {
                    if (draggingPaths.length > 0) e.preventDefault();
                  }}
                  onDrop={(e) => handleTabDrop(e, pin.path)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[14px] font-normal transition cursor-pointer"
                  style={{
                    background: isActive ? "var(--tf-elevated)" : "transparent",
                    color: "var(--tf-text)",
                    border: `1px solid ${isActive ? pin.color || "var(--tf-folder)" : "transparent"}`,
                  }}
                >
                  <FolderIcon size={15} color={pin.color} />
                  <span className="max-w-[96px] truncate">{pin.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Pill Tabs */}
        <div
          data-tauri-drag-region={draggingPaths.length === 0 ? true : undefined}
          className="flex items-center gap-2 min-w-0 flex-1 h-full"
          onDragOver={(e) => {
            if (dragTabIndex === null && hasDraggedFiles(e)) {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
              if (!dropNewTab) setDropNewTab(true);
            }
          }}
          onDragLeave={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node)) return;
            setDropNewTab(false);
          }}
          onDrop={(e) => void handleDropNewTabs(e, "left")}
        >
          {leftTabs.map((tab, idx) => {
            const isActive = tab.id === leftActiveTabId;
            const isDropHover =
              hoverTabId === tab.id ||
              (dragHoverTarget?.kind === "tab" && dragHoverTarget.tabId === tab.id) ||
              (dragHoverTarget?.kind === "dir" &&
                isSamePath(dragHoverTarget.path, tab.path));
            const isTabReorderTarget =
              dragTabIndex !== null && dropTabIndex === idx && dragTabIndex !== idx;
            const pin = pinnedFolders[tab.path.toLowerCase()];
            return (
              <div
                key={tab.id}
                data-tab-index={idx}
                data-tab-switch={tab.id}
                data-tab-pane="left"
                data-tab-path={tab.path}
                onDoubleClick={e => {
                  e.stopPropagation();
                  if (settings.doubleClickCloseTab && !suppressTabClickRef.current && !(e.target as HTMLElement).closest("button")) closeTab(tab.id, "left");
                }}
                data-drop-dir={tab.path}
                onMouseDown={(e) => beginTabPointerDrag(e, idx)}
                onClick={() => {
                  if (suppressTabClickRef.current) return;
                  selectTab(tab.id, "left");
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setPinMenu(null);
                  setTabMenu({ x: e.clientX, y: e.clientY, tabId: tab.id, idx });
                }}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    closeTab(tab.id, "left");
                  }
                }}
                title={tab.path}
                className="group flex items-center gap-2 px-2.5 h-[32px] rounded-t-[3px] text-[13.5px] font-normal cursor-pointer transition min-w-[110px] max-w-[230px] shrink-0 hover:bg-[var(--tf-hover)]"
                style={{
                  background: isActive
                    ? "var(--tf-surface)"
                    : "transparent",
                  color: isActive ? "var(--tf-text)" : "var(--tf-muted)",
                  opacity: dragTabIndex === idx ? 0.5 : 1,
                  borderTop: `1px solid ${
                    isDropHover || isTabReorderTarget
                      ? "var(--tf-accent)"
                      : isActive
                        ? "var(--tf-border)"
                        : "transparent"
                  }`,
                  borderLeft: `1px solid ${
                    isDropHover || isTabReorderTarget
                      ? "var(--tf-accent)"
                      : isActive
                        ? "var(--tf-border)"
                        : "transparent"
                  }`,
                  borderRight: `1px solid ${
                    isDropHover || isTabReorderTarget
                      ? "var(--tf-accent)"
                      : isActive
                        ? "var(--tf-border)"
                        : "transparent"
                  }`,
                  borderBottom: isActive ? "1px solid var(--tf-surface)" : "1px solid transparent",
                  marginBottom: isActive ? "-1px" : "0",
                }}
              >
                {tab.path !== THIS_PC && <FolderIcon
                  size={15}
                  color={pin?.color}
                  muted={!isActive && !pin}
                />}
                <span className="truncate flex-1">{tab.title}</span>
                {tab.pinned && <Pin size={13} className="shrink-0" color="var(--tf-accent)" />}
                {!tab.pinned && leftTabs.length > 1 && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(tab.id, "left");
                    }}
                    className={`p-1 -mr-0.5 ml-1 rounded-md transition hover:bg-[var(--tf-hover)] shrink-0 ${
                      isActive ? "opacity-55 hover:opacity-100" : "opacity-0 group-hover:opacity-65 hover:!opacity-100"
                    }`}
                    title="关闭 (Ctrl+W)"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            );
          })}

          <button
            data-drop-new-tab="left"
            onClick={() => addTab(currentTab?.path || "C:\\", "left", true)}
            onDragOver={(e) => {
              if (dragTabIndex === null && hasDraggedFiles(e)) {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = "copy";
                if (!dropNewTab) setDropNewTab(true);
              }
            }}
            onDrop={(e) => void handleDropNewTabs(e, "left")}
            title="新建标签页 (Ctrl+T) / 拖入文件夹新建"
            className="flex items-center gap-1 p-1.5 ml-0.5 rounded-lg transition cursor-pointer shrink-0"
            style={{
              color: isNewTabHovered ? "var(--tf-accent)" : "var(--tf-muted)",
              background: isNewTabHovered ? "var(--tf-accent-soft)" : "transparent",
              border: isNewTabHovered
                ? "1px dashed var(--tf-accent)"
                : "1px solid transparent",
              opacity: isNewTabHovered ? 1 : 0.75,
            }}
          >
            <Plus size={16} />
            {isNewTabHovered && (
              <span className="text-xs pr-1 whitespace-nowrap">松开新建</span>
            )}
          </button>
          {/* Blank strip area: drag window or drop folders/files here to open new tabs */}
          <div
            data-drop-new-tab="left"
            data-tauri-drag-region={draggingPaths.length === 0 ? true : undefined}
            className="flex-1 h-full min-w-4"
            onDragOver={(e) => {
              if (dragTabIndex === null && hasDraggedFiles(e)) {
                e.preventDefault();
                e.dataTransfer.dropEffect = "copy";
                if (!dropNewTab) setDropNewTab(true);
              }
            }}
            onDragLeave={(e) => {
              if (e.currentTarget.contains(e.relatedTarget as Node)) return;
              setDropNewTab(false);
            }}
            onDrop={(e) => void handleDropNewTabs(e, "left")}
          />
        </div>
      </div>

      {/* Right actions + native Windows-style window controls */}
      <div className="flex items-center shrink-0 h-full">
        <div className="title-actions flex items-center gap-0.5 pr-1.5">
          <button
            onClick={toggleSplit}
            title="切换左右分屏 (Ctrl+E)"
            className="flex items-center gap-1 px-2 py-1 rounded-[2px] text-[13.5px] transition cursor-pointer hover:bg-[var(--tf-hover)]"
            style={{
              color: splitEnabled ? "var(--tf-accent)" : "var(--tf-muted)",
              background: splitEnabled ? "var(--tf-accent-soft)" : "transparent",
            }}
          >
            <Columns2 size={14} />
            <span className="hidden sm:inline">分屏</span>
          </button>

          {splitEnabled && (
            <button
              onClick={() => updateSettings({ syncBrowse: !settings.syncBrowse })}
              title={settings.syncBrowse ? "同步浏览已开启：两栏跟随同一目录（点击关闭）" : "同步浏览：两栏跟随同一目录"}
              aria-pressed={!!settings.syncBrowse}
              className="flex items-center gap-1 px-2 py-1 rounded-[4px] text-[13.5px] transition cursor-pointer hover:bg-[var(--tf-hover)]"
              style={{
                color: settings.syncBrowse ? "var(--tf-accent)" : "var(--tf-muted)",
                background: settings.syncBrowse ? "var(--tf-accent-soft)" : "transparent",
              }}
            >
              <Link2 size={14} />
              <span className="hidden sm:inline">同步</span>
            </button>
          )}
          <button title="任务中心 · 文件操作历史" aria-label="任务中心" onClick={onOpenTasks}
            style={{color:"var(--tf-muted)"}} className="p-1.5 rounded-[2px] cursor-pointer hover:bg-[var(--tf-hover)]">
            <ListChecks size={15} />
          </button>
          <button
            onClick={onOpenWorkspaces}
            title="工作区"
            className="flex items-center gap-1 px-2 py-1 rounded-[2px] text-[13.5px] transition cursor-pointer hover:bg-[var(--tf-hover)]"
            style={{ color: "var(--tf-muted)" }}
          >
            <FolderKanban size={14} />
            <span className="hidden sm:inline">工作区</span>
          </button>

          <button
            onClick={() => {
              const next =
                settings.theme === "system"
                  ? "light"
                  : settings.theme === "light"
                    ? "dark"
                    : "system";
              updateSettings({ theme: next });
            }}
            title={`外观主题：${
              settings.theme === "system" ? "跟随系统" : settings.theme === "light" ? "浅色" : "深色"
            }（点击切换为${
              settings.theme === "system" ? "浅色" : settings.theme === "light" ? "深色" : "跟随系统"
            }）`}
            aria-label="切换外观主题"
            className="p-1.5 rounded-md transition cursor-pointer hover:bg-[var(--tf-hover)]"
            style={{ color: "var(--tf-muted)" }}
          >
            {settings.theme === "system" ? (
              <Monitor size={15} />
            ) : settings.theme === "light" ? (
              <Sun size={15} />
            ) : (
              <Moon size={15} />
            )}
          </button>

          <button
            onClick={onOpenSettings}
            title="设置"
            className="p-1.5 rounded-[2px] transition cursor-pointer hover:bg-[var(--tf-hover)]"
            style={{ color: "var(--tf-muted)" }}
          >
            <Settings size={14} />
          </button>
        </div>

        {/* Classic Windows 10 right-side window control buttons */}
        <div
          className="flex items-center h-full relative z-30"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              void api.minimizeWindow();
            }}
            title="最小化 (Ctrl+M)"
            className="w-11 h-full flex items-center justify-center cursor-pointer hover:bg-[var(--tf-hover)] transition"
            style={{ color: "var(--tf-text)" }}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" className="pointer-events-none" stroke="currentColor" strokeWidth="1">
              <line x1="0" y1="5" x2="10" y2="5" />
            </svg>
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              void api.toggleMaximizeWindow();
            }}
            title="最大化 / 还原"
            className="w-11 h-full flex items-center justify-center cursor-pointer hover:bg-[var(--tf-hover)] transition"
            style={{ color: "var(--tf-text)" }}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" className="pointer-events-none" fill="none" stroke="currentColor" strokeWidth="1">
              <rect x="0.5" y="0.5" width="9" height="9" />
            </svg>
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              void api.hideWindow();
            }}
            title="隐藏到托盘 (Alt+E 唤出)"
            className="w-11 h-full flex items-center justify-center cursor-pointer transition hover:bg-[#e81123] hover:text-white"
            style={{ color: "var(--tf-text)" }}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" className="pointer-events-none" stroke="currentColor" strokeWidth="1">
              <line x1="0" y1="0" x2="10" y2="10" />
              <line x1="10" y1="0" x2="0" y2="10" />
            </svg>
          </button>
        </div>
      </div>

      {/* Tab right-click context menu */}
      {tabMenu && (
        <div
          className="fixed z-50 rounded-xl py-1.5 text-[14px] w-[172px] select-none"
          style={{
            left: Math.min(tabMenu.x, window.innerWidth - 168),
            top: Math.min(tabMenu.y, window.innerHeight - 214),
            background: "var(--tf-elevated)",
            border: "1px solid var(--tf-border)",
            boxShadow: "var(--tf-shadow)",
          }}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          <button className="tf-ctx-item w-full text-left px-3 py-1.5 cursor-pointer"
            onClick={() => { toggleTabPin(tabMenu.tabId, "left"); setTabMenu(null); }}>
            {leftTabs.find(t => t.id === tabMenu.tabId)?.pinned ? "取消固定" : "固定标签"}
          </button>
          <button
            disabled={leftTabs.length <= 1 || leftTabs.find(t => t.id === tabMenu.tabId)?.pinned}
            className="tf-ctx-item w-full text-left px-3 py-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-between gap-2 whitespace-nowrap"
            onClick={() => {
              closeTab(tabMenu.tabId, "left");
              setTabMenu(null);
            }}
          >
            <span>关闭</span>
            <span className="text-xs shrink-0" style={{ color: "var(--tf-muted)" }}>
              Ctrl+W
            </span>
          </button>
          <div
            className="my-1"
            style={{ borderTop: "1px solid var(--tf-border)" }}
          />
          <button
            disabled={tabMenu.idx <= 0}
            className="tf-ctx-item w-full text-left px-3 py-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
            onClick={() => {
              closeLeftTabs(tabMenu.tabId, "left");
              setTabMenu(null);
            }}
          >
            关闭左侧
          </button>
          <button
            disabled={tabMenu.idx >= leftTabs.length - 1}
            className="tf-ctx-item w-full text-left px-3 py-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
            onClick={() => {
              closeRightTabs(tabMenu.tabId, "left");
              setTabMenu(null);
            }}
          >
            关闭右侧
          </button>
          <button
            disabled={leftTabs.length <= 1}
            className="tf-ctx-item w-full text-left px-3 py-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
            onClick={() => {
              closeOtherTabs(tabMenu.tabId, "left");
              setTabMenu(null);
            }}
          >
            关闭其他
          </button>
        </div>
      )}

      {/* Pinned folder quick color menu */}
      {pinMenu && (
        <div
          className="fixed z-50 rounded-xl py-2 text-[14px] min-w-[204px]"
          style={{
            left: Math.min(pinMenu.x, window.innerWidth - 210),
            top: Math.min(pinMenu.y, window.innerHeight - 214),
            background: "var(--tf-elevated)",
            border: "1px solid var(--tf-border)",
            boxShadow: "var(--tf-shadow)",
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div
            className="px-3.5 py-1 font-semibold"
            style={{ color: "var(--tf-muted)" }}
          >
            选择颜色标记
          </div>
          <div className="flex flex-wrap gap-2 px-3.5 py-2">
            {PIN_COLORS.map((c) => (
              <button
                key={c.value}
                title={c.name}
                onClick={() => {
                  pinFolder(
                    pinMenu.pin.path,
                    c.value,
                    true,
                    pinMenu.pin.pinInDir
                  );
                  setPinMenu(null);
                }}
                className="w-5 h-5 rounded-full cursor-pointer transition hover:scale-110"
                style={{
                  background: c.value,
                  outline:
                    pinMenu.pin.color === c.value
                      ? "2px solid var(--tf-text)"
                      : "none",
                  outlineOffset: "2px",
                }}
              />
            ))}
          </div>
          <div
            className="my-1"
            style={{ borderTop: "1px solid var(--tf-border)" }}
          />
          <button
            className="tf-ctx-item w-full text-left px-3.5 py-1.5 cursor-pointer"
            style={{ color: "var(--tf-danger)" }}
            onClick={() => {
              unpinFolder(pinMenu.pin.path, "top");
              setPinMenu(null);
            }}
          >
            取消顶栏固定
          </button>
        </div>
      )}
    </div>
  );
};
