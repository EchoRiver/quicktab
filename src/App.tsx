import { Tasks } from "./components/Tasks";
import React, { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api } from "./api";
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
import type { DriveInfo, FileEntry, KnownFolders, TransferProgress } from "./types";
import { favoriteTarget, formatBytes, generateId } from "./utils";

import { finishTransfer } from "./transfers";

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
    selectTab,
  } = useStore();

  const [knownFolders, setKnownFolders] = useState<KnownFolders | null>(null);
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
  const [promptModal, setPromptModal] = useState<{
    title: string;
    placeholder?: string;
    defaultValue?: string;
    onConfirm: (val: string) => void;
  } | null>(null);

  const filterRef = useRef<HTMLInputElement>(null);
  const pathRef = useRef<HTMLInputElement>(null);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [isMaximized, setIsMaximized] = useState(false);
  const [externalDragging, setExternalDragging] = useState(false);
  const [transfers, setTransfers] = useState<Record<string, TransferProgress>>({});

  // Track maximized state to toggle rounded corners cleanly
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

  // External OS drag & drop (Explorer / Desktop / WeChat / Browser -> TabFiler)
  useEffect(() => {
    const win = getCurrentWindow();
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    win
      .onDragDropEvent(async (event) => {
        // Ignore internal HTML5 drags inside TabFiler
        if (useStore.getState().draggingPaths.length > 0) return;

        const { payload } = event;
        const group = payload.type === "leave" ? undefined : favoriteTarget(
          payload.position.x / window.devicePixelRatio, payload.position.y / window.devicePixelRatio
        );
        if (event.payload.type === "enter" || event.payload.type === "over") {
          setExternalDragging(group === undefined);
          useStore.getState().setDragHoverTarget(group === undefined ? null : {kind:"favorite",group});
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
            if (!cur) return;
            const jobId = generateId();
            try {
              const res = await api.copyOrMoveWithProgress(
                jobId,
                paths,
                cur.path,
                false,
                "rename"
              );
              finishTransfer(res, "导入");
              setRefreshTick((t) => t + 1);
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

  // Hydrate initial state + known folders + drives
  useEffect(() => {
    Promise.all([api.getKnownFolders(), api.listDrives()]).then(
      ([folders, drvs]) => {
        setKnownFolders(folders);
        setDrives(drvs);
        const fallback =
          folders.desktop || folders.home || drvs[0]?.path || "C:\\";
        void hydrate(fallback);
      }
    );
  }, [hydrate]);

  // Apply theme class
  const resolvedTheme =
    settings.theme === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : settings.theme;

  useEffect(() => {
    document.documentElement.classList.remove("theme-dark", "theme-light");
    document.documentElement.classList.add(`theme-${resolvedTheme}`);
  }, [resolvedTheme]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKey = async (e: KeyboardEvent) => {
      if (document.querySelector('[aria-modal="true"]')) return;
      const tag = (e.target as HTMLElement)?.tagName;
      const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if (e.key === "Escape") {
        if (previewState) {
          e.preventDefault();
          e.stopPropagation();
          setPreviewState(null);
          return;
        }
        if (showPalette) {
          setShowPalette(false);
          return;
        }
        if (showWorkspaces) {
          setShowWorkspaces(false);
          return;
        }
        if (showSettings) {
          setShowSettings(false);
          return;
        }
        if (showRecycleBin) {
          setShowRecycleBin(false);
          return;
        }
      }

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
        }
        return;
      }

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

      if (e.altKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        const cur = getActiveTab(activePane);
        if (cur) void api.openTerminal(cur.path, settings.defaultShell);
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
        pathRef.current?.focus();
        return;
      }

      if (e.ctrlKey && !inInput && e.key.toLowerCase() === "z") {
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
              showToast(`已还原 ${count} 项，失败 ${failed.length} 项，可重试（${firstError}）`, "error");
            } else {
              showToast(`已撤销${last.kind === "move" ? "移动" : "重命名"} ${count} 项`, "success");
            }
          }
          setRefreshTick((t) => t + 1);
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
        if (leftTabs[idx]) {
          e.preventDefault();
          selectTab(leftTabs[idx].id, "left");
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
    getActiveTab,
    addTab,
    closeTab,
    reopenClosedTab,
    toggleSplit,
    popUndo,
    pushUndo,
    selectTab,
    showToast,
  ]);

  const handleDropFilesToDir = async (destDir: string, isCopy: boolean) => {
    if (draggingPaths.length === 0) return;
    const sources = [...draggingPaths];
    setDraggingPaths([]);
    const jobId = generateId();
    try {
      const res = await api.copyOrMoveWithProgress(
        jobId,
        sources,
        destDir,
        !isCopy,
        "rename"
      );
      finishTransfer(res, isCopy ? "复制" : "移动");
      setRefreshTick((t) => t + 1);
    } catch (e) {
      showToast(String(e), "error");
    }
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
        className="w-full h-full flex items-center justify-center text-[13px]"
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

  return (
    <div
      className="w-full h-full flex flex-col overflow-hidden relative"
      style={{
        background: "var(--tf-chrome)",
        color: "var(--tf-text)",
        border: isMaximized ? "none" : "1px solid var(--tf-border)",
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
      {showTasks && <Tasks jobs={Object.values(transfers)} close={() => setShowTasks(false)} />}
      <TabBar
        onOpenTasks={() => setShowTasks(true)}
        onOpenWorkspaces={() => setShowWorkspaces(true)}
        onOpenSettings={() => setShowSettings(true)}
        onDropFilesToDir={(dest, isCopy) => void handleDropFilesToDir(dest, isCopy)}
      />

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
              key={`left-${refreshTick}`}
              paneId="left"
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
                className="w-1 shrink-0 cursor-col-resize hover:bg-[var(--tf-accent)] transition"
                style={{ background: "var(--tf-border)" }}
                title="拖动调整分屏比例"
              />
              <div className="flex-1 flex min-w-0 h-full">
                <FilePane
                  key={`right-${refreshTick}`}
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

      {Object.keys(transfers).length > 0 && (
        <aside aria-label="文件传输" className="fixed bottom-12 right-4 z-50 w-80 max-h-[60vh] overflow-y-auto space-y-2">
          {Object.values(transfers).map((transfer) => (
            <div
              key={transfer.jobId}
              className="rounded-xl p-3.5 text-[13px] space-y-2"
              style={{
                background: "var(--tf-elevated)",
                border: "1px solid var(--tf-border)",
                boxShadow: "var(--tf-shadow)",
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold truncate">
                  {transfer.isMove ? "正在移动" : "正在复制"}（{transfer.doneCount}/{transfer.totalCount}）
                </span>
                <button
                  onClick={() => void api.cancelTransfer(transfer.jobId)}
                  className="px-2 py-0.5 rounded cursor-pointer hover:bg-[var(--tf-hover)]"
                  style={{ color: "var(--tf-danger)" }}
                >
                  取消
                </button>
              </div>
              <div className="truncate" style={{ color: "var(--tf-muted)" }}>
                {transfer.currentFile}
              </div>
              <div
                className="h-1.5 rounded-full overflow-hidden"
                style={{ background: "var(--tf-border)" }}
              >
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${
                      transfer.totalBytes > 0
                        ? Math.min(100, Math.round((transfer.transferredBytes / transfer.totalBytes) * 100))
                        : 0
                    }%`,
                    background: "var(--tf-accent)",
                  }}
                />
              </div>
              <div className="flex justify-between tabular" style={{ color: "var(--tf-muted)" }}>
                <span>
                  {transfer.totalBytes ? `当前文件 ${formatBytes(transfer.transferredBytes)} / ${formatBytes(transfer.totalBytes)}` : "正在处理…"}
                </span>
                <span>
                  {transfer.totalBytes > 0
                    ? `${Math.min(100, Math.round((transfer.transferredBytes / transfer.totalBytes) * 100))}%`
                    : "..."}
                </span>
              </div>
            </div>
          ))}
        </aside>
      )}

      {/* Toast */}
      {/* Pointer-based internal drag floating badge */}
      {dragCursor && draggingPaths.length > 0 && (
        <div
          className="fixed z-[9999] pointer-events-none flex items-center gap-2 px-3 py-1.5 rounded-lg text-[13px] whitespace-nowrap"
          style={{
            left: dragCursor.x + 14,
            top: dragCursor.y + 14,
            background: "var(--tf-elevated)",
            color:
              dragHoverTarget?.kind === "trash"
                ? "var(--tf-danger)"
                : dragHoverTarget?.kind === "new-tab"
                  ? "var(--tf-accent)"
                  : "var(--tf-text)",
            border: `1px solid ${
              dragHoverTarget?.kind === "trash"
                ? "var(--tf-danger)"
                : dragHoverTarget?.kind === "new-tab" ||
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
          className="fixed bottom-10 left-1/2 -translate-x-1/2 z-50 px-3.5 py-1.5 rounded-full text-[13px] font-semibold pointer-events-none"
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
          {toast.message}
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
            if (cur) void api.openTerminal(cur.path, settings.defaultShell);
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
          onRestored={() => setRefreshTick((t) => t + 1)}
        />
      )}

      {promptModal && (
        <InputPromptModal
          title={promptModal.title}
          placeholder={promptModal.placeholder}
          defaultValue={promptModal.defaultValue}
          onConfirm={promptModal.onConfirm}
          onClose={() => setPromptModal(null)}
        />
      )}
    </div>
  );
}

export default App;
