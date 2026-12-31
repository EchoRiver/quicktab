import React, { useState } from "react";
import { ModalShell } from "./Modals";
import { api } from "../api";
import { useStore } from "../store";

const ATTR_OPTIONS = [
  { value: "keep", label: "保持不变" },
  { value: "set", label: "设为是" },
  { value: "clear", label: "设为否" },
] as const;

type AttrChoice = (typeof ATTR_OPTIONS)[number]["value"];

/** Batch attribute editor for read-only / hidden / system flags. */
export const BatchAttributesDialog: React.FC<{
  paths: string[];
  onClose: () => void;
  onDone: () => void;
}> = ({ paths, onClose, onDone }) => {
  const { showToast } = useStore();
  const [readonly, setReadonly] = useState<AttrChoice>("keep");
  const [hidden, setHidden] = useState<AttrChoice>("keep");
  const [system, setSystem] = useState<AttrChoice>("keep");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");

  const apply = async () => {
    if (busy) return;
    if (readonly === "keep" && hidden === "keep" && system === "keep") {
      setResult("请至少选择一项要修改的属性");
      return;
    }
    setBusy(true);
    setResult("");
    let ok = 0;
    const failures: string[] = [];
    for (const path of paths) {
      try {
        const d = await api.getEntryDetails(path);
        const nextReadonly = readonly === "keep" ? d.readonly : readonly === "set";
        const nextHidden = hidden === "keep" ? d.hidden : hidden === "set";
        const nextSystem = system === "keep" ? d.system : system === "set";
        await api.setEntryAttributes(path, nextReadonly, nextHidden, nextSystem);
        ok++;
      } catch (e) {
        failures.push(`${path.split(/[\\\\/]/).pop() || path}：${String(e)}`);
      }
    }
    setBusy(false);
    if (failures.length) {
      setResult(`成功 ${ok} 项，失败 ${failures.length} 项：${failures[0]}`);
      showToast(`已更新 ${ok} 项属性，失败 ${failures.length} 项`, "error");
    } else {
      showToast(`已更新 ${ok} 项属性`, "success");
      onDone();
      onClose();
    }
  };

  const select = (label: string, value: AttrChoice, set: (v: AttrChoice) => void) => (
    <label className="flex items-center justify-between gap-3 text-[14px]">
      <span>{label}</span>
      <select
        className="px-2 h-8 rounded-md outline-none text-[14px]"
        style={{ background: "var(--tf-chrome)", border: "1px solid var(--tf-border)", color: "var(--tf-text)" }}
        value={value}
        onChange={(e) => set(e.target.value as AttrChoice)}
        disabled={busy}
      >
        {ATTR_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  );

  return (
    <ModalShell title={`批量设置属性 · ${paths.length} 项`} onClose={() => !busy && onClose()}>
      <div className="space-y-3">
        <div
          className="max-h-24 overflow-y-auto rounded-md px-2.5 py-2 text-xs space-y-0.5"
          style={{ background: "var(--tf-chrome)", color: "var(--tf-muted)" }}
        >
          {paths.slice(0, 40).map((p) => (
            <div key={p} className="truncate" title={p}>{p}</div>
          ))}
          {paths.length > 40 && <div>…另有 {paths.length - 40} 项</div>}
        </div>
        <div className="space-y-2">
          {select("只读", readonly, setReadonly)}
          {select("隐藏", hidden, setHidden)}
          {select("系统", system, setSystem)}
        </div>
        {result && <p role="alert" className="text-xs break-all m-0" style={{ color: "var(--tf-danger)" }}>{result}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            className="px-3 h-8 rounded-md text-[14px] cursor-pointer hover:bg-[var(--tf-hover)]"
            style={{ color: "var(--tf-muted)" }}
            disabled={busy}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="button"
            className="px-3.5 h-8 rounded-md text-[14px] font-semibold cursor-pointer disabled:opacity-50"
            style={{ background: "var(--tf-accent)", color: "#fff" }}
            disabled={busy}
            onClick={() => void apply()}
          >
            {busy ? "应用中…" : "应用"}
          </button>
        </div>
      </div>
    </ModalShell>
  );
};
