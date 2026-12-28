import React, { useState } from "react";
import {
  Download,
  FileText,
  Folder,
  HardDrive,
  Image,
  Monitor,
  Pencil,
  FolderPlus,
  Trash2,
} from "lucide-react";
import { ModalShell } from "./Modals";
import { api } from "../api";
import { useStore } from "../store";
import { PIN_COLORS, type DriveInfo, type KnownFolders, type FavoriteItem } from "../types";
import { favoriteTarget, formatBytes, isSamePath } from "../utils";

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
    settings,
    pinnedFolders,
    draggingPaths,
    dragHoverTarget,
    getActiveTab,
    navigate,
    addTab,
    toggleFavorite,
    setDraggingPaths,
    showToast,
  } = useStore();
  const [editing, setEditing] = useState<{path: string; label: string; group: string; color: string} | null>(null);
  const [groupEdit, setGroupEdit] = useState<{name: string | null; draft: string; count: number} | null>(null);
  const [groupError, setGroupError] = useState("");
  const [saving, setSaving] = useState(false);
  const editGroup = (name: string | null, count: number) => {
    setGroupError("");
    setGroupEdit({ name, draft: name || "", count });
  };
  const groups = React.useMemo(() => {
    const result = new Map<string, typeof favorites>();
    for (const name of settings.favoriteGroups || []) result.set(name, []);
    for (const f of favorites) {
      const key = f.group || "";
      if (!key) continue;
      if (!result.has(key)) result.set(key, []);
      result.get(key)!.push(f);
    }
    return Array.from(result);
  }, [favorites, settings.favoriteGroups]);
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

  const drag = React.useRef<{x:number; y:number; active:boolean} | null>(null);
  const targetStyle = (name: string) => dragHoverTarget?.kind === "favorite" && dragHoverTarget.group === name
    ? { background: "var(--tf-accent-soft)", outline: "1px dashed var(--tf-accent)" } : {};
  const renderFavorite = (fav: FavoriteItem) => {
    const active = isSamePath(currentPath, fav.path);
    const color = pinnedFolders[fav.path.toLowerCase()]?.color || "var(--tf-folder)";
    return (
      <div key={fav.path} data-drop-dir={fav.path}
        className="group flex items-center gap-2 px-2.5 py-2 rounded-[10px] hover:bg-[var(--tf-hover)]"
        style={{ background: active ? "var(--tf-accent-soft)" : undefined, color: active ? "var(--tf-accent)" : "var(--tf-text)" }}>
        <button title={fav.path} className="flex items-center gap-2 min-w-0 flex-1 cursor-grab active:cursor-grabbing"
          onPointerDown={e => {
            if (e.button !== 0) return;
            drag.current = {x:e.clientX, y:e.clientY, active:false};
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={e => {
            const start = drag.current;
            if (!start || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
            if (!start.active && Math.hypot(e.clientX-start.x, e.clientY-start.y) < 6) return;
            start.active = true;
            const state = useStore.getState();
            state.setDraggingPaths([fav.path]);
            state.setDragCursor({x:e.clientX,y:e.clientY});
            const group = favoriteTarget(e.clientX,e.clientY);
            state.setDragHoverTarget(group === undefined ? null : {kind:"favorite", group});
          }}
          onPointerUp={e => {
            if (!drag.current?.active) return;
            const group = favoriteTarget(e.clientX,e.clientY);
            useStore.getState().endPointerDrag();
            if (group !== undefined) useStore.getState().addFavorites([fav.path],group);
          }}
          onLostPointerCapture={() => {
            if (drag.current?.active) useStore.getState().endPointerDrag();
          }}
          onClick={e => {
            if (e.detail === 0 || !drag.current?.active) handleClick(fav.path,e);
            drag.current = null;
          }}>
          <Folder size={16} color={color} fill={color} className="shrink-0"/>
          <span className="truncate">{fav.label}</span>
        </button>
        <button title="编辑名称、分组与颜色" className="opacity-0 group-hover:opacity-80 focus:opacity-100"
          onClick={() => setEditing({...fav, group: fav.group || "", color:pinnedFolders[fav.path.toLowerCase()]?.color || ""})}>
          <Pencil size={13}/>
        </button>
        <button title="移除收藏" className="opacity-0 group-hover:opacity-80 focus:opacity-100"
          onClick={() => toggleFavorite(fav.path)}><Trash2 size={13}/></button>
      </div>
    );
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
      <div data-favorite-group="" className="rounded-lg min-h-fit">
        <div className="flex items-center justify-between px-2 py-1 text-xs font-semibold rounded"
          title="拖入文件夹直接收藏，不分组"
          style={{ color: "var(--tf-muted)", ...targetStyle("") }}>
          收藏夹
          <button title="新建分组" aria-label="新建分组" className="cursor-pointer p-1 hover:bg-[var(--tf-hover)] rounded"
            onClick={() => editGroup(null,0)}><FolderPlus size={15}/></button>
        </div>
        {!favorites.length && !groups.length && <div className="px-2 py-2 text-xs" style={{color:"var(--tf-muted)"}}>拖入文件夹即可收藏</div>}
        {favorites.filter(f => !f.group).map(renderFavorite)}
        {groups.map(([name,members]) => (
          <div className="relative rounded my-1" key={name} data-favorite-group={name} style={targetStyle(name)}>
            <details open>
              <summary className="cursor-pointer truncate pl-2 pr-8 py-1 text-xs" style={{color:"var(--tf-muted)"}}
                title={name} onDoubleClick={() => editGroup(name, members.length)}
                onContextMenu={e => {e.preventDefault(); editGroup(name,members.length);}}>
                {name} · {members.length}
              </summary>
              {members.map(renderFavorite)}
              {!members.length && <div className="pl-5 py-2 text-xs" style={{color:"var(--tf-muted)"}}>拖到此处加入分组</div>}
            </details>
            <button type="button" title="重命名分组" aria-label={`重命名分组：${name}`}
              className="absolute top-0 right-1 p-1.5 rounded cursor-pointer hover:bg-[var(--tf-hover)]"
              style={{color:"var(--tf-muted)"}} onClick={() => editGroup(name, members.length)}>
              <Pencil size={13}/>
            </button>
          </div>
        ))}
        {groupEdit && <ModalShell title={groupEdit.name === null ? "新建分组" : "重命名分组"} onClose={() => !saving && setGroupEdit(null)}>
          <form className="space-y-3" onSubmit={async e => {
            e.preventDefault();
            if (saving) return;
            setSaving(true);
            try {
              await useStore.getState().renameFavoriteGroup(groupEdit.name, groupEdit.draft);
              setGroupEdit(null);
            } catch (error) {
              setGroupError(error instanceof Error ? error.message : String(error));
            } finally {
              setSaving(false);
            }
          }}>
            {groupEdit.name !== null && <p className="break-all">「{groupEdit.name}」中的 {groupEdit.count} 个收藏将一起更改分组。</p>}
            <label className="block">分组名称
              <input className="tf-field" autoFocus required disabled={saving} placeholder="输入新分组名称"
                value={groupEdit.draft} onFocus={e => e.target.select()}
                onChange={e => { setGroupError(""); setGroupEdit({...groupEdit, draft: e.target.value}); }} />
            </label>
            {groupError && <p role="alert" style={{color:"var(--tf-danger)"}}>{groupError}</p>}
            <div className="flex justify-end gap-4">
              {groupEdit.name !== null && <button type="button" className="mr-auto" style={{color:"var(--tf-danger)"}}
                disabled={saving} onClick={() => {
                  if (groupEdit.name && window.confirm("解散分组？组内收藏将保留在收藏夹下。")) {
                    useStore.getState().removeFavoriteGroup(groupEdit.name);
                    setGroupEdit(null);
                  }
                }}>解散分组</button>}
              <button type="button" disabled={saving} onClick={() => setGroupEdit(null)}>取消</button>
              <button className="tf-primary" disabled={saving || !groupEdit.draft.trim() || groupEdit.draft.trim() === groupEdit.name}>保存</button>
            </div>
          </form>
        </ModalShell>}
        {editing && <ModalShell title="编辑收藏" onClose={() => setEditing(null)}>
          <form className="space-y-3" onSubmit={e => {
            e.preventDefault();
            useStore.getState().editFavorite(editing.path, editing.label, editing.group);
            useStore.getState().setFolderColor(editing.path, editing.color);
            setEditing(null);
          }}>
            <div className="truncate" title={editing.path}>{editing.path}</div>
            <label className="block">显示名称<input className="tf-field" autoFocus value={editing.label}
              onChange={e => setEditing({...editing,label:e.target.value})}/></label>
            <label className="block">分组<input className="tf-field" list="favorite-groups" value={editing.group}
              placeholder="不分组（可选填或选择已有分组）"
              onChange={e => setEditing({...editing,group:e.target.value})}/></label>
            <datalist id="favorite-groups">{groups.map(([g]) => g && <option key={g} value={g}/>)}</datalist>
            <div>文件夹颜色
              <div className="flex items-center gap-2 mt-2">
                {PIN_COLORS.map(c => <button key={c.value} type="button" title={c.name} aria-label={c.name}
                  className="rounded-full w-5 h-5 cursor-pointer"
                  style={{background:c.value, outline:editing.color === c.value ? "2px solid var(--tf-text)" : "none",outlineOffset:2}}
                  onClick={() => setEditing({...editing, color:c.value})}/>)}
                <button type="button" onClick={() => setEditing({...editing,color:""})}>恢复默认</button>
              </div>
            </div>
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
