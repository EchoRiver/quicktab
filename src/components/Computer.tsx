import React, { useEffect, useState } from "react";
import { Box, ChevronRight, Download, FileText, Film, HardDrive, Image, Monitor, Music } from "lucide-react";
import { shellImage } from "./Thumbnail";
import { formatBytes, matchesFilter } from "../utils";
import type { DriveInfo, KnownFolders, PaneId } from "../types";
import { useStore } from "../store";

export interface ComputerData {
  knownFolders: KnownFolders | null;
  drives: DriveInfo[];
  refresh: () => void;
}
export const ComputerContext = React.createContext<ComputerData>({knownFolders:null, drives:[], refresh:()=>{}});
const folderTypes = [
  ["objects","3D 对象", Box], ["videos","视频", Film], ["pictures","图片", Image],
  ["documents","文档", FileText], ["downloads","下载", Download],
  ["music","音乐", Music], ["desktop","桌面", Monitor]
] as const;

export function computerItems(data: ComputerData, filter = "") {
  const folders = folderTypes.flatMap(([key,label,Icon]) => {
    const path = data.knownFolders?.[key];
    return path && matchesFilter(label,filter) ? [{path,label,Icon}] : [];
  });
  const drives = data.drives.filter(d => matchesFilter(d.label + " (" + d.letter + ")",filter));
  return {folders,drives};
}

const cache = new Map<string,Promise<string>>();
export function ShellIcon({path, size=16, drive=false, Icon=HardDrive}:{
  path:string; size?:number; drive?:boolean; Icon?:typeof HardDrive;
}) {
  const [url,setUrl] = useState("");
  useEffect(() => {
    let active=true;
    const key=size+":"+path;
    if (!cache.has(key)) {
      if (cache.size >= 100) cache.delete(cache.keys().next().value!);
      cache.set(key, shellImage(path,size,true).catch(() => ""));
    }
    void cache.get(key)!.then(value=>{ if(active) setUrl(value); });
    return () => {active=false;};
  },[path,size]);
  if (url) return <img width={size} height={size} className="shrink-0" draggable={false} src={url} alt=""/>;
  if (size===16) return <Icon size={16} color={drive ? "#71777b" : "#1683ce"} className="shrink-0"/>;
  return <span className={drive ? "drive-picture" : "folder-picture"}>{!drive && <Icon size={27}/>}</span>;
}

export function Computer({pane, filter}: {pane:PaneId;filter:string}) {
  const {folders,drives}=computerItems(React.useContext(ComputerContext),filter);
  const {navigate,addTab,dragHoverTarget}=useStore();
  const list = useStore(s=>s.settings.computerView==="list");
  const [selected,select]=useState("");
  function moveFocus(e: React.KeyboardEvent<HTMLButtonElement>) {
    if (!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End"].includes(e.key)) return;
    const paneRoot = e.currentTarget.closest(".computer");
    if (!paneRoot) return;
    const items = Array.from(paneRoot.querySelectorAll<HTMLButtonElement>("details[open] .pc-item"));
    const index = items.indexOf(e.currentTarget);
    if (index < 0) return;
    e.preventDefault();
    let next = index;
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = items.length - 1;
    if (e.key === "ArrowLeft") next--;
    if (e.key === "ArrowRight") next++;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const step = e.key === "ArrowUp" ? -1 : 1;
      const {offsetTop,offsetLeft} = e.currentTarget;
      for (let i = index + step; items[i]; i += step) {
        if (items[i].offsetTop === offsetTop) continue;
        if (next !== index && items[i].offsetTop !== items[next].offsetTop) break;
        if (next === index || Math.abs(items[i].offsetLeft-offsetLeft) < Math.abs(items[next].offsetLeft-offsetLeft)) next = i;
      }
    }
    if (items[next]) {
      items[next].focus();
      select(items[next].dataset.dropDir || "");
    }
  }
  const tile=(path:string,name:string,icon:React.ReactNode,drive?:DriveInfo)=>{
    const used = drive?.totalBytes ? Math.min(100,Math.max(0,100*(1-drive.freeBytes/drive.totalBytes))) : 0;
    const open=(newTab:boolean)=>newTab ? addTab(path,pane,true) : navigate(path,pane);
    return <button key={path} type="button" data-drop-dir={path} title={path}
      className="pc-item" aria-pressed={selected===path || (dragHoverTarget?.kind==="dir" && dragHoverTarget.path===path)}
      onClick={e=>{ e.stopPropagation();select(path); if(e.ctrlKey) open(true); }}
      onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();open(e.ctrlKey);} else moveFocus(e);}}
      onDoubleClick={e=>{ e.stopPropagation(); if(!e.ctrlKey) open(false); }}>
      {icon}<span className="pc-info"><span className="truncate">{name}</span>
      {drive && drive.totalBytes>0 && <>
        <span className="capacity"><span style={{width:used+"%",background:used>90?"#dc2424":"#21a9df"}}/></span>
        <span className="truncate">{formatBytes(drive.freeBytes)} 可用，共 {formatBytes(drive.totalBytes)}</span>
      </>}</span>
    </button>;
  };
  return <div className={list ? "computer pc-list" : "computer"} onClick={()=>select("")}>
    {!!folders.length && <details open>
      <summary><ChevronRight/>文件夹 ({folders.length})</summary>
      <div className="pc-grid">{folders.map(f=>tile(f.path,f.label,<ShellIcon path={f.path} Icon={f.Icon} size={list?16:48}/>))}</div>
    </details>}
    {!!drives.length && <details open>
      <summary><ChevronRight/>设备和驱动器 ({drives.length})</summary>
      <div className="pc-grid">{drives.map(d=>tile(d.path,d.label+" ("+d.letter+")",<ShellIcon path={d.path} size={list?16:48} drive/>,d))}</div>
    </details>}
    {!folders.length && !drives.length && <p className="p-4">{filter ? "没有匹配的项目" : "未找到可用的文件夹或驱动器"}</p>}
  </div>;
}
