import { ComputerContext } from "./components/Computer";
import { ExplorerMenu } from "./components/ExplorerMenu";
import { THIS_PC } from "./utils";
import { Tasks } from "./components/Tasks";
import { DialogHost } from "./components/DialogHost";
import { DuplicateFinder } from "./components/DuplicateFinder";
import React, { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Pause, Play, X } from "lucide-react";
import { api } from "./api";
import { loadTaskHistory } from "./activity";
import { askConflict } from "./dialogs";
import { transferWithConflict } from "./transferFlow";
import { CommandPalette } from "./components/CommandPalette";
import { FilePane } from "./components/FilePane";
import {
  InputPromptModal,
  SettingsModal,
  WorkspacesModal,
} from "./components/Modals";
import { PreviewModal } from "./components/PreviewModal";
import { RecycleBinModal } from "./components/RecycleBinModal";
import { Sidebar } from "./components/Sidebar";
import { TabBar } from "./components/TabBar";
import { useStore } from "./store";
import type {
  ConflictPolicy,
  DriveInfo,
  FileEntry,
  KnownFolders,
  TransferProgress,
} from "./types";
import { favoriteTarget, formatBytes, generateId } from "./utils";
import { finishTransfer } from "./transfers";

function useSystemDark() {
  const [dark, setDark] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches
  );
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setDark(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return dark;
}

