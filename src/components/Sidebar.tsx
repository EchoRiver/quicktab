import React, { useState } from "react";
import {
  Download,
  File,
  FileCode2,
  FileImage,
  FileText,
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
import { FolderIcon } from "./FolderIcon";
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
    updateSettings,
    showToast,
  } = useStore();
  const [sidebarWidth, setSidebarWidth] = useState<number>(settings.sidebarWidth || 200);
  const resizeCleanupRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    if (typeof settings.sidebarWidth === "number") {
      setSidebarWidth(settings.sidebarWidth);
    }
  }, [settings.sidebarWidth]);

  React.useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
    };
  }, []);

  const startSidebarResize = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    resizeCleanupRef.current?.();
    const startX = e.clientX;
    const startW = sidebarWidth;
    let latestW = startW;

    const onMove = (me: MouseEvent) => {
      latestW = Math.min(420, Math.max(150, Math.round(startW + (me.clientX - startX))));
      setSidebarWidth(latestW);
    };

    const cleanup = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onUp);
      resizeCleanupRef.current = null;
    };

    const onUp = () => {
      cleanup();
      updateSettings({ sidebarWidth: latestW });
    };

    resizeCleanupRef.current = cleanup;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onUp);
  };
  const [editing, setEditing] = useState<{path: string; label: string; group: string; color: string} | null>(null);
  const [groupEdit, setGroupEdit] = useState<{name: string | null; draft: string; count: number} | null>(null);
  const [groupError, setGroupError] = useState("");
  const [saving, setSaving] = useState(false);
  const editGroup = (name: string | null, count: number, initialDraft?: string) => {
    setGroupError("");
    setGroupEdit({ name, draft: initialDraft ?? name ?? "", count });
  };

  const groups = React.useMemo(() => {
    const result = new Map<string, typeof favorites>();
    const addWithAncestors = (raw: string) => {
      const parts = raw.split("/").map((s) => s.trim()).filter(Boolean);
      let acc = "";
      for (const p of parts) {
        acc = acc ? `${acc}/${p}` : p;
        if (!result.has(acc)) result.set(acc, []);
      }
    };
    for (const name of settings.favoriteGroups || []) addWithAncestors(name);
    for (const f of favorites) {
      const key = f.group || "";
      if (!key) continue;
      addWithAncestors(key);
      const normKey = key.split("/").map((s) => s.trim()).filter(Boolean).join("/");
      result.get(normKey)?.push(f);
    }
    return Array.from(result);
  }, [favorites, settings.favoriteGroups]);

  interface GroupNode {
    name: string;
    fullPath: string;
    items: FavoriteItem[];
    children: GroupNode[];
  }

  const groupTree = React.useMemo<GroupNode[]>(() => {
    const nodes = new Map<string, GroupNode>();
    for (const [fullPath, items] of groups) {
      const parts = fullPath.split("/");
      nodes.set(fullPath, {
        name: parts[parts.length - 1],
        fullPath,
        items,
        children: [],
      });
    }
    const roots: GroupNode[] = [];
    for (const node of nodes.values()) {
      const parts = node.fullPath.split("/");
      if (parts.length === 1) {
        roots.push(node);
      } else {
        const parentPath = parts.slice(0, -1).join("/");
        const parent = nodes.get(parentPath);
        if (parent) parent.children.push(node);
        else roots.push(node);
      }
    }
    return roots;
  }, [groups]);

  const countGroupItems = (node: GroupNode): number =>
    node.items.length + node.children.reduce((acc, c) => acc + countGroupItems(c), 0);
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
  const [favDropHint, setFavDropHint] = useState<{ path: string; after: boolean } | null>(null);
  const targetStyle = (name: string) => dragHoverTarget?.kind === "favorite" && dragHoverTarget.group === name
    ? { background: "var(--tf-accent-soft)", outline: "1px dashed var(--tf-accent)" } : {};
  const renderFavoriteIcon = (fav: FavoriteItem, pinColor?: string) => {
    if (!fav.isFile) return <FolderIcon size={15} color={pinColor} />;
    const ext = fav.path.split(".").pop()?.toLowerCase() || "";
    if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico"].includes(ext)) {
      return <FileImage size={15} className="shrink-0" style={{ color: pinColor || "#10B981" }} />;
    }
    if (["ts", "tsx", "js", "jsx", "py", "rs", "go", "java", "c", "cpp", "cs", "json", "html", "css"].includes(ext)) {
      return <FileCode2 size={15} className="shrink-0" style={{ color: pinColor || "#0078D7" }} />;
    }
    if (["txt", "md", "doc", "docx", "pdf", "xls", "xlsx", "csv"].includes(ext)) {
      return <FileText size={15} className="shrink-0" style={{ color: pinColor || "#0078D7" }} />;
    }
    return <File size={15} className="shrink-0" style={{ color: pinColor || "var(--tf-muted)" }} />;
  };

  const renderFavorite = (fav: FavoriteItem) => {
    const active = !fav.isFile && isSamePath(currentPath, fav.path);
    const pinColor = pinnedFolders[fav.path.toLowerCase()]?.color;
    const isDropBefore = favDropHint && isSamePath(favDropHint.path, fav.path) && !favDropHint.after;
    const isDropAfter = favDropHint && isSamePath(favDropHint.path, fav.path) && favDropHint.after;
    return (
      <div
        key={fav.path}
        data-favorite-path={fav.path}
        data-drop-dir={fav.isFile ? undefined : fav.path}
        className="group flex items-center gap-1.5 px-2 py-1 rounded-[2px] hover:bg-[var(--tf-hover)]"
        style={{
          background: active ? "var(--tf-selected)" : undefined,
          color: "var(--tf-text)",
          boxShadow: isDropBefore
            ? "inset 0 2px 0 0 var(--tf-accent)"
            : isDropAfter
              ? "inset 0 -2px 0 0 var(--tf-accent)"
              : undefined,
        }}>
        <button title={fav.isFile ? `${fav.path}\n点击直接打开文件` : fav.path} className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer"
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

            const hitEl = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-favorite-path]");
            const hitPath = hitEl?.dataset.favoritePath;
            if (hitEl && hitPath && !isSamePath(hitPath, fav.path)) {
              const rect = hitEl.getBoundingClientRect();
              const after = e.clientY > rect.top + rect.height / 2;
              setFavDropHint({ path: hitPath, after });
              state.setDragHoverTarget(null);
            } else {
              setFavDropHint(null);
              const group = favoriteTarget(e.clientX,e.clientY);
              state.setDragHoverTarget(group === undefined ? null : {kind:"favorite", group});
            }
          }}
          onPointerUp={e => {
            if (!drag.current?.active) return;
            const hitEl = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-favorite-path]");
            const hitPath = hitEl?.dataset.favoritePath;
            const after = hitEl
              ? e.clientY > hitEl.getBoundingClientRect().top + hitEl.getBoundingClientRect().height / 2
              : false;
            const group = favoriteTarget(e.clientX, e.clientY);
            setFavDropHint(null);
            useStore.getState().endPointerDrag();
            if (hitPath && !isSamePath(hitPath, fav.path)) {
              useStore.getState().reorderFavorite(fav.path, hitPath, after);
            } else if (group !== undefined) {
              useStore.getState().addFavorites([fav.path], group);
            }
          }}
          onLostPointerCapture={() => {
            setFavDropHint(null);
            if (drag.current?.active) useStore.getState().endPointerDrag();
          }}
          onClick={e => {
            if (e.detail === 0 || !drag.current?.active) {
              if (fav.isFile) {
                api.openPath(fav.path).catch(err => showToast(String(err), "error"));
              } else {
                handleClick(fav.path, e);
              }
            }
            drag.current = null;
          }}>
          {renderFavoriteIcon(fav, pinColor)}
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

  const renderGroupNode = (node: GroupNode, depth = 0): React.ReactNode => {
    const total = countGroupItems(node);
    return (
      <div
        className="relative rounded-[2px] my-0.5"
        key={node.fullPath}
        data-favorite-group={node.fullPath}
        style={{
          paddingLeft: depth > 0 ? 10 : 0,
          ...targetStyle(node.fullPath),
        }}
      >
        <details open className="group/grp">
          <summary
            className="cursor-pointer truncate pl-1.5 pr-11 py-1 text-xs rounded-[2px] hover:bg-[var(--tf-hover)]"
            style={{ color: "var(--tf-muted)" }}
            title={node.fullPath}
            onDoubleClick={(e) => {
              e.preventDefault();
              editGroup(node.fullPath, total);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              editGroup(node.fullPath, total);
            }}
          >
            {node.name} · {total}
          </summary>
          {node.items.map(renderFavorite)}
          {node.children.map((child) => renderGroupNode(child, depth + 1))}
          {total === 0 && (
            <div
              className="pl-4 py-1 text-[11.5px]"
              style={{ color: "var(--tf-muted)", opacity: 0.75 }}
            >
              拖到此处加入分组
            </div>
          )}
        </details>
        <div className="absolute top-0 right-0.5 flex items-center opacity-0 group-hover/grp:opacity-100 hover:opacity-100 transition-opacity">
          <button
            type="button"
            title={`在「${node.name}」下新建子分组`}
            aria-label={`新建子分组：${node.fullPath}`}
            className="p-1 rounded-[2px] cursor-pointer hover:bg-[var(--tf-hover)]"
            style={{ color: "var(--tf-muted)" }}
            onClick={(e) => {
              e.stopPropagation();
              editGroup(null, 0, `${node.fullPath}/`);
            }}
          >
            <FolderPlus size={12} />
          </button>
          <button
            type="button"
            title="重命名或移动分组"
            aria-label={`重命名分组：${node.fullPath}`}
            className="p-1 rounded-[2px] cursor-pointer hover:bg-[var(--tf-hover)]"
            style={{ color: "var(--tf-muted)" }}
            onClick={(e) => {
              e.stopPropagation();
              editGroup(node.fullPath, total);
            }}
          >
            <Pencil size={12} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <aside
      className="relative shrink-0 px-1.5 py-2 flex flex-col gap-3 overflow-y-auto text-[13px] select-none"
      style={{
        width: `${sidebarWidth}px`,
        background: "var(--tf-surface)",
        borderRight: "1px solid var(--tf-border)",
      }}
    >
      {/* Right-edge resize handle */}
      <div
        onMouseDown={startSidebarResize}
        title="拖动调整侧栏宽度（双击恢复默认）"
        onDoubleClick={() => {
          setSidebarWidth(200);
          updateSettings({ sidebarWidth: 200 });
        }}
        className="absolute top-0 right-0 w-1.5 h-full cursor-col-resize z-20 hover:bg-[var(--tf-accent)]/50 transition-colors"
      />
      {/* Quick access */}
      <div>
        <div
          className="px-2 pb-1 text-[12px] font-semibold"
          style={{ color: "var(--tf-muted)" }}
        >
          快速访问
        </div>
        <div className="space-y-px">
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
                className="flex items-center gap-2 px-2 py-1 rounded-[2px] cursor-pointer hover:bg-[var(--tf-hover)]"
                style={{
                  background: active ? "var(--tf-selected)" : "transparent",
                  color: "var(--tf-text)",
                }}
              >
                <Icon size={15} className="shrink-0" style={{ color: "var(--tf-accent)" }} />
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
            className="flex items-center gap-2 px-2 py-1 rounded-[2px] cursor-pointer hover:bg-[var(--tf-hover)]"
            style={{
              background: isTrashActive ? "rgba(239,68,68,0.12)" : "transparent",
              color: isTrashActive ? "var(--tf-danger)" : "var(--tf-text)",
              border: isTrashActive
                ? "1px dashed var(--tf-danger)"
                : "1px solid transparent",
            }}
          >
            <Trash2 size={15} className="shrink-0 opacity-85" />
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
        {!favorites.length && !groups.length && <div className="px-2 py-1 text-xs" style={{color:"var(--tf-muted)"}}>拖入文件或文件夹即可收藏</div>}
        {favorites.filter(f => !f.group).map(renderFavorite)}
        {groupTree.map((node) => renderGroupNode(node, 0))}
        {groupEdit && <ModalShell title={groupEdit.name === null ? "新建分组" : "重命名 / 移动分组"} onClose={() => !saving && setGroupEdit(null)}>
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
            {groupEdit.name !== null && <p className="break-all">「{groupEdit.name}」及其子分组中的 {groupEdit.count} 个收藏将一起更新。</p>}
            <label className="block">分组路径（用 <code>/</code> 分隔多级）
              <input className="tf-field" autoFocus required disabled={saving} placeholder="例如：工作/账号信息"
                value={groupEdit.draft} onFocus={e => {
                  if (groupEdit.name !== null) e.target.select();
                }}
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
            <div>图标颜色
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
          className="px-2 pb-1 text-[12px] font-semibold"
          style={{ color: "var(--tf-muted)" }}
        >
          此电脑
        </div>
        <div className="space-y-px">
          {drives.map((d) => {
            const active = isSamePath(currentPath, d.path);
            const tip =
              d.totalBytes > 0
                ? `${d.label} (${d.letter})\n可用 ${formatBytes(d.freeBytes)} / 共 ${formatBytes(d.totalBytes)}`
                : `${d.label} (${d.letter})`;
            return (
              <div
                key={d.path}
                data-drop-dir={d.path}
                title={tip}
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
                className="flex items-center gap-2 px-2 py-1 rounded-[2px] cursor-pointer hover:bg-[var(--tf-hover)]"
                style={{
                  background: active ? "var(--tf-selected)" : "transparent",
                  color: "var(--tf-text)",
                }}
              >
                <HardDrive
                  size={15}
                  style={{ color: active ? "var(--tf-accent)" : "var(--tf-muted)" }}
                  className="shrink-0"
                />
                <span className="truncate font-normal">
                  {d.label} ({d.letter})
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
};
