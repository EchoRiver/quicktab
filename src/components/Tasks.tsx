import { useActivity } from "../activity";
import { api } from "../api";
import type { TransferProgress } from "../types";
import { ModalShell } from "./Modals";
import { formatBytes } from "../utils";

export function Tasks({jobs,close}: {jobs:TransferProgress[];close:()=>void}) {
  const history = useActivity(s => s.history);
  return <ModalShell title="任务中心" onClose={close}>
    <div className="space-y-3">
      {jobs.map(job => <div key={job.jobId} className="rounded-lg p-3" style={{background:"var(--tf-chrome)"}}>
        <div className="flex justify-between">
          <strong>{job.isMove ? "移动" : "复制"} · {job.doneCount}/{job.totalCount}</strong>
          <button style={{color:"var(--tf-danger)"}} onClick={() => void api.cancelTransfer(job.jobId)}>取消任务</button>
        </div>
        <div className="truncate" title={job.currentFile}>{job.currentFile}</div>
        {job.totalBytes > 0 && <div>当前文件 {formatBytes(job.transferredBytes)} / {formatBytes(job.totalBytes)}</div>}
      </div>)}
      <div className="flex justify-between" style={{color:"var(--tf-muted)"}}>
        本次运行 · 最近 100 条操作
        <button disabled={!history.length} onClick={() => useActivity.setState({history:[]})}>清空记录</button>
      </div>
      {!history.length && <div className="py-6 text-center">暂无已结束的操作</div>}
      {history.map(item => <div key={item.id} className="space-y-1 pb-2" style={{borderBottom:"1px solid var(--tf-border)"}}>
        <div className="flex justify-between"><strong>{item.label}{item.cancelled ? " · 已取消" : ""}</strong>
          <time>{new Date(item.time).toLocaleTimeString()}</time></div>
        <div className="truncate" title={item.path}>{item.path}</div>
        <div style={{color:"var(--tf-muted)"}}>成功 {item.succeeded} 项 · 跳过 {item.skipped} 项</div>
        {!!item.failures && <details className="break-all" style={{color:"var(--tf-danger)"}}>
          <summary className="cursor-pointer">失败 {item.failures} 项{item.failures > 100 ? "（仅显示前 100 项）" : ""}</summary>
          {item.errors.map((error,i) => <p key={i}>{error}</p>)}
        </details>}
      </div>)}
    </div>
  </ModalShell>;
}
