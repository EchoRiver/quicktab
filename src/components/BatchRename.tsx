import React, { useMemo, useState } from "react";
import { api } from "../api";
import { initialRules, renamePlan } from "../renamePlan";
import { useStore } from "../store";
import type { FileEntry } from "../types";
import { ModalShell } from "./Modals";

interface Props {
  items: FileEntry[];
  all: FileEntry[];
  close: () => void;
  refresh: () => void;
}

export function BatchRename({ items, all, close, refresh }: Props) {
  const [rules, set] = useState(initialRules);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const rows = useMemo(() => renamePlan(items, all, rules), [items, all, rules]);
  const changes = rows.filter(r => r.name !== r.newName);
  const conflict = rows.find(r => r.error);
  const update = (patch: Partial<typeof rules>) => {
    set({ ...rules, ...patch });
    setPage(0);
    setMessage("");
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || conflict || !changes.length) return;
    setBusy(true);
    try {
      const res = await api.batchRename(changes.map(({path, newName}) => ({path, newName})));
      const { pushUndo, showToast } = useStore.getState();
      if (res.succeeded.length) pushUndo({ kind: "batchRename",
        entries: res.succeeded.map((from, i) => ({from, to: res.createdPaths[i]})).reverse() });
      showToast(`已重命名 ${res.succeeded.length} 项` + (res.errors.length ? `，失败 ${res.errors.length} 项，详见任务中心` : "，Ctrl+Z 可撤销"),
        res.errors.length ? "error" : "success");
      close();
      refresh();
    } catch (error) {
      setMessage(String(error));
      setBusy(false);
    }
  };
  const fields = { base: "统一主名（留空保留原名）", prefix: "前缀", find: "查找文本", replacement: "替换为", suffix: "后缀", start: "起始编号" };
  return <ModalShell title={`批量重命名 · ${items.length} 项`} onClose={() => !busy && close()}>
    <form onSubmit={submit}>
      <fieldset disabled={busy} className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          {(Object.keys(fields) as (keyof typeof fields)[]).map(key =>
            <label key={key}>{fields[key]}
              <input autoFocus={key === "base"} className="tf-field" type={key === "start" ? "number" : "text"}
                min={0} max={99999999} value={rules[key]}
                onChange={e => update({ [key]: key === "start" ? Number(e.target.value) : e.target.value })} />
            </label>)}
        </div>
        <div className="flex gap-3 items-center">
          <label><input type="checkbox" checked={rules.date} onChange={e => update({date:e.target.checked})}/> 当日日期</label>
          <label><input type="checkbox" checked={rules.numbered} onChange={e => update({numbered:e.target.checked})}/> 顺序编号</label>
          <select aria-label="编号位数" disabled={!rules.numbered} value={rules.digits} onChange={e => update({digits:Number(e.target.value)})}>
            {[1,2,3,4,5,6].map(n => <option key={n} value={n}>{n} 位</option>)}
          </select>
          <select aria-label="字母大小写" value={rules.caseMode} onChange={e => update({caseMode: e.target.value as typeof rules.caseMode})}>
            <option value="keep">保持大小写</option>
            <option value="lower">转为小写</option>
            <option value="upper">转为大写</option>
          </select>
        </div>
        <div className="flex items-center gap-3 text-xs" style={{ color: "var(--tf-muted)" }}>
          <label className="flex items-center gap-1 cursor-pointer">
            <input type="checkbox" checked={rules.regex} onChange={e => update({ regex: e.target.checked })} />
            查找文本按正则表达式（替换支持 $1、$2 分组）
          </label>
        </div>
        <div style={{color:"var(--tf-muted)"}}>按当前显示顺序编号，保留文件扩展名</div>
        <div className="max-h-40 overflow-auto">
          {rows.slice(page * 50, page * 50 + 50).map(r =>
            <div key={r.path} className="grid grid-cols-[1fr_auto_1fr] gap-2 py-1">
              <span className="truncate" title={r.name}>{r.name}</span>→
              <span className="truncate" title={r.newName} style={{color:r.error ? "var(--tf-danger)" : "var(--tf-accent)"}}>{r.error || r.newName}</span>
            </div>)}
        </div>
        {rows.length > 50 && <div className="flex justify-between">
          <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>上一页</button>
          {page + 1} / {Math.ceil(rows.length / 50)}
          <button type="button" disabled={(page + 1) * 50 >= rows.length} onClick={() => setPage(page + 1)}>下一页</button>
        </div>}
        {(message || conflict) && <p role="alert" className="break-all" style={{color:"var(--tf-danger)"}}>
          {message || `${conflict?.error} · ${conflict?.name} → ${conflict?.newName}`}
        </p>}
        <div className="flex items-center justify-end gap-4">
          <button type="button" onClick={close}>取消</button>
          <button className="tf-primary" disabled={!!conflict || !changes.length}>{busy ? "正在处理…" : `重命名 ${changes.length} 项`}</button>
        </div>
      </fieldset>
    </form>
  </ModalShell>;
}
