import { create } from "zustand";
import { api } from "./api";
import type {
  AppSettings,
  ClipboardState,
  FavoriteItem,
  PaneId,
  PinnedFolder,
  SortField,
  TabState,
  UndoItem,
  Workspace,
} from "./types";
import { generateId, getDirTitle, getParentPath, isSamePath, normalizeWinPath } from "./utils";

function makeTab(path: string): TabState {
  const normalized = normalizeWinPath(path);
  return {
    id: generateId(),
    title: getDirTitle(normalized),
    path: normalized,
    history: [normalized],
    historyIndex: 0,
    scrollTop: 0,
    sortBy: "name",
    sortOrder: "asc",
    selectedPaths: [],
    filter: "",
  };
}

interface AppStore {
  hydrated: boolean;
  activePane: PaneId;
  splitEnabled: boolean;
  splitRatio: number;
  leftTabs: TabState[];
  leftActiveTabId: string;
  rightTabs: TabState[];
  rightActiveTabId: string;
  closedTabs: TabState[];
  favorites: FavoriteItem[];
  pinnedFolders: Record<string, PinnedFolder>;
  workspaces: Workspace[];
  settings: AppSettings;
  clipboard: ClipboardState | null;
  draggingPaths: string[];
  dragCursor: { x: number; y: number } | null;
  dragHoverTarget:
    | { kind: "new-tab"; pane: PaneId }
    | { kind: "dir"; path: string }
    | { kind: "trash" }
    | { kind: "favorite"; group: string }
    | null;
  undoStack: UndoItem[];
  lastVisitedChild: Record<string, string>; // parentPath -> childPath to highlight on Back/Up
  toast: { message: string; kind: "info" | "success" | "error" } | null;

  hydrate: (fallbackPath: string) => Promise<void>;
  persistSession: () => void;
  persistFavorites: () => void;
  persistPinned: () => void;
  persistWorkspaces: () => void;
  persistSettings: () => void;

  showToast: (message: string, kind?: "info" | "success" | "error") => void;
  setActivePane: (pane: PaneId) => void;
  toggleSplit: () => void;
  setSplitRatio: (ratio: number) => void;

  getActiveTab: (pane?: PaneId) => TabState;
  addTab: (path: string, pane?: PaneId, allowDuplicate?: boolean) => void;
  closeTab: (tabId: string, pane: PaneId) => void;
  closeLeftTabs: (tabId: string, pane: PaneId) => void;
  closeRightTabs: (tabId: string, pane: PaneId) => void;
  closeOtherTabs: (tabId: string, pane: PaneId) => void;
  reopenClosedTab: () => void;
  selectTab: (tabId: string, pane: PaneId) => void;
  reorderTabs: (pane: PaneId, fromIndex: number, toIndex: number) => void;
  navigate: (path: string, pane?: PaneId, pushHistory?: boolean) => void;
  goBack: (pane?: PaneId) => void;
  goForward: (pane?: PaneId) => void;
  goUp: (pane?: PaneId) => void;
  setSort: (field: SortField, pane?: PaneId) => void;
  setFilter: (filter: string, pane?: PaneId) => void;
  setSelectedPaths: (paths: string[], pane?: PaneId) => void;
  setScrollTop: (top: number, pane?: PaneId) => void;

  toggleTabPin: (id: string, pane: PaneId) => void;
  editFavorite: (path: string, label: string, group: string) => void;
  addFavorites: (paths: string[], group?: string, filePaths?: Set<string>) => void;
  reorderFavorite: (fromPath: string, toPath: string, insertAfter?: boolean) => void;
  removeFavoriteGroup: (name: string) => void;
  renameFavoriteGroup: (current: string | null, next: string) => Promise<void>;
  renameWorkspace: (id: string, name: string) => void;
  toggleFavorite: (path: string) => void;
  setFolderColor: (path: string, color: string) => void;
  pinFolder: (path: string, color: string, pinTopBar: boolean, pinInDir: boolean) => void;
  unpinFolder: (path: string, scope: "top" | "dir" | "all") => void;

  saveWorkspace: (name: string, replaceId?: string) => void;
  applyWorkspace: (ws: Workspace) => void;
  deleteWorkspace: (id: string) => void;

