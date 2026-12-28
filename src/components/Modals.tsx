import { createPortal } from "react-dom";
import React, { useEffect, useState } from "react";
import { Trash2, X } from "lucide-react";
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { getVersion } from "@tauri-apps/api/app";
import { useStore } from "../store";
import { api } from "../api";

interface ModalShellProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

export const ModalShell: React.FC<ModalShellProps> = ({ title, onClose, children }) => {
  React.useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [onClose]);
  return createPortal(
  <div
    role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[80] flex items-center justify-center p-4"
    onClick={onClose}
  >
    <div
      className="absolute inset-0"
      style={{ background: "rgba(0,0,0,0.42)" }}
    />
    <div
      className="relative z-10 w-full max-w-md rounded-xl"
      style={{
        background: "var(--tf-elevated)",
        border: "1px solid var(--tf-border)",
        boxShadow: "var(--tf-shadow)",
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="flex items-center justify-between px-4 py-2.5 text-[13px] font-semibold rounded-t-xl"
        style={{
          background: "var(--tf-chrome)",
          borderBottom: "1px solid var(--tf-border)",
        }}
      >
        <span>{title}</span>
        <button
          onClick={onClose}
          className="p-1 rounded hover:bg-[var(--tf-hover)] cursor-pointer"
          style={{ color: "var(--tf-muted)" }}
        >
          <X size={14} />
        </button>
      </div>
      <div className="p-4 text-[13px] rounded-b-xl max-h-[78vh] overflow-auto">{children}</div>
    </div>
  </div>, document.body);
};

export const WorkspacesModal: React.FC<{ onClose: () => void }> = ({
  onClose,
}) => {
  const { workspaces, saveWorkspace, applyWorkspace, deleteWorkspace } =
    useStore();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState("");
  const [draft, setDraft] = useState("");

  return (
    <ModalShell title="工作区管理" onClose={onClose}>
      <div className="space-y-4">
        <div className="flex gap-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="将当前 Tab 与分屏保存为新工作区..."
            onKeyDown={(e) => {
              if (e.key === "Enter" && name.trim()) {
                saveWorkspace(name);
                setName("");
              }
            }}
            className="flex-1 px-2.5 py-1.5 rounded-md outline-none"
            style={{
              background: "var(--tf-chrome)",
              border: "1px solid var(--tf-border)",
              color: "var(--tf-text)",
            }}
          />
          <button
            onClick={() => {
              saveWorkspace(name || `工作区 ${workspaces.length + 1}`);
              setName("");
            }}
            className="px-3 py-1.5 rounded-md font-semibold cursor-pointer"
            style={{ background: "var(--tf-accent)", color: "#fff" }}
          >
            保存
          </button>
        </div>

        <div className="space-y-1 max-h-60 overflow-y-auto">
          {workspaces.length === 0 ? (
            <div className="py-6 text-center" style={{ color: "var(--tf-muted)" }}>
              还没有保存的工作区
            </div>
          ) : (
            workspaces.map((ws) => (
              <div
                key={ws.id}
                className="tf-ctx-item flex items-center justify-between px-3 py-2 rounded-md cursor-pointer"
                onClick={() => {
                  applyWorkspace(ws);
                  onClose();
                }}
              >
                <div className="flex-1 min-w-0">
                  {editing === ws.id ? (
                    <form className="flex gap-2" onClick={e => e.stopPropagation()} onSubmit={e => {
                      e.preventDefault();
                      useStore.getState().renameWorkspace(ws.id, draft);
                      setEditing("");
                    }}>
                      <input className="min-w-0 w-full border rounded px-1" value={draft} autoFocus
                        onChange={e => setDraft(e.target.value)} />
                      <button className="shrink-0">确定</button>
                    </form>
                  ) : <div className="font-semibold truncate" title={ws.name}>{ws.name}</div>}
                  <div style={{ color: "var(--tf-muted)" }}>
                    {ws.leftTabs.length + (ws.splitEnabled ? ws.rightTabs.length : 0)} 个标签页{ws.viewMode === "grid" ? " · 网格" : ""}
                    {ws.splitEnabled ? " · 左右分屏" : ""}
                  </div>
                </div>
                <button className="px-2" onClick={e => {
                  e.stopPropagation();
                  setEditing(editing === ws.id ? "" : ws.id);
                  setDraft(ws.name);
                }}>{editing === ws.id ? "取消" : "改名"}</button>
                <button className="px-2" title="用当前标签和分屏更新快照" onClick={e => {
                  e.stopPropagation();
                  if (window.confirm(`用当前布局更新「${ws.name}」？`)) saveWorkspace(ws.name, ws.id);
                }}>更新</button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    if (window.confirm(`删除工作区「${ws.name}」？`)) deleteWorkspace(ws.id);
                  }}
                  className="p-1 rounded hover:bg-[var(--tf-hover)] cursor-pointer"
                  style={{ color: "var(--tf-danger)" }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </ModalShell>
  );
};

export const SettingsModal: React.FC<{ onClose: () => void }> = ({
  onClose,
}) => {
  const { settings, updateSettings, showToast } = useStore();
  const [autostart, setAutostart] = useState(false);
  const [appVersion, setAppVersion] = useState("");
  const [updateState, setUpdateState] = useState<
    "idle" | "checking" | "downloading" | "latest"
  >("idle");

  useEffect(() => {
    api.getAutostart().then(setAutostart).catch(() => setAutostart(false));
    getVersion().then(setAppVersion).catch(() => {});
  }, []);

  const handleCheckUpdate = async () => {
    if (updateState === "checking" || updateState === "downloading") return;
    setUpdateState("checking");
    try {
      const update = await check();
      if (!update) {
        setUpdateState("latest");
        showToast("当前已是最新版本", "success");
        return;
      }
      setUpdateState("downloading");
      showToast(`发现新版本 v${update.version}，正在下载更新...`, "info");
      await update.downloadAndInstall();
      showToast("更新下载完成，即将重启...", "success");
      await relaunch();
    } catch (e) {
      setUpdateState("idle");
      showToast(`检查更新失败：${String(e)}`, "error");
    }
  };

  const handleToggleAutostart = async (checked: boolean) => {
    try {
      const enabled = await api.setAutostart(checked, settings.startMinimized);
      setAutostart(enabled);
      showToast(enabled ? "已开启开机自启" : "已关闭开机自启", "success");
    } catch (e) {
      showToast(`设置开机自启失败：${String(e)}`, "error");
    }
  };

  const handleToggleStartMinimized = async (checked: boolean) => {
    updateSettings({ startMinimized: checked });
    if (autostart) {
      try {
        await api.setAutostart(true, checked);
      } catch (e) {
        showToast(`更新启动参数失败：${String(e)}`, "error");
      }
    }
  };

  return (
    <ModalShell title="设置" onClose={onClose}>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="font-semibold">外观主题</div>
            <div className="text-xs" style={{ color: "var(--tf-muted)" }}>
              冷灰分层 + 克制蓝
            </div>
          </div>
          <select
            value={settings.theme}
            onChange={(e) =>
              updateSettings({
                theme: e.target.value as "system" | "dark" | "light",
              })
            }
            className="px-2.5 py-1.5 rounded-md outline-none text-[13px]"
            style={{
              background: "var(--tf-chrome)",
              border: "1px solid var(--tf-border)",
              color: "var(--tf-text)",
            }}
          >
            <option value="dark">深色模式</option>
            <option value="light">浅色模式</option>
            <option value="system">跟随系统</option>
          </select>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="font-semibold">默认终端（Alt+T）</div>
            <div className="text-xs" style={{ color: "var(--tf-muted)" }}>
              在当前目录快速启动
            </div>
          </div>
          <select
            value={settings.defaultShell}
            onChange={(e) =>
              updateSettings({
                defaultShell: e.target.value as "cmd" | "powershell" | "wt",
              })
            }
            className="px-2.5 py-1.5 rounded-md outline-none text-[13px]"
            style={{
              background: "var(--tf-chrome)",
              border: "1px solid var(--tf-border)",
              color: "var(--tf-text)",
            }}
          >
            <option value="cmd">CMD (默认)</option>
            <option value="powershell">PowerShell</option>
            <option value="wt">Windows Terminal (wt)</option>
          </select>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="font-semibold">显示隐藏文件</div>
            <div className="text-xs" style={{ color: "var(--tf-muted)" }}>
              显示 Windows 隐藏与系统属性项
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.showHidden}
            onChange={(e) => updateSettings({ showHidden: e.target.checked })}
            className="w-4 h-4 accent-[#3B82F6] cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="font-semibold">开机自启</div>
            <div className="text-xs" style={{ color: "var(--tf-muted)" }}>
              登录 Windows 后自动运行（无需管理员权限）
            </div>
          </div>
          <input
            type="checkbox"
            checked={autostart}
            onChange={(e) => void handleToggleAutostart(e.target.checked)}
            className="w-4 h-4 accent-[#3B82F6] cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="font-semibold">开机时隐藏到托盘</div>
            <div className="text-xs" style={{ color: "var(--tf-muted)" }}>
              仅开机自启时静默常驻托盘，手动双击照常打开窗口
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.startMinimized}
            onChange={(e) => void handleToggleStartMinimized(e.target.checked)}
            className="w-4 h-4 accent-[#3B82F6] cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="font-semibold flex items-center gap-2">
              <span>软件更新</span>
              {appVersion && (
                <span
                  className="text-xs font-normal px-1.5 py-0.5 rounded tabular"
                  style={{
                    background: "var(--tf-chrome)",
                    border: "1px solid var(--tf-border)",
                    color: "var(--tf-muted)",
                  }}
                >
                  v{appVersion}
                </span>
              )}
            </div>
            <div className="text-xs" style={{ color: "var(--tf-muted)" }}>
              从 GitHub Releases 自动检测并覆盖升级
            </div>
          </div>
          <button
            onClick={() => void handleCheckUpdate()}
            disabled={updateState === "checking" || updateState === "downloading"}
            className="px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer disabled:opacity-60 shrink-0"
            style={{
              background: "var(--tf-chrome)",
              border: "1px solid var(--tf-border)",
              color: "var(--tf-text)",
            }}
          >
            {updateState === "checking"
              ? "检查中..."
              : updateState === "downloading"
                ? "下载安装中..."
                : updateState === "latest"
                  ? "已是最新"
                  : "检查更新"}
          </button>
        </div>

        <div
          className="pt-3 flex items-center justify-between gap-3"
          style={{ borderTop: "1px solid var(--tf-border)" }}
        >
          <span className="text-xs" style={{ color: "var(--tf-muted)" }}>
            Alt + E 唤出/隐藏 · Ctrl + M 最小化
          </span>
          <button
            onClick={() => void api.quitApp()}
            className="px-3 py-1.5 rounded-md cursor-pointer"
            style={{
              color: "var(--tf-danger)",
              border: "1px solid var(--tf-danger)",
            }}
          >
            彻底退出
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

export const InputPromptModal: React.FC<{
  title: string;
  placeholder?: string;
  defaultValue?: string;
  onConfirm: (val: string) => void;
  onClose: () => void;
}> = ({ title, placeholder, defaultValue = "", onConfirm, onClose }) => {
  const [val, setVal] = useState(defaultValue);

  return (
    <ModalShell title={title} onClose={onClose}>
      <div className="space-y-3">
        <input
          autoFocus
          value={val}
          onChange={(e) => setVal(e.target.value)}
          placeholder={placeholder}
          onKeyDown={(e) => {
            if (e.key === "Enter" && val.trim()) {
              onConfirm(val.trim());
              onClose();
            } else if (e.key === "Escape") {
              onClose();
            }
          }}
          className="w-full px-3 py-2 rounded-md outline-none"
          style={{
            background: "var(--tf-chrome)",
            border: "1px solid var(--tf-border)",
            color: "var(--tf-text)",
          }}
        />
        <div className="flex justify-end gap-2">
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded-md cursor-pointer hover:bg-[var(--tf-hover)]"
            style={{ color: "var(--tf-muted)" }}
          >
            取消
          </button>
          <button
            onClick={() => {
              if (val.trim()) {
                onConfirm(val.trim());
                onClose();
              }
            }}
            className="px-3 py-1.5 rounded-md font-semibold cursor-pointer"
            style={{ background: "var(--tf-accent)", color: "#fff" }}
          >
            确定
          </button>
        </div>
      </div>
    </ModalShell>
  );
};
