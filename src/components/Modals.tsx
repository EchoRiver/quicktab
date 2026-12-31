import { createPortal } from "react-dom";
import React, { useEffect, useState } from "react";
import { Trash2, X } from "lucide-react";
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { getVersion } from "@tauri-apps/api/app";
import { useStore } from "../store";
import { api } from "../api";
import { confirmDialog } from "../dialogs";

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
                onClick={async () => {
                  const ok = await confirmDialog({
                    title: "切换工作区",
                    message: `切换到「${ws.name}」将用其保存的标签页与分屏布局替换当前界面。`,
                    detail: `包含 ${ws.leftTabs.length + (ws.splitEnabled ? ws.rightTabs.length : 0)} 个标签页${
                      ws.splitEnabled ? "，左右分屏" : ""
                    }`,
                    confirmLabel: "切换",
                  });
                  if (!ok) return;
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
                <button className="px-2" title="用当前标签和分屏更新快照" onClick={async e => {
                  e.stopPropagation();
                  const ok = await confirmDialog({
                    title: "更新工作区",
                    message: `用当前标签页与分屏布局覆盖「${ws.name}」？`,
                    confirmLabel: "更新",
                  });
                  if (ok) saveWorkspace(ws.name, ws.id);
                }}>更新</button>
                <button
                  onClick={async (e) => {
                    e.stopPropagation();
                    const ok = await confirmDialog({
                      title: "删除工作区",
                      message: `删除工作区「${ws.name}」？此操作不可撤销。`,
                      confirmLabel: "删除",
                      danger: true,
                    });
                    if (ok) deleteWorkspace(ws.id);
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
            <div className="font-semibold">关闭按钮隐藏到托盘</div>
            <div className="text-xs" style={{ color: "var(--tf-muted)" }}>
              关闭后继续驻留托盘；取消勾选则点击 × 直接退出程序
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.closeToTray !== false}
            onChange={(e) => {
              updateSettings({ closeToTray: e.target.checked });
              showToast(e.target.checked ? "关闭窗口将隐藏到托盘" : "关闭窗口将直接退出", "info");
            }}
            className="w-4 h-4 accent-[#3B82F6] cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="font-semibold">全局唤出热键 Alt + E</div>
            <div className="text-xs" style={{ color: "var(--tf-muted)" }}>
              在任意程序中唤出 / 隐藏窗口；关闭后不再占用该热键
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.globalHotkey !== false}
            onChange={async (e) => {
              const enabled = e.target.checked;
              try {
                await api.setGlobalHotkey(enabled);
                updateSettings({ globalHotkey: enabled });
                showToast(enabled ? "已启用 Alt+E 全局唤出" : "已停用 Alt+E 全局唤出", "success");
              } catch (err) {
                showToast(String(err), "error");
              }
            }}
            className="w-4 h-4 accent-[#3B82F6] cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="font-semibold">双击标签关闭</div>
            <div className="text-xs" style={{ color: "var(--tf-muted)" }}>
              关闭后双击标签不会关闭，仅通过 × 或中键关闭，避免切换标签时误触
            </div>
          </div>
          <input
            type="checkbox"
            checked={!!settings.doubleClickCloseTab}
            onChange={(e) => updateSettings({ doubleClickCloseTab: e.target.checked })}
            className="w-4 h-4 accent-[#3B82F6] cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="font-semibold">显示文件夹大小</div>
            <div className="text-xs" style={{ color: "var(--tf-muted)" }}>
              在列表 / 网格中按需递归统计文件夹体积（跳过云占位与链接，大目录会稍慢）
            </div>
          </div>
          <input
            type="checkbox"
            checked={!!settings.showFolderSizes}
            onChange={(e) => updateSettings({ showFolderSizes: e.target.checked })}
            className="w-4 h-4 accent-[#3B82F6] cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="font-semibold">单击打开项目</div>
            <div className="text-xs" style={{ color: "var(--tf-muted)" }}>
              关闭时为双击打开（默认）；开启后单击即打开文件或进入文件夹
            </div>
          </div>
          <input
            type="checkbox"
            checked={!!settings.singleClickOpen}
            onChange={(e) => updateSettings({ singleClickOpen: e.target.checked })}
            className="w-4 h-4 accent-[#3B82F6] cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="font-semibold">同步浏览（左右分屏）</div>
            <div className="text-xs" style={{ color: "var(--tf-muted)" }}>
              开启后，在一栏切换目录时另一栏自动跟随到同一目录
            </div>
          </div>
          <input
            type="checkbox"
            checked={!!settings.syncBrowse}
            onChange={(e) => updateSettings({ syncBrowse: e.target.checked })}
            className="w-4 h-4 accent-[#3B82F6] cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="font-semibold">启动目录</div>
            <div className="text-xs" style={{ color: "var(--tf-muted)" }}>
              没有上次会话时（首次启动或清除会话后）默认打开的文件夹，留空则使用桌面
            </div>
          </div>
          <input
            defaultValue={settings.startupPath || ""}
            placeholder="例如 D:\work"
            key={settings.startupPath || "empty"}
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (v !== (settings.startupPath || "")) updateSettings({ startupPath: v });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
            className="w-44 px-2 h-8 rounded-md outline-none text-[13px]"
            style={{ background: "var(--tf-chrome)", border: "1px solid var(--tf-border)", color: "var(--tf-text)" }}
          />
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="font-semibold">同名冲突默认处理</div>
            <div className="text-xs" style={{ color: "var(--tf-muted)" }}>
              复制 / 移动遇到同名项目时的默认行为
            </div>
          </div>
          <select
            value={settings.conflictDefault || "ask"}
            onChange={(e) =>
              updateSettings({
                conflictDefault: e.target.value as "ask" | "rename" | "overwrite" | "skip",
              })
            }
            className="px-2.5 py-1.5 rounded-md outline-none text-[13px]"
            style={{ background: "var(--tf-chrome)", border: "1px solid var(--tf-border)", color: "var(--tf-text)" }}
          >
            <option value="ask">每次询问（默认）</option>
            <option value="rename">保留两者（自动改名）</option>
            <option value="overwrite">覆盖并合并目录</option>
            <option value="skip">跳过同名项</option>
          </select>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="font-semibold">所有传输完成后</div>
            <div className="text-xs" style={{ color: "var(--tf-muted)" }}>
              任务全部结束后自动执行一次（执行后会自动恢复为“不操作”）
            </div>
          </div>
          <select
            value={settings.powerAction || "none"}
            onChange={async (e) => {
              const value = e.target.value as "none" | "sleep" | "shutdown";
              if (value !== "none") {
                const ok = await confirmDialog({
                  title: value === "shutdown" ? "完成后自动关机" : "完成后自动睡眠",
                  message: `确定在所有文件传输任务完成后自动${value === "shutdown" ? "关机" : "进入睡眠"}吗？`,
                  detail: "执行前应用会提示并等待约 1.5 秒；可在设置中随时改回“不操作”。",
                  confirmLabel: "确定",
                  danger: value === "shutdown",
                });
                if (!ok) return;
              }
              updateSettings({ powerAction: value });
            }}
            className="px-2.5 py-1.5 rounded-md outline-none text-[13px]"
            style={{ background: "var(--tf-chrome)", border: "1px solid var(--tf-border)", color: "var(--tf-text)" }}
          >
            <option value="none">不操作</option>
            <option value="sleep">睡眠</option>
            <option value="shutdown">关机</option>
          </select>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="font-semibold">列表显示的列</div>
            <div className="text-xs" style={{ color: "var(--tf-muted)" }}>
              取消勾选可隐藏对应列；列宽可在列表表头拖动边缘调整
            </div>
          </div>
          <div className="flex items-center gap-3 text-[13px]">
            {([
              ["type", "类型"],
              ["modified", "修改日期"],
              ["size", "大小"],
            ] as const).map(([key, label]) => (
              <label key={key} className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.visibleColumns?.[key] !== false}
                  onChange={(e) =>
                    updateSettings({
                      visibleColumns: {
                        type: settings.visibleColumns?.type !== false,
                        modified: settings.visibleColumns?.modified !== false,
                        size: settings.visibleColumns?.size !== false,
                        [key]: e.target.checked,
                      },
                    })
                  }
                  className="accent-[#3B82F6]"
                />
                {label}
              </label>
            ))}
            <button
              type="button"
              className="text-xs cursor-pointer hover:underline"
              style={{ color: "var(--tf-accent)" }}
              onClick={() => updateSettings({ columnWidths: { type: 132, modified: 150, size: 88 } })}
            >
              重置列宽
            </button>
          </div>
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