export function App() {
  const undoing = useRef(false);
  const {
    hydrated,
    activePane,
    splitEnabled,
    splitRatio,
    settings,
    draggingPaths,
    dragCursor,
    dragHoverTarget,
    toast,
    hydrate,
    getActiveTab,
    addTab,
    closeTab,
    reopenClosedTab,
    toggleSplit,
    setSplitRatio,
    setDraggingPaths,
    showToast,
    popUndo,
    pushUndo,
    leftTabs,
    rightTabs,
    selectTab,
    bumpRefresh,
    updateSettings,
  } = useStore();

  const [knownFolders, setKnownFolders] = useState<KnownFolders | null>(null);
  const [addressHost,setAddressHost] = useState<HTMLDivElement | null>(null);
  const [statusHost,setStatusHost] = useState<HTMLDivElement | null>(null);
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [previewState, setPreviewState] = useState<{
    entry: FileEntry;
    list: FileEntry[];
  } | null>(null);
  const [showPalette, setShowPalette] = useState(false);
  const [showWorkspaces, setShowWorkspaces] = useState(false);
  const [showTasks, setShowTasks] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showRecycleBin, setShowRecycleBin] = useState(false);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [promptModal, setPromptModal] = useState<{
    title: string;
    placeholder?: string;
    defaultValue?: string;
    onConfirm: (val: string) => void;
  } | null>(null);

  const filterRef = useRef<HTMLInputElement>(null);
  const pathRef = useRef<HTMLInputElement>(null);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const [isMaximized, setIsMaximized] = useState(false);
  const [externalDragging, setExternalDragging] = useState(false);
  const [transfers, setTransfers] = useState<Record<string, TransferProgress>>({});
  const [speeds, setSpeeds] = useState<Record<string, number>>({});
  const speedSamples = useRef<Record<string, { bytes: number; at: number }>>({});
  const systemDark = useSystemDark();

  // Hide the outer frame and resize handles when maximized.
  useEffect(() => {
    const win = getCurrentWindow();
    const syncMax = () => {
      win.isMaximized().then(setIsMaximized).catch(() => {});
    };
    syncMax();
    let cancelled = { value: false };
    let unlistenResize: { fn?: () => void } = {};
    win.onResized(syncMax).then((fn) => {
      if (cancelled.value) fn();
      else unlistenResize.fn = fn;
    });
    return () => {
      cancelled.value = true;
      unlistenResize.fn?.();
    };
  }, []);

  // Listen to transfer progress events from Rust streaming copy/move
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    listen<TransferProgress>("transfer-progress", (ev) => {
      const p = ev.payload;
      if (p.finished) {
        delete speedSamples.current[p.jobId];
        setSpeeds((cur) => {
          if (!(p.jobId in cur)) return cur;
          const next = { ...cur };
          delete next[p.jobId];
          return next;
        });
      } else {
        const now = performance.now();
        const prev = speedSamples.current[p.jobId];
        const bytes = p.overallBytes ?? p.transferredBytes;
        if (!prev) {
          speedSamples.current[p.jobId] = { bytes, at: now };
        } else if (now - prev.at >= 350) {
          const bps =
            (((bytes - prev.bytes) * 1000) / (now - prev.at));
          speedSamples.current[p.jobId] = { bytes, at: now };
          if (bps >= 0) {
            setSpeeds((cur) => ({ ...cur, [p.jobId]: bps }));
          }
        }
      }
      setTransfers((current) => {
        const next = { ...current };
        if (p.finished) delete next[p.jobId];
        else next[p.jobId] = p;
        return next;
      });
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // External OS drag & drop (Explorer / Desktop / WeChat / Browser -> QuickTab)
  useEffect(() => {
    const win = getCurrentWindow();
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    win
      .onDragDropEvent(async (event) => {
        // Ignore internal HTML5 drags inside QuickTab
        if (useStore.getState().draggingPaths.length > 0) return;

        const { payload } = event;
        const group =
          payload.type === "leave"
            ? undefined
            : favoriteTarget(
                payload.position.x / window.devicePixelRatio,
                payload.position.y / window.devicePixelRatio
              );
        if (event.payload.type === "enter" || event.payload.type === "over") {
          setExternalDragging(group === undefined);
          useStore
            .getState()
            .setDragHoverTarget(group === undefined ? null : { kind: "favorite", group });
        } else if (event.payload.type === "leave") {
          setExternalDragging(false);
          useStore.getState().setDragHoverTarget(null);
        } else if (event.payload.type === "drop") {
          setExternalDragging(false);
          useStore.getState().setDragHoverTarget(null);
          const paths = event.payload.paths;
          if (paths && paths.length > 0) {
            if (group !== undefined) {
              const filePaths = new Set<string>();
              for (const path of paths) {
                const isDir = await api.pathExists(path).catch(() => false);
                if (!isDir) filePaths.add(path);
              }
              useStore.getState().addFavorites(paths, group, filePaths);
              return;
            }
            const cur = useStore.getState().getActiveTab();
            if (!cur || cur.path === THIS_PC) return showToast("请先打开目标文件夹");
            const conflicts = await api.checkConflicts(paths, cur.path);
            let policy: ConflictPolicy = "rename";
            if (conflicts.length > 0) {
              const chosen = await askConflict(conflicts, cur.path, false);
              if (!chosen) return;
              policy = chosen;
            }
            const jobId = generateId();
            try {
              const res = await api.copyOrMoveWithProgress(
                jobId,
                paths,
                cur.path,
                false,
                policy
              );
              finishTransfer(res, "导入", {
                destDir: cur.path,
                isMove: false,
                conflict: policy,
              });
            } catch (e) {
              showToast(String(e), "error");
            }
          }
        }
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [showToast]);

  // Slow network drives should not delay restoring the user's tabs.
  const refreshComputer = React.useCallback(() => {
    const report = (error: unknown) => showToast(String(error), "error");
    void api.getKnownFolders().then(setKnownFolders).catch(report);
    void api.listDrives().then(setDrives).catch(report);
  }, [showToast]);

  useEffect(() => {
    void loadTaskHistory();
    void hydrate(THIS_PC);
    refreshComputer();
  }, [hydrate, refreshComputer]);

  // Apply / release the global summon hotkey according to settings
  useEffect(() => {
    if (!hydrated) return;
    void api.setGlobalHotkey(settings.globalHotkey !== false).catch(() => {});
  }, [hydrated, settings.globalHotkey]);

  // Open duplicate finder from palette / toolbar events
  useEffect(() => {
    const open = () => setShowDuplicates(true);
    window.addEventListener("qt-open-duplicates", open);
    return () => window.removeEventListener("qt-open-duplicates", open);
  }, []);

  // Run the user-configured power action once the last transfer finishes.
  const prevTransferCount = useRef(0);
  useEffect(() => {
    const count = Object.keys(transfers).length;
    const had = prevTransferCount.current;
    prevTransferCount.current = count;
    if (had > 0 && count === 0 && settings.powerAction && settings.powerAction !== "none") {
      const action = settings.powerAction;
      updateSettings({ powerAction: "none" });
      const label = action === "shutdown" ? "关机" : "睡眠";
      showToast(`所有传输任务已完成，即将${label}…`, "info");
      window.setTimeout(() => {
        void api.powerAction(action).catch((e) => showToast(String(e), "error"));
      }, 1500);
    }
  }, [transfers, settings.powerAction, updateSettings, showToast]);

  // Apply theme class (follows system changes live and avoids a dark flash for light users)
  const resolvedTheme =
    settings.theme === "system" ? (systemDark ? "dark" : "light") : settings.theme;

  useEffect(() => {
    document.documentElement.classList.remove("theme-dark", "theme-light");
    document.documentElement.classList.add(`theme-${resolvedTheme}`);
    try {
      window.localStorage.setItem("qt-theme", resolvedTheme);
    } catch {
      // ignore storage failures
    }
  }, [resolvedTheme]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKey = async (e: KeyboardEvent) => {
      // Preview handles its own keys before the generic modal guard: it IS a dialog.
      if (previewState) {
        if (e.key === " " || e.code === "Space") {
          e.preventDefault();
          e.stopPropagation();
          setPreviewState(null);
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          e.stopPropagation();
          const idx = previewState.list.findIndex(
            (x) => x.path === previewState.entry.path
          );
          if (idx >= 0) {
            const nextIdx =
              e.key === "ArrowDown"
                ? Math.min(previewState.list.length - 1, idx + 1)
                : Math.max(0, idx - 1);
            setPreviewState({
              entry: previewState.list[nextIdx],
              list: previewState.list,
            });
          }
        } else if (e.key === "Escape") {
          e.preventDefault();
          setPreviewState(null);
        } else {
          // Never let file-list shortcuts (Delete, F2, ...) leak through the preview.
          e.stopPropagation();
        }
        return;
      }

      // Every other modal (settings, workspaces, dialogs, menus, palette) owns the keyboard.
      if (document.querySelector('[aria-modal="true"],[role="menu"]')) return;
      const tag = (e.target as HTMLElement)?.tagName;
      const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if (e.ctrlKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        void getCurrentWindow().minimize();
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowPalette((v) => !v);
        return;
      }

      // Inside text fields, Ctrl+W/T/F/Z/L etc. belong to the editor.
      if (inInput) return;

      if (e.ctrlKey && e.key.toLowerCase() === "tab") {
        e.preventDefault();
        const tabsNow = activePane === "left" ? leftTabs : rightTabs;
        if (tabsNow.length > 1) {
          const cur = getActiveTab(activePane);
          const idx = tabsNow.findIndex((t) => t.id === cur.id);
          const next = (idx + (e.shiftKey ? -1 : 1) + tabsNow.length) % tabsNow.length;
          selectTab(tabsNow[next].id, activePane);
        }
        return;
      }

      if (e.altKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        const cur = getActiveTab(activePane);
        if (cur && cur.path !== THIS_PC) void api.openTerminal(cur.path, settings.defaultShell);
        else showToast("请先打开文件夹");
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        toggleSplit();
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === "t" && !e.shiftKey) {
        e.preventDefault();
        const cur = getActiveTab(activePane);
        addTab(cur?.path || "C:\\", activePane, true);
        return;
      }

      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        reopenClosedTab();
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === "w") {
        e.preventDefault();
        const cur = getActiveTab(activePane);
        if (cur) closeTab(cur.id, activePane);
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        filterRef.current?.focus();
        filterRef.current?.select();
        return;
      }

      if (
        (e.ctrlKey && e.key.toLowerCase() === "l") ||
        (e.altKey && e.key.toLowerCase() === "d")
      ) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("explorer-action",{detail:"address"}));
        pathRef.current?.focus();
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === "z") {
        if (undoing.current) return;
        const last = popUndo();
        if (!last) return;
        e.preventDefault();
        try {
          undoing.current = true;
          if (last.kind === "rename") {
            const name = last.from.split(/[\\/]/).pop() || "";
            await api.renameEntry(last.to, name);
            showToast("已撤销重命名", "success");
          } else if (last.kind === "delete") {
            const count = await api.restoreRecentTrash(last.paths);
            if (count > 0) showToast(`已从回收站还原 ${count} 项`, "success");
            else showToast("回收站中找不到可还原的记录", "info");
          } else {
            const failed: typeof last.entries = [];
            let firstError = "";
            for (const entry of last.entries) {
              try {
                if (last.kind === "batchRename") {
                  await api.renameEntry(entry.to, entry.from.split(/[\\/]/).pop()!);
                } else {
                  await api.restoreMove(entry.to, entry.from);
                }
              } catch (error) {
                failed.push(entry);
                firstError ||= String(error);
              }
            }
            const count = last.entries.length - failed.length;
            if (failed.length) {
              pushUndo({ kind: last.kind, entries: failed });
              showToast(
                `已还原 ${count} 项，失败 ${failed.length} 项，可重试（${firstError}）`,
                "error"
              );
            } else {
              showToast(
                `已撤销${last.kind === "move" ? "移动" : "重命名"} ${count} 项`,
                "success"
              );
            }
          }
          bumpRefresh();
        } catch (err) {
          pushUndo(last);
          showToast(`撤销失败: ${err}`, "error");
        } finally {
          undoing.current = false;
        }
        return;
      }

      if (e.ctrlKey && /^[1-9]$/.test(e.key)) {
        const idx = parseInt(e.key, 10) - 1;
        const tabsNow = activePane === "left" ? leftTabs : rightTabs;
        if (tabsNow[idx]) {
          e.preventDefault();
          selectTab(tabsNow[idx].id, activePane);
        }
      }
    };

    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [
    activePane,
    settings.defaultShell,
    previewState,
    showPalette,
    showWorkspaces,
    showSettings,
    showRecycleBin,
    leftTabs,
    rightTabs,
    getActiveTab,
    addTab,
    closeTab,
    reopenClosedTab,
    toggleSplit,
    popUndo,
    pushUndo,
    selectTab,
    showToast,
    bumpRefresh,
  ]);

  const handleDropFilesToDir = async (destDir: string, isCopy: boolean) => {
    if (destDir === THIS_PC) return showToast("请拖到具体的文件夹或驱动器");
    if (draggingPaths.length === 0) return;
    const sources = [...draggingPaths];
    setDraggingPaths([]);
    await transferWithConflict(sources, destDir, !isCopy);
  };

  const startSplitResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    const onMove = (ev: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      setSplitRatio((ev.clientX - rect.left) / rect.width);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  if (!hydrated) {
    return (
      <div
        className="w-full h-full flex items-center justify-center text-[14px]"
        style={{ background: "var(--tf-chrome)", color: "var(--tf-muted)" }}
      >
        正在加载 QuickTab...
      </div>
    );
  }

  const startResize = (
    dir:
      | "North"
      | "South"
      | "East"
      | "West"
      | "NorthEast"
      | "NorthWest"
      | "SouthEast"
      | "SouthWest"
  ) => (e: React.MouseEvent) => {
    e.preventDefault();
    void getCurrentWindow().startResizeDragging(dir);
  };

  const activeJobs = Object.values(transfers);

  return (
    <div
      className="w-full h-full flex flex-col overflow-hidden relative"
      style={{
        background: "var(--tf-chrome)",
        color: "var(--tf-text)",
        border: isMaximized ? "none" : "1px solid var(--window-edge, var(--tf-border))",
      }}
    >
      {/* Frameless window resize handles (hidden when maximized) */}
      {!isMaximized && (
        <>
          <div onMouseDown={startResize("North")} className="fixed top-0 left-2 right-2 h-1.5 z-50 cursor-n-resize" />
          <div onMouseDown={startResize("South")} className="fixed bottom-0 left-2 right-2 h-1.5 z-50 cursor-s-resize" />
          <div onMouseDown={startResize("West")} className="fixed left-0 top-2 bottom-2 w-1.5 z-50 cursor-w-resize" />
          <div onMouseDown={startResize("East")} className="fixed right-0 top-2 bottom-2 w-1.5 z-50 cursor-e-resize" />
          <div onMouseDown={startResize("NorthWest")} className="fixed top-0 left-0 w-3 h-3 z-50 cursor-nw-resize" />
          <div onMouseDown={startResize("NorthEast")} className="fixed top-0 right-0 w-3 h-3 z-50 cursor-ne-resize" />
          <div onMouseDown={startResize("SouthWest")} className="fixed bottom-0 left-0 w-3 h-3 z-50 cursor-sw-resize" />
          <div onMouseDown={startResize("SouthEast")} className="fixed bottom-0 right-0 w-3 h-3 z-50 cursor-se-resize" />
        </>
      )}
      {showTasks && (
        <Tasks
          jobs={activeJobs}
          speeds={speeds}
          close={() => setShowTasks(false)}
          onRetryDone={() => bumpRefresh()}
        />
      )}
      <ComputerContext.Provider value={{knownFolders,drives,refresh:refreshComputer}}>
      <TabBar
        onOpenTasks={() => setShowTasks(true)}
        onOpenWorkspaces={() => setShowWorkspaces(true)}
        onOpenSettings={() => setShowSettings(true)}
        onDropFilesToDir={(dest, isCopy) => void handleDropFilesToDir(dest, isCopy)}
      />

      <ExplorerMenu settingsPanel={()=>setShowSettings(true)} tasks={()=>setShowTasks(true)}
        workspaces={()=>setShowWorkspaces(true)} palette={()=>setShowPalette(true)} recycle={()=>setShowRecycleBin(true)} />
      <div ref={setAddressHost}/>
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <Sidebar
          knownFolders={knownFolders}
          drives={drives}
          onDropFilesToDir={(dest, isCopy) => void handleDropFilesToDir(dest, isCopy)}
          onOpenRecycleBin={() => setShowRecycleBin(true)}
        />

        <div ref={splitContainerRef} className="flex-1 min-w-0 flex overflow-hidden">
          <div
            className="flex min-w-0 h-full"
            style={{
              width: splitEnabled ? `${splitRatio * 100}%` : "100%",
            }}
          >
            <FilePane
              paneId="left"
              addressHost={splitEnabled ? null : addressHost}
              statusHost={splitEnabled ? null : statusHost}
              filterInputRef={activePane === "left" ? filterRef : undefined}
              pathInputRef={activePane === "left" ? pathRef : undefined}
              onPreview={(entry, list) => setPreviewState({ entry, list })}
              onPromptInput={setPromptModal}
              onDropFilesToDir={(dest, isCopy) => void handleDropFilesToDir(dest, isCopy)}
            />
          </div>

          {splitEnabled && (
            <>
              <div
                onMouseDown={startSplitResize}
                onDoubleClick={() => setSplitRatio(0.5)}
                className="w-1 shrink-0 cursor-col-resize hover:bg-[var(--tf-accent)] transition"
                style={{ background: "var(--tf-border)" }}
                title="拖动调整分屏比例（双击恢复 1:1）"
              />
              <div className="flex-1 flex min-w-0 h-full">
                <FilePane
                  paneId="right"
                  filterInputRef={activePane === "right" ? filterRef : undefined}
                  pathInputRef={activePane === "right" ? pathRef : undefined}
                  onPreview={(entry, list) => setPreviewState({ entry, list })}
                  onPromptInput={setPromptModal}
                  onDropFilesToDir={(dest, isCopy) => void handleDropFilesToDir(dest, isCopy)}
                />
              </div>
            </>
          )}
        </div>
      </div>

      <div ref={setStatusHost}/>
      </ComputerContext.Provider>

      {/* External OS file drop overlay */}
      {externalDragging && (
        <div
          className="fixed inset-3 z-50 rounded-2xl flex items-center justify-center pointer-events-none"
          style={{
            background: "var(--tf-accent-soft)",
            border: "2px dashed var(--tf-accent)",
          }}
        >
          <div
            className="px-5 py-2.5 rounded-xl text-sm font-semibold"
            style={{
              background: "var(--tf-elevated)",
              color: "var(--tf-accent)",
              boxShadow: "var(--tf-shadow)",
            }}
          >
            松开鼠标将文件复制到当前目录
          </div>
        </div>
      )}

      {activeJobs.length > 0 && (
        <aside
          aria-label="文件传输"
          className="fixed bottom-12 right-4 z-50 w-[340px] max-h-[60vh] overflow-y-auto space-y-2"
        >
          {activeJobs.map((transfer) => {
            const overallTotal = transfer.overallTotal ?? 0;
            const overallBytes = transfer.overallBytes ?? transfer.transferredBytes;
            const pct =
              overallTotal > 0
                ? Math.min(100, Math.round((overallBytes / overallTotal) * 100))
                : 0;
            const speed = speeds[transfer.jobId] ?? 0;
            const remaining = Math.max(0, overallTotal - overallBytes);
            const eta = speed > 1 && remaining > 0 ? Math.ceil(remaining / speed) : null;
            return (
              <div
                key={transfer.jobId}
                className="rounded-xl p-3.5 text-[14px] space-y-2"
                style={{
                  background: "var(--tf-elevated)",
                  border: "1px solid var(--tf-border)",
                  boxShadow: "var(--tf-shadow)",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold truncate">
                    {transfer.paused ? "已暂停" : transfer.isMove ? "正在移动" : "正在复制"}（
                    {transfer.doneCount}/{transfer.totalCount}）
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() =>
                        void api.pauseTransfer(transfer.jobId, !transfer.paused)
                      }
                      title={transfer.paused ? "继续" : "暂停"}
                      className="h-7 px-2 rounded-md cursor-pointer hover:bg-[var(--tf-hover)] flex items-center gap-1 text-xs"
                      style={{ color: "var(--tf-muted)" }}
                    >
                      {transfer.paused ? <Play size={12} /> : <Pause size={12} />}
                      {transfer.paused ? "继续" : "暂停"}
                    </button>
                    <button
                      onClick={() => void api.cancelTransfer(transfer.jobId)}
                      title="取消任务"
                      className="h-7 px-2 rounded-md cursor-pointer hover:bg-[var(--tf-hover)] flex items-center gap-1 text-xs"
                      style={{ color: "var(--tf-danger)" }}
                    >
                      <X size={12} /> 取消
                    </button>
                  </div>
                </div>
                <div className="truncate" style={{ color: "var(--tf-muted)" }}>
                  {transfer.currentFile || "正在准备…"}
                </div>
                <div
                  className="h-1.5 rounded-full overflow-hidden"
                  style={{ background: "var(--tf-border)" }}
                >
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${pct}%`,
                      background: transfer.paused ? "var(--tf-muted)" : "var(--tf-accent)",
                    }}
                  />
                </div>
                <div className="flex justify-between tabular text-xs" style={{ color: "var(--tf-muted)" }}>
                  <span>
                    {overallTotal > 0
                      ? `${formatBytes(overallBytes)} / ${formatBytes(overallTotal)}`
                      : "正在统计大小…"}
                    {speed > 0 ? ` · ${formatBytes(speed)}/s` : ""}
                  </span>
                  <span>
                    {pct}%{eta !== null ? ` · 剩余约 ${eta}s` : ""}
                  </span>
                </div>
              </div>
            );
          })}
        </aside>
      )}

      {/* Pointer-based internal drag floating badge */}
      {dragCursor && draggingPaths.length > 0 && (
        <div
          className="fixed z-[9999] pointer-events-none flex items-center gap-2 px-3 py-1.5 rounded-lg text-[14px] whitespace-nowrap"
          style={{
            left: dragCursor.x + 14,
            top: dragCursor.y + 14,
            background: "var(--tf-elevated)",
            color:
              dragHoverTarget?.kind === "trash"
                ? "var(--tf-danger)"
                : dragHoverTarget?.kind === "new-tab" || dragHoverTarget?.kind === "tab"
                  ? "var(--tf-accent)"
                  : "var(--tf-text)",
            border: `1px solid ${
              dragHoverTarget?.kind === "trash"
                ? "var(--tf-danger)"
                : dragHoverTarget?.kind === "new-tab" ||
                    dragHoverTarget?.kind === "tab" ||
                    dragHoverTarget?.kind === "dir"
                  ? "var(--tf-accent)"
                  : "var(--tf-border)"
            }`,
            boxShadow: "var(--tf-shadow)",
          }}
        >
          <span>
            {draggingPaths.length === 1
              ? draggingPaths[0].split(/[\\/]/).pop() || draggingPaths[0]
              : `${draggingPaths.length} 项`}
          </span>
          {dragHoverTarget?.kind === "tab" && (
            <span className="text-xs font-semibold">→ 移到该标签页目录</span>
          )}
          {dragHoverTarget?.kind === "new-tab" && (
            <span className="text-xs font-semibold">→ 新建标签页</span>
          )}
          {dragHoverTarget?.kind === "favorite" && (
            <span>→ 收藏到 {dragHoverTarget.group || "收藏夹"}</span>
          )}
          {dragHoverTarget?.kind === "trash" && (
            <span className="text-xs font-semibold">→ 移入回收站</span>
          )}
          {dragHoverTarget?.kind === "dir" && (
            <span className="text-xs" style={{ color: "var(--tf-muted)" }}>
              → 移入目录
            </span>
          )}
        </div>
      )}

      {toast && (
        <div
          role="status"
          className="fixed bottom-10 left-1/2 -translate-x-1/2 z-50 px-3.5 py-1.5 rounded-full text-[14px] font-semibold flex items-center gap-2 max-w-[70vw]"
          style={{
            background: "var(--tf-elevated)",
            border: `1px solid ${
              toast.kind === "error"
                ? "var(--tf-danger)"
                : toast.kind === "success"
                  ? "var(--tf-success)"
                  : "var(--tf-border)"
            }`,
            boxShadow: "var(--tf-shadow)",
            color:
              toast.kind === "error"
                ? "var(--tf-danger)"
                : toast.kind === "success"
                  ? "var(--tf-success)"
                  : "var(--tf-text)",
          }}
        >
          <span className="truncate">{toast.message}</span>
          {toast.action && (
            <button
              type="button"
              onClick={() => {
                const action = toast.action;
                useStore.setState({ toast: null });
                action?.run();
              }}
              className="shrink-0 px-2 py-0.5 rounded-full text-xs font-semibold cursor-pointer"
              style={{ background: "var(--tf-accent)", color: "#fff" }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}

      {previewState && (
        <PreviewModal
          entry={previewState.entry}
          onClose={() => setPreviewState(null)}
        />
      )}

      {showPalette && (
        <CommandPalette
          onClose={() => setShowPalette(false)}
          onOpenCmd={() => {
            const cur = getActiveTab(activePane);
            if (cur && cur.path !== THIS_PC) void api.openTerminal(cur.path, settings.defaultShell);
        else showToast("请先打开文件夹");
          }}
        />
      )}

      {showWorkspaces && (
        <WorkspacesModal onClose={() => setShowWorkspaces(false)} />
      )}

      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}

      {showRecycleBin && (
        <RecycleBinModal
          onClose={() => setShowRecycleBin(false)}
          onRestored={() => bumpRefresh()}
        />
      )}

      {showDuplicates && <DuplicateFinder onClose={() => setShowDuplicates(false)} />}

      {promptModal && (
        <InputPromptModal
          title={promptModal.title}
          placeholder={promptModal.placeholder}
          defaultValue={promptModal.defaultValue}
          onConfirm={promptModal.onConfirm}
          onClose={() => setPromptModal(null)}
        />
      )}

      <DialogHost />
    </div>
  );
}

export default App;
