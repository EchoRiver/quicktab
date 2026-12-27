import React, { useState } from "react";
import {
  Download,
  FileText,
  Folder,
  HardDrive,
  Image,
  Monitor,
  Pencil,
  Trash2,
} from "lucide-react";
import { ModalShell } from "./Modals";
import { api } from "../api";
import { useStore } from "../store";
import type { DriveInfo, KnownFolders } from "../types";
import { formatBytes, isSamePath } from "../utils";

interface SidebarProps {
  knownFolders: KnownFolders | null;
  drives: DriveInfo[];
  onDropFilesToDir: (destDir: string, isCopy: boolean) => void;
  onOpenRecycleBin: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  knownFolders,
  drives,
  onDropFilesToDir,
  onOpenRecycleBin,
}) => {
  const {
    activePane,
    favorites,
    draggingPaths,
    dragHoverTarget,
    getActiveTab,
    navigate,
    addTab,
    toggleFavorite,
    setDraggingPaths,
    showToast,
  } = useStore();
  const [editing, setEditing] = useState<{path: string; label: string; group: string} | null>(null);
  const groups = React.useMemo(() => {
    const result = new Map<string, typeof favorites>();
    for (const f of favorites) {
      const key = f.group || "";
      if (!result.has(key)) result.set(key, []);
      result.get(key)!.push(f);
    }
    return Array.from(result);
  }, [favorites]);
  const [trashHover, setTrashHover] = useState(false);
  const isTrashActive = trashHover || dragHoverTarget?.kind === "trash";

  const activeTab = getActiveTab(activePane);
  const currentPath = activeTab?.path || "";

  const quickLinks = [
    { label: "桌面", path: knownFolders?.desktop, icon: Monitor },
    { label: "下载", path: knownFolders?.downloads, icon: Download },
    { label: "文档", path: knownFolders?.documents, icon: FileText },
    { label: "图片", path: knownFolders?.pictures, icon: Image },
  ].filter((x): x is { label: string; path: string; icon: typeof Monitor } => !!x.path);

  const handleClick = (path: string, e: React.MouseEvent) => {
    if (e.ctrlKey) addTab(path, activePane, true);
    else navigate(path, activePane);
  };

  return (
    <aside
      className="w-56 shrink-0 p-3 flex flex-col gap-5 overflow-y-auto text-[14px] select-none"
      style={{
        background: "var(--tf-chrome)",
        borderRight: "1px solid var(--tf-border)",
      }}
    >
      {/* Quick access */}
      <div>
        <div
          className="px-2.5 pb-1.5 text-[12px] font-semibold tracking-wide"
          style={{ color: "var(--tf-muted)" }}
        >
          快捷访问
        </div>
        <div className="space-y-0.5">
          {quickLinks.map((item) => {
            const Icon = item.icon;
            const active = isSamePath(currentPath, item.path);
            return (
              <div
                key={item.path}
                data-drop-dir={item.path}
                onClick={(e) => handleClick(item.path, e)}
                onDragOver={(e) => {
                  if (draggingPaths.length > 0) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (draggingPaths.length > 0) {
                    onDropFilesToDir(item.path, e.ctrlKey);
                  }
                }}
                title={`${item.path}\nCtrl+点击新开标签`}
                className="flex items-center gap-2.5 px-2.5 py-2 rounded-[10px] cursor-pointer transition hover:bg-[var(--tf-hover)]"
                style={{
                  background: active ? "var(--tf-accent-soft)" : "transparent",
                  color: active ? "var(--tf-accent)" : "var(--tf-text)",
                  fontWeight: active ? 600 : 400,
                }}
              >
                <Icon size={17} className="shrink-0 opacity-85" />
                <span className="truncate">{item.label}</span>
              </div>
            );
          })}
          <div
            data-drop-trash="1"
            onClick={onOpenRecycleBin}
            onDragOver={(e) => {
              if (draggingPaths.length > 0) {
                e.preventDefault();
                if (!trashHover) setTrashHover(true);
              }
            }}
            onDragLeave={() => setTrashHover(false)}
            onDrop={async (e) => {
              e.preventDefault();
              e.stopPropagation();
              setTrashHover(false);
              if (draggingPaths.length === 0) return;
              const paths = [...draggingPaths];
              setDraggingPaths([]);
              try {
                const res = await api.deleteEntries(paths, false);
                if (res.errors.length > 0) {
                  showToast(res.errors[0], "error");
                } else if (res.succeeded.length > 0) {
                  showToast(`已移入回收站 ${res.succeeded.length} 项`, "success");
                }
              } catch (err) {
                showToast(String(err), "error");
              }
            }}
            title="点击打开回收站，或将文件拖入移至回收站"
            className="flex items-center gap-2.5 px-2.5 py-2 rounded-[10px] cursor-pointer transition hover:bg-[var(--tf-hover)]"
            style={{
              background: isTrashActive ? "rgba(239,68,68,0.12)" : "transparent",
              color: isTrashActive ? "var(--tf-danger)" : "var(--tf-text)",
              border: isTrashActive
                ? "1px dashed var(--tf-danger)"
                : "1px solid transparent",
            }}
          >
            <Trash2 size={17} className="shrink-0 opacity-85" />
            <span className="truncate">
              {isTrashActive ? "松开移入回收站" : "回收站"}
            </span>
          </div>
        </div>
      </div>

      {/* Favorites */}
      <div>
        <div
          className="px-2.5 pb-1.5 text-[12px] font-semibold tracking-wide"
          style={{ color: "var(--tf-muted)" }}
        >
          收藏夹
        </div>
        {favorites.length === 0 ? (
          <div
            className="px-2.5 py-1 text-[13px] opacity-65"
            style={{ color: "var(--tf-muted)" }}
          >
            右键文件夹可收藏
          </div>
        ) : (
          <div className="space-y-0.5">
            {groups.map(([name, members]) => (
              <details key={name} open>
                <summary className="cursor-pointer truncate px-2 py-1 text-xs" style={{color:"var(--tf-muted)"}}>
                  {name || "未分组"} · {members.length}
                </summary>
                {members.map((fav) => {
              const active = isSamePath(currentPath, fav.path);
              return (
                <div
                  key={fav.path}
                  data-drop-dir={fav.path}
                  onClick={(e) => handleClick(fav.path, e)}
                  onDragOver={(e) => {
                    if (draggingPaths.length > 0) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (draggingPaths.length > 0) {
                      onDropFilesToDir(fav.path, e.ctrlKey);
                    }
                  }}
                  title={fav.path}
                  className="group flex items-center justify-between gap-2 px-2.5 py-2 rounded-[10px] cursor-pointer transition hover:bg-[var(--tf-hover)]"
                  style={{
                    background: active ? "var(--tf-accent-soft)" : "transparent",
                    color: active ? "var(--tf-accent)" : "var(--tf-text)",
                  }}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Folder
                      size={16}
                      fill="var(--tf-folder)"
                      color="var(--tf-folder)"
                      className="shrink-0"
                    />
                    <span className="truncate">{fav.label}</span>
                  </div>
                  <button title="编辑名称与分组" className="ml-auto opacity-0 group-hover:opacity-80 focus:opacity-100"
                    onClick={e => { e.stopPropagation(); setEditing({...fav, group: fav.group || ""}); }}>
                    <Pencil size={13} />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleFavorite(fav.path);
                    }}
                    className="opacity-0 group-hover:opacity-70 hover:!opacity-100 p-0.5 rounded"
                    title="移除收藏"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              );
                })}
              </details>
            ))}
          </div>
        )}
        {editing && <ModalShell title="编辑收藏" onClose={() => setEditing(null)}>
          <form className="space-y-3" onSubmit={e => {
            e.preventDefault();
            useStore.getState().editFavorite(editing.path, editing.label, editing.group);
            setEditing(null);
          }}>
            <div className="truncate" title={editing.path}>{editing.path}</div>
            <label className="block">显示名称<input className="tf-field" autoFocus value={editing.label}
              onChange={e => setEditing({...editing,label:e.target.value})}/></label>
            <label className="block">分组<input className="tf-field" list="favorite-groups" value={editing.group}
              placeholder="输入新分组或选择已有分组，留空取消分组"
              onChange={e => setEditing({...editing,group:e.target.value})}/></label>
            <datalist id="favorite-groups">{groups.map(([g]) => g && <option key={g} value={g}/>)}</datalist>
            <button className="tf-primary">保存</button>
          </form>
        </ModalShell>}
      </div>

      {/* Drives */}
      <div>
        <div
          className="px-2.5 pb-1.5 text-[12px] font-semibold tracking-wide"
          style={{ color: "var(--tf-muted)" }}
        >
          此电脑
        </div>
        <div className="space-y-1.5">
          {drives.map((d) => {
            const active = isSamePath(currentPath, d.path);
            const used = d.totalBytes > 0 ? Math.max(0, d.totalBytes - d.freeBytes) : 0;
            const pct = d.totalBytes > 0 ? Math.round((used / d.totalBytes) * 100) : 0;
            return (
              <div
                key={d.path}
                data-drop-dir={d.path}
                onClick={(e) => handleClick(d.path, e)}
                onDragOver={(e) => {
                  if (draggingPaths.length > 0) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (draggingPaths.length > 0) {
                    onDropFilesToDir(d.path, e.ctrlKey);
                  }
                }}
                className="px-2.5 py-2 rounded-[10px] cursor-pointer transition hover:bg-[var(--tf-hover)]"
                style={{
                  background: active ? "var(--tf-accent-soft)" : "transparent",
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <HardDrive
                    size={16}
                    style={{ color: active ? "var(--tf-accent)" : "var(--tf-muted)" }}
                    className="shrink-0"
                  />
                  <span className="truncate font-normal">
                    {d.label} ({d.letter})
                  </span>
                </div>
                {d.totalBytes > 0 && (
                  <>
                    <div
                      className="h-1.5 rounded-full mt-1.5 overflow-hidden"
                      style={{ background: "var(--tf-border)" }}
                    >
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${pct}%`,
                          background: pct > 90 ? "var(--tf-danger)" : "var(--tf-accent)",
                        }}
                      />
                    </div>
                    <div
                      className="mt-1 text-[12px] tabular opacity-85"
                      style={{ color: "var(--tf-muted)" }}
                    >
                      可用 {formatBytes(d.freeBytes)}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
};
