import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, Copy, FolderPlus, Layers } from "lucide-react";
import {
  useConfirmDialog,
  useConflictDialog,
} from "../dialogs";
import type { ConflictPolicy } from "../types";

/** Global hosts for the promise-based confirm & conflict dialogs. */
export const DialogHost: React.FC = () => {
  const confirm = useConfirmDialog((s) => s.pending);
  const settleConfirm = useConfirmDialog((s) => s.settle);
  const conflict = useConflictDialog((s) => s.pending);
  const settleConflict = useConflictDialog((s) => s.settle);

  useEffect(() => {
    if (!confirm && !conflict) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      if (conflict) settleConflict(null);
      else settleConfirm(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [confirm, conflict, settleConfirm, settleConflict]);

  return (
    <>
      {confirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={confirm.title}
          className="fixed inset-0 z-[95] flex items-center justify-center p-4"
          onClick={() => settleConfirm(false)}
        >
          <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.45)" }} />
          <div
            className="relative z-10 w-full max-w-[420px] rounded-xl overflow-hidden"
            style={{
              background: "var(--tf-elevated)",
              border: "1px solid var(--tf-border)",
              boxShadow: "var(--tf-shadow)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-center gap-2 px-4 py-3 text-[13.5px] font-semibold"
              style={{
                background: "var(--tf-chrome)",
                borderBottom: "1px solid var(--tf-border)",
              }}
            >
              {confirm.danger && (
                <AlertTriangle size={15} style={{ color: "var(--tf-danger)" }} />
              )}
              <span>{confirm.title}</span>
            </div>
            <div className="px-4 py-3.5 text-[13px] space-y-2">
              <p className="m-0 leading-relaxed">{confirm.message}</p>
              {confirm.detail && (
                <p
                  className="m-0 text-xs break-all leading-relaxed"
                  style={{ color: "var(--tf-muted)" }}
                >
                  {confirm.detail}
                </p>
              )}
            </div>
            <div
              className="flex items-center justify-end gap-2 px-4 py-3"
              style={{ borderTop: "1px solid var(--tf-border)" }}
            >
              <button
                type="button"
                className="px-3 h-8 rounded-md text-[13px] cursor-pointer hover:bg-[var(--tf-hover)]"
                style={{ color: "var(--tf-muted)" }}
                onClick={() => settleConfirm(false)}
              >
                {confirm.cancelLabel || "取消"}
              </button>
              <button
                type="button"
                autoFocus
                className="px-3 h-8 rounded-md text-[13px] font-semibold cursor-pointer"
                style={{
                  background: confirm.danger ? "var(--tf-danger)" : "var(--tf-accent)",
                  color: "#fff",
                }}
                onClick={() => settleConfirm(true)}
              >
                {confirm.confirmLabel || "确定"}
              </button>
            </div>
          </div>
        </div>
      )}
      {conflict && <ConflictDialogBody request={conflict} onSettle={settleConflict} />}
    </>
  );
};

const ConflictDialogBody: React.FC<{
  request: NonNullable<ReturnType<typeof useConflictDialog.getState>["pending"]>;
  onSettle: (policy: ConflictPolicy | null) => void;
}> = ({ request, onSettle }) => {
  const [choice, setChoice] = useState<"overwrite" | "skip" | "rename">("rename");
  const firstRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    firstRef.current?.focus();
  }, []);

  const dirs = request.conflicts.filter((c) => c.sourceIsDir && c.destIsDir);
  const files = request.conflicts.length - dirs.length;
  const conflicts = request.conflicts;

  const options: {
    value: "overwrite" | "skip" | "rename";
    title: string;
    desc: string;
    icon: React.ReactNode;
    danger?: boolean;
  }[] = [
    {
      value: "rename",
      title: "保留两者",
      desc: "保留目标中的原项目，新项目自动改名为“名称 (1)”后放入",
      icon: <FolderPlus size={16} />,
    },
    {
      value: "overwrite",
      title: dirs.length ? "覆盖 / 合并" : "覆盖目标",
      desc: dirs.length
        ? `${dirs.length} 个同名文件夹将与目标文件夹合并，${files} 个同名文件会被覆盖（不可撤销）`
        : `${files} 个同名文件将被源文件覆盖（不可撤销）`,
      icon: <Layers size={16} />,
      danger: true,
    },
    {
      value: "skip",
      title: "跳过同名项目",
      desc: "目标中已有的同名项目保持不动，仅复制/移动其余项目",
      icon: <Copy size={16} />,
    },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="目标中已存在同名项目"
      className="fixed inset-0 z-[95] flex items-center justify-center p-4"
      onClick={() => onSettle(null)}
    >
      <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.45)" }} />
      <div
        className="relative z-10 w-full max-w-[520px] rounded-xl overflow-hidden"
        style={{
          background: "var(--tf-elevated)",
          border: "1px solid var(--tf-border)",
          boxShadow: "var(--tf-shadow)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center gap-2 px-4 py-3 text-[13.5px] font-semibold"
          style={{ background: "var(--tf-chrome)", borderBottom: "1px solid var(--tf-border)" }}
        >
          <AlertTriangle size={15} style={{ color: "#d97706" }} />
          <span>
            目标中已存在 {conflicts.length} 个同名项目（{request.isMove ? "移动" : "复制"}到{" "}
            {request.destDir}）
          </span>
        </div>
        <div className="px-4 py-3 space-y-2">
          <div
            className="max-h-24 overflow-y-auto rounded-md px-2.5 py-2 text-xs space-y-1"
            style={{ background: "var(--tf-chrome)", color: "var(--tf-muted)" }}
          >
            {conflicts.slice(0, 30).map((c) => (
              <div key={c.source} className="truncate">
                {c.sourceIsDir ? "[文件夹] " : "[文件] "}
                {c.name}
                {c.sourceIsDir && c.destIsDir ? "（可合并）" : ""}
              </div>
            ))}
            {conflicts.length > 30 && <div>…另有 {conflicts.length - 30} 项</div>}
          </div>
          <div className="space-y-1.5" role="radiogroup" aria-label="冲突处理方式">
            {options.map((opt, i) => (
              <label
                key={opt.value}
                className="flex items-start gap-2.5 px-3 py-2 rounded-lg cursor-pointer"
                style={{
                  background: choice === opt.value ? "var(--tf-accent-soft)" : "transparent",
                  border: `1px solid ${choice === opt.value ? "var(--tf-accent)" : "var(--tf-border)"}`,
                }}
              >
                <input
                  ref={i === 0 ? firstRef : undefined}
                  type="radio"
                  name="conflict-policy"
                  className="mt-0.5 accent-[var(--tf-accent)]"
                  checked={choice === opt.value}
                  onChange={() => setChoice(opt.value)}
                />
                <span className="mt-0.5" style={{ color: opt.danger ? "var(--tf-danger)" : "var(--tf-accent)" }}>
                  {opt.icon}
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold">{opt.title}</span>
                  <span className="block text-xs leading-relaxed" style={{ color: "var(--tf-muted)" }}>
                    {opt.desc}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </div>
        <div
          className="flex items-center justify-end gap-2 px-4 py-3"
          style={{ borderTop: "1px solid var(--tf-border)" }}
        >
          <button
            type="button"
            className="px-3 h-8 rounded-md text-[13px] cursor-pointer hover:bg-[var(--tf-hover)]"
            style={{ color: "var(--tf-muted)" }}
            onClick={() => onSettle(null)}
          >
            取消
          </button>
          <button
            type="button"
            className="px-3.5 h-8 rounded-md text-[13px] font-semibold cursor-pointer"
            style={{
              background: choice === "overwrite" ? "var(--tf-danger)" : "var(--tf-accent)",
              color: "#fff",
            }}
            onClick={() => onSettle(choice)}
          >
            {choice === "rename" ? "保留两者" : choice === "overwrite" ? (dirs.length ? "覆盖并合并" : "覆盖") : "跳过同名项"}
          </button>
        </div>
      </div>
    </div>
  );
};