  updateSettings: (partial: Partial<AppSettings>) => void;
  setClipboard: (clip: ClipboardState | null) => void;
  setDraggingPaths: (paths: string[]) => void;
  setDragCursor: (cursor: { x: number; y: number } | null) => void;
  setDragHoverTarget: (target: AppStore["dragHoverTarget"]) => void;
  endPointerDrag: () => void;
  pushUndo: (item: UndoItem) => void;
  popUndo: () => UndoItem | undefined;
}

const DEFAULT_PATH = "C:\\";
const initLeft = makeTab(DEFAULT_PATH);
const initRight = makeTab(DEFAULT_PATH);

let toastTimer: number | undefined;
let sessionTimer: number | undefined;

export const useStore = create<AppStore>((set, get) => ({
  hydrated: false,
  activePane: "left",
  splitEnabled: false,
  splitRatio: 0.5,
  leftTabs: [initLeft],
  leftActiveTabId: initLeft.id,
  rightTabs: [initRight],
  rightActiveTabId: initRight.id,
  closedTabs: [],
  favorites: [],
  pinnedFolders: {},
  workspaces: [],
  settings: {
    theme: "dark",
    showHidden: false,
    defaultShell: "cmd",
    viewMode: "list",
    startMinimized: false,
  },
  clipboard: null,
  draggingPaths: [],
  dragCursor: null,
  dragHoverTarget: null,
  undoStack: [],
  lastVisitedChild: {},
  toast: null,

  hydrate: async (fallbackPath: string) => {
    try {
      const [sessRaw, favRaw, pinRaw, wsRaw, setRaw] = await Promise.all([
        api.loadAppJson("session.json"),
        api.loadAppJson("favorites.json"),
        api.loadAppJson("pinned_folders.json"),
        api.loadAppJson("workspaces.json"),
        api.loadAppJson("settings.json"),
      ]);

      const updates: Partial<AppStore> = { hydrated: true };

      if (favRaw) updates.favorites = JSON.parse(favRaw);
      if (pinRaw) updates.pinnedFolders = JSON.parse(pinRaw);
      if (wsRaw) updates.workspaces = JSON.parse(wsRaw);
      if (setRaw) updates.settings = { ...get().settings, ...JSON.parse(setRaw) };

      // Older sessions stored group names only on their member folders.
      const previousGroupCount = updates.settings?.favoriteGroups?.length || 0;
      const groupNames = new Set(updates.settings?.favoriteGroups || []);
      for (const favorite of updates.favorites || []) {
        if (favorite.group) groupNames.add(favorite.group);
      }
      if (groupNames.size) {
        updates.settings = { ...get().settings, ...updates.settings, favoriteGroups: [...groupNames] };
      }

      if (sessRaw) {
        const s = JSON.parse(sessRaw);
        if (Array.isArray(s.leftTabs) && s.leftTabs.length > 0) {
          updates.leftTabs = s.leftTabs;
          updates.leftActiveTabId = s.leftActiveTabId || s.leftTabs[0].id;
        }
        if (Array.isArray(s.rightTabs) && s.rightTabs.length > 0) {
          updates.rightTabs = s.rightTabs;
          updates.rightActiveTabId = s.rightActiveTabId || s.rightTabs[0].id;
        }
        if (typeof s.splitEnabled === "boolean") updates.splitEnabled = s.splitEnabled;
        if (typeof s.splitRatio === "number") updates.splitRatio = s.splitRatio;
      } else {
        const t1 = makeTab(fallbackPath);
        const t2 = makeTab(fallbackPath);
        updates.leftTabs = [t1];
        updates.leftActiveTabId = t1.id;
        updates.rightTabs = [t2];
        updates.rightActiveTabId = t2.id;
      }

      set(updates);
      if (groupNames.size > previousGroupCount) {
        get().persistSettings();
      }
    } catch {
      const t1 = makeTab(fallbackPath);
      const t2 = makeTab(fallbackPath);
      set({
        hydrated: true,
        leftTabs: [t1],
        leftActiveTabId: t1.id,
        rightTabs: [t2],
        rightActiveTabId: t2.id,
      });
    }
  },

  persistSession: () => {
    window.clearTimeout(sessionTimer);
    sessionTimer = window.setTimeout(() => {
      const st = get();
      const payload = {
        splitEnabled: st.splitEnabled,
        splitRatio: st.splitRatio,
        leftTabs: st.leftTabs.map((t) => ({ ...t, filter: "", selectedPaths: [] })),
        leftActiveTabId: st.leftActiveTabId,
        rightTabs: st.rightTabs.map((t) => ({ ...t, filter: "", selectedPaths: [] })),
        rightActiveTabId: st.rightActiveTabId,
      };
      void api.saveAppJson("session.json", JSON.stringify(payload));
    }, 250);
  },

  persistFavorites: () => {
    void api.saveAppJson("favorites.json", JSON.stringify(get().favorites));
  },

  persistPinned: () => {
    void api.saveAppJson("pinned_folders.json", JSON.stringify(get().pinnedFolders));
  },

  persistWorkspaces: () => {
    void api.saveAppJson("workspaces.json", JSON.stringify(get().workspaces));
  },

  persistSettings: () => {
    void api.saveAppJson("settings.json", JSON.stringify(get().settings));
  },

  showToast: (message, kind = "info") => {
    window.clearTimeout(toastTimer);
    set({ toast: { message, kind } });
    toastTimer = window.setTimeout(() => set({ toast: null }), 2400);
  },

  setActivePane: (pane) => set({ activePane: pane }),

  toggleSplit: () => {
    const st = get();
    if (st.splitEnabled) {
      set({ splitEnabled: false, activePane: "left" });
    } else {
      const leftTab =
        st.leftTabs.find((t) => t.id === st.leftActiveTabId) || st.leftTabs[0];
      const leftPath = leftTab?.path || DEFAULT_PATH;
      const rightActive =
        st.rightTabs.find((t) => t.id === st.rightActiveTabId) || st.rightTabs[0];

      if (rightActive && !rightActive.pinned && !isSamePath(rightActive.path, leftPath)) {
        const nextRightTabs = st.rightTabs.map((t) =>
          t.id === rightActive.id ? { ...makeTab(leftPath), id: t.id } : t
        );
        set({
          splitEnabled: true,
          rightTabs: nextRightTabs,
          rightActiveTabId: rightActive.id,
        });
      } else if (rightActive?.pinned && !isSamePath(rightActive.path, leftPath)) {
        const existing = st.rightTabs.find((t) => isSamePath(t.path, leftPath));
        if (existing) {
          set({ splitEnabled: true, rightActiveTabId: existing.id });
        } else {
          const newTab = makeTab(leftPath);
          set({
            splitEnabled: true,
            rightTabs: [...st.rightTabs, newTab],
            rightActiveTabId: newTab.id,
          });
        }
      } else {
        set({ splitEnabled: true });
      }
    }
    get().persistSession();
  },

  setSplitRatio: (ratio) => {
    set({ splitRatio: Math.min(0.8, Math.max(0.2, ratio)) });
    get().persistSession();
  },

  getActiveTab: (pane) => {
    const st = get();
    const p = pane ?? st.activePane;
    const tabs = p === "left" ? st.leftTabs : st.rightTabs;
    const id = p === "left" ? st.leftActiveTabId : st.rightActiveTabId;
    return tabs.find((t) => t.id === id) || tabs[0];
  },

  addTab: (path, pane, allowDuplicate = false) => {
    const st = get();
    const p = pane ?? st.activePane;
    const normalized = normalizeWinPath(path);
    const tabs = p === "left" ? st.leftTabs : st.rightTabs;

    if (!allowDuplicate) {
      const existing = tabs.find((t) => isSamePath(t.path, normalized));
      if (existing) {
        if (p === "left") set({ leftActiveTabId: existing.id, activePane: p });
        else set({ rightActiveTabId: existing.id, activePane: p });
        return;
      }
    }

    const tab = makeTab(normalized);
    if (p === "left") {
      set({ leftTabs: [...tabs, tab], leftActiveTabId: tab.id, activePane: p });
    } else {
      set({ rightTabs: [...tabs, tab], rightActiveTabId: tab.id, activePane: p });
    }
    get().persistSession();
  },

  closeTab: (tabId, pane) => {
    const st = get();
    const tabs = pane === "left" ? st.leftTabs : st.rightTabs;
    if (tabs.length <= 1) return; // keep at least 1 tab per pane
    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const closed = tabs[idx];
    if (closed.pinned) return get().showToast("请先取消固定标签");
    const nextTabs = tabs.filter((t) => t.id !== tabId);
    const activeId = pane === "left" ? st.leftActiveTabId : st.rightActiveTabId;
    const nextActiveId =
      activeId === tabId
        ? nextTabs[Math.max(0, idx - 1)].id
        : activeId;

    if (pane === "left") {
      set({
        leftTabs: nextTabs,
        leftActiveTabId: nextActiveId,
        closedTabs: [closed, ...st.closedTabs].slice(0, 20),
      });
    } else {
      set({
        rightTabs: nextTabs,
        rightActiveTabId: nextActiveId,
        closedTabs: [closed, ...st.closedTabs].slice(0, 20),
      });
    }
    get().persistSession();
  },

  closeLeftTabs: (tabId, pane) => {
    const st = get();
    const tabs = pane === "left" ? st.leftTabs : st.rightTabs;
    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx <= 0) return;
    const removed = tabs.slice(0, idx).filter(t => !t.pinned);
    const nextTabs = tabs.filter((t, i) => i >= idx || t.pinned);
    const activeId = pane === "left" ? st.leftActiveTabId : st.rightActiveTabId;
    const nextActiveId = nextTabs.some((t) => t.id === activeId) ? activeId : tabId;
    if (pane === "left") {
      set({
        leftTabs: nextTabs,
        leftActiveTabId: nextActiveId,
        closedTabs: [...removed.reverse(), ...st.closedTabs].slice(0, 20),
      });
    } else {
      set({
        rightTabs: nextTabs,
        rightActiveTabId: nextActiveId,
        closedTabs: [...removed.reverse(), ...st.closedTabs].slice(0, 20),
      });
    }
    get().persistSession();
  },

  closeRightTabs: (tabId, pane) => {
    const st = get();
    const tabs = pane === "left" ? st.leftTabs : st.rightTabs;
    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx === -1 || idx >= tabs.length - 1) return;
    const removed = tabs.slice(idx + 1).filter(t => !t.pinned);
    const nextTabs = tabs.filter((t, i) => i <= idx || t.pinned);
    const activeId = pane === "left" ? st.leftActiveTabId : st.rightActiveTabId;
    const nextActiveId = nextTabs.some((t) => t.id === activeId) ? activeId : tabId;
    if (pane === "left") {
      set({
        leftTabs: nextTabs,
        leftActiveTabId: nextActiveId,
        closedTabs: [...removed.reverse(), ...st.closedTabs].slice(0, 20),
      });
    } else {
      set({
        rightTabs: nextTabs,
        rightActiveTabId: nextActiveId,
        closedTabs: [...removed.reverse(), ...st.closedTabs].slice(0, 20),
      });
    }
    get().persistSession();
  },

  closeOtherTabs: (tabId, pane) => {
    const st = get();
    const tabs = pane === "left" ? st.leftTabs : st.rightTabs;
    if (tabs.length <= 1) return;
    const keep = tabs.find((t) => t.id === tabId);
    if (!keep) return;
    const removed = tabs.filter((t) => t.id !== tabId && !t.pinned);
    const kept = tabs.filter(t => t.id === tabId || t.pinned);
    if (pane === "left") {
      set({
        leftTabs: kept,
        leftActiveTabId: keep.id,
        closedTabs: [...removed.reverse(), ...st.closedTabs].slice(0, 20),
      });
    } else {
      set({
        rightTabs: kept,
        rightActiveTabId: keep.id,
        closedTabs: [...removed.reverse(), ...st.closedTabs].slice(0, 20),
      });
    }
    get().persistSession();
  },

  reopenClosedTab: () => {
    const st = get();
    if (st.closedTabs.length === 0) return;
    const [tab, ...rest] = st.closedTabs;
    const revived = { ...tab, id: generateId() };
    const p = st.activePane;
    if (p === "left") {
      set({
        leftTabs: [...st.leftTabs, revived],
        leftActiveTabId: revived.id,
        closedTabs: rest,
      });
    } else {
      set({
        rightTabs: [...st.rightTabs, revived],
        rightActiveTabId: revived.id,
        closedTabs: rest,
      });
    }
    get().persistSession();
  },

  selectTab: (tabId, pane) => {
    if (pane === "left") set({ leftActiveTabId: tabId, activePane: pane });
    else set({ rightActiveTabId: tabId, activePane: pane });
    get().persistSession();
  },

  reorderTabs: (pane, fromIndex, toIndex) => {
    if (fromIndex === toIndex) return;
    const st = get();
    const tabs = [...(pane === "left" ? st.leftTabs : st.rightTabs)];
    if (
      fromIndex < 0 ||
      fromIndex >= tabs.length ||
      toIndex < 0 ||
      toIndex >= tabs.length
    ) {
      return;
    }
    const [moved] = tabs.splice(fromIndex, 1);
    tabs.splice(toIndex, 0, moved);
    if (pane === "left") set({ leftTabs: tabs });
    else set({ rightTabs: tabs });
    get().persistSession();
  },

  navigate: (path, pane, pushHistory = true) => {
    const st = get();
    const p = pane ?? st.activePane;
    const normalized = normalizeWinPath(path);
    const tabs = p === "left" ? st.leftTabs : st.rightTabs;
    const activeId = p === "left" ? st.leftActiveTabId : st.rightActiveTabId;

    const nextTabs = tabs.map((t) => {
      if (t.id !== activeId) return t;
      if (isSamePath(t.path, normalized)) return t;
      const history = pushHistory
        ? [...t.history.slice(0, t.historyIndex + 1), normalized]
        : t.history;
      const historyIndex = pushHistory ? history.length - 1 : t.historyIndex;
      return {
        ...t,
        title: getDirTitle(normalized),
        path: normalized,
        history,
        historyIndex,
        scrollTop: 0,
        selectedPaths: [],
        filter: "",
      };
    });

    if (p === "left") set({ leftTabs: nextTabs });
    else set({ rightTabs: nextTabs });
    get().persistSession();
  },

  goBack: (pane) => {
    const st = get();
    const p = pane ?? st.activePane;
    const tab = st.getActiveTab(p);
    if (tab.historyIndex <= 0) return;
    const target = tab.history[tab.historyIndex - 1];
    const tabs = p === "left" ? st.leftTabs : st.rightTabs;
    const nextTabs = tabs.map((t) =>
      t.id === tab.id
        ? {
            ...t,
            path: target,
            title: getDirTitle(target),
            historyIndex: t.historyIndex - 1,
            selectedPaths: [],
            filter: "",
          }
        : t
    );
    const lastChild = { ...st.lastVisitedChild, [target.toLowerCase()]: tab.path };
    const keys = Object.keys(lastChild);
    if (keys.length > 100) delete lastChild[keys[0]];
    if (p === "left") set({ leftTabs: nextTabs, lastVisitedChild: lastChild });
    else set({ rightTabs: nextTabs, lastVisitedChild: lastChild });
    get().persistSession();
  },

  goForward: (pane) => {
    const st = get();
    const p = pane ?? st.activePane;
    const tab = st.getActiveTab(p);
    if (tab.historyIndex >= tab.history.length - 1) return;
    const target = tab.history[tab.historyIndex + 1];
    const tabs = p === "left" ? st.leftTabs : st.rightTabs;
    const nextTabs = tabs.map((t) =>
      t.id === tab.id
        ? {
            ...t,
            path: target,
            title: getDirTitle(target),
            historyIndex: t.historyIndex + 1,
            selectedPaths: [],
            filter: "",
          }
        : t
    );
    if (p === "left") set({ leftTabs: nextTabs });
    else set({ rightTabs: nextTabs });
    get().persistSession();
  },

  goUp: (pane) => {
    const st = get();
    const p = pane ?? st.activePane;
    const tab = st.getActiveTab(p);
    const parent = getParentPath(tab.path);
    if (!parent) return;
    const nextLastChild = {
      ...st.lastVisitedChild,
      [parent.toLowerCase()]: tab.path,
    };
    const lcKeys = Object.keys(nextLastChild);
    if (lcKeys.length > 100) delete nextLastChild[lcKeys[0]];
    set({ lastVisitedChild: nextLastChild });
    st.navigate(parent, p, true);
  },

  setSort: (field, pane) => {
    const st = get();
    const p = pane ?? st.activePane;
    const tabs = p === "left" ? st.leftTabs : st.rightTabs;
    const activeId = p === "left" ? st.leftActiveTabId : st.rightActiveTabId;
    const nextTabs = tabs.map((t) => {
      if (t.id !== activeId) return t;
      const sortOrder: "asc" | "desc" =
        t.sortBy === field ? (t.sortOrder === "asc" ? "desc" : "asc") : "asc";
      return { ...t, sortBy: field, sortOrder };
    });
    if (p === "left") set({ leftTabs: nextTabs });
    else set({ rightTabs: nextTabs });
    get().persistSession();
  },

  setFilter: (filter, pane) => {
    const st = get();
    const p = pane ?? st.activePane;
    const tabs = p === "left" ? st.leftTabs : st.rightTabs;
    const activeId = p === "left" ? st.leftActiveTabId : st.rightActiveTabId;
    const nextTabs = tabs.map((t) => (t.id === activeId ? { ...t, filter } : t));
    if (p === "left") set({ leftTabs: nextTabs });
    else set({ rightTabs: nextTabs });
  },

  setSelectedPaths: (paths, pane) => {
    const st = get();
    const p = pane ?? st.activePane;
    const tabs = p === "left" ? st.leftTabs : st.rightTabs;
    const activeId = p === "left" ? st.leftActiveTabId : st.rightActiveTabId;
    const nextTabs = tabs.map((t) => (t.id === activeId ? { ...t, selectedPaths: paths } : t));
    if (p === "left") set({ leftTabs: nextTabs });
    else set({ rightTabs: nextTabs });
  },

  setScrollTop: (top, pane) => {
    const st = get();
    const p = pane ?? st.activePane;
    const tabs = p === "left" ? st.leftTabs : st.rightTabs;
    const activeId = p === "left" ? st.leftActiveTabId : st.rightActiveTabId;
    const nextTabs = tabs.map((t) => (t.id === activeId ? { ...t, scrollTop: top } : t));
    if (p === "left") set({ leftTabs: nextTabs });
    else set({ rightTabs: nextTabs });
  },

  toggleTabPin: (id, pane) => {
    const toggle = (t: TabState) => t.id === id ? { ...t, pinned: !t.pinned } : t;
    set(pane === "left" ? { leftTabs: get().leftTabs.map(toggle) } : { rightTabs: get().rightTabs.map(toggle) });
    get().persistSession();
  },

  editFavorite: (path, label, group) => {
    set({ favorites: get().favorites.map(f => f.path === path
      ? { ...f, label: label.trim() || getDirTitle(path), group: group.trim() } : f) });
    get().persistFavorites();
    const groups = get().settings.favoriteGroups || [];
    if (group.trim() && !groups.includes(group.trim())) {
      get().updateSettings({ favoriteGroups: [...groups, group.trim()] });
    }
  },

  addFavorites: (paths, group = "", filePaths) => {
    if (!paths.length) return get().showToast("没有可收藏的项目");
    const normGroup = group
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean)
      .join("/");
    const favorites = [...get().favorites];
    let changed = 0;
    for (const raw of paths) {
      const path = normalizeWinPath(raw);
      const isFile = filePaths ? filePaths.has(raw) || filePaths.has(path) : undefined;
      const i = favorites.findIndex(f => isSamePath(f.path, path));
      if (i < 0) {
        favorites.push({
          path,
          label: getDirTitle(path),
          group: normGroup,
          ...(isFile ? { isFile: true } : {}),
        });
      } else {
        if ((favorites[i].group || "") === normGroup && (isFile === undefined || !!favorites[i].isFile === isFile)) {
          continue;
        }
        favorites[i] = {
          ...favorites[i],
          group: normGroup,
          ...(isFile !== undefined ? { isFile } : {}),
        };
      }
      changed++;
    }
    if (!changed) return get().showToast("已在该位置收藏");
    // Ensure intermediate ancestor groups exist
    const existingGroups = new Set(get().settings.favoriteGroups || []);
    if (normGroup) {
      const parts = normGroup.split("/");
      let acc = "";
      for (const p of parts) {
        acc = acc ? `${acc}/${p}` : p;
        existingGroups.add(acc);
      }
    }
    set({ favorites });
    get().persistFavorites();
    get().updateSettings({ favoriteGroups: Array.from(existingGroups) });
    get().showToast(`已将 ${changed} 项加入${normGroup ? "「" + normGroup + "」" : "收藏夹"}`, "success");
  },

  reorderFavorite: (fromPath, toPath, insertAfter = false) => {
    const favorites = [...get().favorites];
    const fromIdx = favorites.findIndex((f) => isSamePath(f.path, fromPath));
    const toIdx = favorites.findIndex((f) => isSamePath(f.path, toPath));
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;

    const targetGroup = favorites[toIdx].group || "";
    const [moved] = favorites.splice(fromIdx, 1);
    const updatedMoved = { ...moved, group: targetGroup };
    const newToIdx = favorites.findIndex((f) => isSamePath(f.path, toPath));
    if (newToIdx < 0) return;
    favorites.splice(insertAfter ? newToIdx + 1 : newToIdx, 0, updatedMoved);

    set({ favorites });
    get().persistFavorites();
  },

  removeFavoriteGroup: (name) => {
    const target = name.trim();
    const parts = target.split("/");
    const parent = parts.length > 1 ? parts.slice(0, -1).join("/") : "";
    const prefix = `${target}/`;

    const remap = (g: string) => {
      if (g === target) return parent;
      if (g.startsWith(prefix)) {
        const rest = g.slice(prefix.length);
        return parent ? `${parent}/${rest}` : rest;
      }
      return g;
    };

    const favorites = get().favorites.map((f) => ({
      ...f,
      group: f.group ? remap(f.group) : "",
    }));
    const nextGroups = Array.from(
      new Set(
        (get().settings.favoriteGroups || [])
          .filter((g) => g !== target)
          .map(remap)
          .filter(Boolean)
      )
    );
    set({ favorites });
    get().persistFavorites();
    get().updateSettings({ favoriteGroups: nextGroups });
  },

  renameFavoriteGroup: async (current, next) => {
    const name = next
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean)
      .join("/");
    if (!name || name === "未分组") throw new Error("请输入新的分组名称");
    if (current === name) return;
    if (current && name.startsWith(`${current}/`)) {
      throw new Error("不能移动到自己的子分组下");
    }

    const members = get().favorites;
    const groups = get().settings.favoriteGroups || [];
    const allKnown = new Set([...groups, ...members.map((f) => f.group || "").filter(Boolean)]);
    if (allKnown.has(name)) throw new Error("该分组已存在，请换一个名称");

    const addAncestors = (setRef: Set<string>, g: string) => {
      const parts = g.split("/");
      let acc = "";
      for (const p of parts) {
        acc = acc ? `${acc}/${p}` : p;
        setRef.add(acc);
      }
    };

    if (current !== null) {
      const prefix = current ? `${current}/` : null;
      const remap = (g: string) => {
        if (g === current) return name;
        if (prefix && g.startsWith(prefix)) return `${name}/${g.slice(prefix.length)}`;
        return g;
      };
      const favorites = members.map((f) => ({
        ...f,
        group: remap(f.group || ""),
      }));
      const nextGroupSet = new Set<string>();
      for (const g of groups) {
        const mapped = remap(g);
        if (mapped) addAncestors(nextGroupSet, mapped);
      }
      addAncestors(nextGroupSet, name);
      await api.saveAppJson("favorites.json", JSON.stringify(favorites));
      set({ favorites });
      get().updateSettings({ favoriteGroups: Array.from(nextGroupSet) });
    } else {
      const nextGroupSet = new Set(groups);
      addAncestors(nextGroupSet, name);
      get().updateSettings({ favoriteGroups: Array.from(nextGroupSet) });
    }
  },

  renameWorkspace: (id, name) => {
    if (!name.trim()) return;
    set({ workspaces: get().workspaces.map(w => w.id === id ? { ...w, name: name.trim() } : w) });
    get().persistWorkspaces();
  },

  toggleFavorite: (path) => {
    const normalized = normalizeWinPath(path);
    const favs = get().favorites;
    const exists = favs.some((f) => isSamePath(f.path, normalized));
    const next = exists
      ? favs.filter((f) => !isSamePath(f.path, normalized))
      : [...favs, { path: normalized, label: getDirTitle(normalized) }];
    set({ favorites: next });
    get().persistFavorites();
    get().showToast(exists ? "已从收藏夹移除" : "已添加到收藏夹", "success");
  },

  setFolderColor: (path, color) => {
    const normalized = normalizeWinPath(path);
    const key = normalized.toLowerCase();
    const map = { ...get().pinnedFolders };
    const existing = map[key];
    if ((existing?.color || "") === color) return;
    if (!color && !existing?.pinTopBar && !existing?.pinInDir) delete map[key];
    else map[key] = existing ? { ...existing, color } : {
      path: normalized, label: getDirTitle(normalized), pinTopBar: false, pinInDir: false,
      order: Object.keys(map).length, color
    };
    set({ pinnedFolders: map });
    get().persistPinned();
  },

  pinFolder: (path, color, pinTopBar, pinInDir) => {
    const normalized = normalizeWinPath(path);
    const key = normalized.toLowerCase();
    const existing = get().pinnedFolders[key];
    const order = existing?.order ?? Object.keys(get().pinnedFolders).length;
    set({
      pinnedFolders: {
        ...get().pinnedFolders,
        [key]: {
          path: normalized,
          label: existing?.label ?? getDirTitle(normalized),
          color,
          pinTopBar: pinTopBar || existing?.pinTopBar || false,
          pinInDir: pinInDir || existing?.pinInDir || false,
          order,
        },
      },
    });
    get().persistPinned();
    get().showToast("已固定文件夹", "success");
  },

  unpinFolder: (path, scope) => {
    const key = normalizeWinPath(path).toLowerCase();
    const map = { ...get().pinnedFolders };
    const existing = map[key];
    if (!existing) return;
    const next = { ...existing, pinTopBar: scope === "dir" && existing.pinTopBar,
      pinInDir: scope === "top" && existing.pinInDir };
    if (!next.color && !next.pinTopBar && !next.pinInDir) delete map[key];
    else map[key] = next;
    set({ pinnedFolders: map });
    get().persistPinned();
    get().showToast("已取消固定", "info");
  },

  saveWorkspace: (name, replaceId) => {
    const st = get();
    const ws: Workspace = {
      id: replaceId ?? generateId(),
      updatedAt: Date.now(),
      activePane: st.activePane,
      viewMode: st.settings.viewMode,
      name: name.trim() || `工作区 ${st.workspaces.length + 1}`,
      splitEnabled: st.splitEnabled,
      splitRatio: st.splitRatio,
      leftTabs: st.leftTabs.map((t) => ({ ...t, filter: "", selectedPaths: [] })),
      leftActiveTabId: st.leftActiveTabId,
      rightTabs: st.rightTabs.map((t) => ({ ...t, filter: "", selectedPaths: [] })),
      rightActiveTabId: st.rightActiveTabId,
    };
    set({ workspaces: replaceId ? st.workspaces.map(w => w.id === replaceId ? ws : w) : [...st.workspaces, ws] });
    get().persistWorkspaces();
    get().showToast(`已保存工作区「${ws.name}」`, "success");
  },

  applyWorkspace: (ws) => {
    set({
      activePane: ws.splitEnabled ? ws.activePane ?? "left" : "left",
      splitEnabled: ws.splitEnabled,
      splitRatio: ws.splitRatio,
      leftTabs: ws.leftTabs.length ? ws.leftTabs : [makeTab("C:\\")],
      leftActiveTabId: ws.leftActiveTabId || ws.leftTabs[0]?.id,
      rightTabs: ws.rightTabs.length ? ws.rightTabs : [makeTab("C:\\")],
      rightActiveTabId: ws.rightActiveTabId || ws.rightTabs[0]?.id,
    });
    get().persistSession();
    if (ws.viewMode) get().updateSettings({ viewMode: ws.viewMode });
    get().showToast(`已切换到工作区「${ws.name}」`, "success");
  },

  deleteWorkspace: (id) => {
    set({ workspaces: get().workspaces.filter((w) => w.id !== id) });
    get().persistWorkspaces();
  },

  updateSettings: (partial) => {
    set({ settings: { ...get().settings, ...partial } });
    get().persistSettings();
  },

  setClipboard: (clip) => set({ clipboard: clip }),
  setDraggingPaths: (paths) => set({ draggingPaths: paths }),
  setDragCursor: (cursor) => set({ dragCursor: cursor }),
  setDragHoverTarget: (target) => set({ dragHoverTarget: target }),
  endPointerDrag: () =>
    set({ draggingPaths: [], dragCursor: null, dragHoverTarget: null }),

  pushUndo: (item) =>
    set((s) => ({ undoStack: [item, ...s.undoStack].slice(0, 30) })),

  popUndo: () => {
    const st = get();
    if (st.undoStack.length === 0) return undefined;
    const [head, ...rest] = st.undoStack;
    set({ undoStack: rest });
    return head;
  },
}));
