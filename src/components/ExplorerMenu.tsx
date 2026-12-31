import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, HelpCircle, Check } from "lucide-react";
import { useStore } from "../store";
import { api } from "../api";
import { THIS_PC } from "../utils";

type Action = [string, () => void, boolean?];
export function ExplorerMenu({settingsPanel, tasks, workspaces, palette, recycle}: {
  settingsPanel:()=>void; tasks:()=>void; workspaces:()=>void; palette:()=>void; recycle:()=>void;
}) {
  const {getActiveTab,activePane,settings,updateSettings,navigate,addTab,splitEnabled,toggleSplit,reopenClosedTab}=useStore();
  const tab=getActiveTab(activePane);
  const home=tab.path===THIS_PC;
  const [menu,setMenu]=useState("");
  const [expanded,setExpanded]=useState(false);
  const ref=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const away=(e:MouseEvent)=>{if(!ref.current?.contains(e.target as Node))setMenu("");};
    const key=(e:KeyboardEvent)=>{if(e.key==="Escape")setMenu("");};
    document.addEventListener("mousedown",away);
    document.addEventListener("keydown",key);
    return ()=>{document.removeEventListener("mousedown",away);document.removeEventListener("keydown",key);};
  },[]);
  const command=(detail:string)=>window.dispatchEvent(new CustomEvent("explorer-action",{detail}));
  const main=home?"计算机":"主页";
  const sections:Record<string,Action[]>={
    文件:[["新建标签页",()=>addTab(tab.path,activePane,true)],["恢复关闭的标签",reopenClosedTab],["此电脑",()=>navigate(THIS_PC,activePane)],["回收站",recycle],["工作区",workspaces],["任务中心",tasks],["设置",settingsPanel]],
    [main]:home?[["刷新设备和驱动器",()=>command("refresh")],["打开系统资源管理器",()=>void api.openPath("shell:MyComputerFolder")],["搜索与命令",palette],["回收站",recycle]]:[
      ["新建文件夹",()=>command("folder")],["新建文本文档",()=>command("text")],["刷新",()=>command("refresh")],
      ["打开终端",()=>void api.openTerminal(tab.path,settings.defaultShell)],["查找重复文件",()=>window.dispatchEvent(new Event("qt-open-duplicates"))],["搜索与命令",palette]],
    查看:[["详细信息",()=>updateSettings(home ? {computerView:"list"} : {viewMode:"list"}),(home ? settings.computerView ?? "grid" : settings.viewMode)==="list"],
      ["大图标",()=>updateSettings(home ? {computerView:"grid"} : {viewMode:"grid"}),(home ? settings.computerView ?? "grid" : settings.viewMode)==="grid"],
      ["隐藏的项目",()=>updateSettings({showHidden:!settings.showHidden}),settings.showHidden],
      ["文件夹大小",()=>updateSettings({showFolderSizes:!settings.showFolderSizes}),!!settings.showFolderSizes],
      ["左右分屏",toggleSplit,splitEnabled],["浅色外观",()=>updateSettings({theme:"light"}),settings.theme==="light"],
      ["深色外观",()=>updateSettings({theme:"dark"}),settings.theme==="dark"]]
  };
  const actions=(name:string)=>sections[name]?.map(([label,run,checked])=>
    <button key={label} onClick={()=>{setMenu("");run();}}>{checked && <Check size={13}/>}{label}</button>);
  return <div className="explorer-menu" ref={ref}>
    <div className="menu-line">
      {Object.keys(sections).map(name=><div key={name} className="relative">
        <button aria-expanded={menu===name} className={name==="文件"?"file-menu":""}
          onClick={()=>setMenu(menu===name?"":name)}>{name}</button>
        {name===menu && <div role="menu" className="classic-dropdown">{actions(name)}</div>}
      </div>)}
      <div className="flex-1"/>
      <button title={expanded?"折叠功能区":"展开功能区"} onClick={()=>setExpanded(!expanded)}>
        {expanded?<ChevronUp size={14}/>:<ChevronDown size={14}/>}
      </button>
      <button title="快捷命令 (Ctrl+K)" onClick={palette}><HelpCircle size={16} fill="#0876bc" color="white"/></button>
    </div>
    {expanded && <div className="classic-ribbon">{actions(main)}{actions("查看")}</div>}
  </div>;
}
