import { create } from "zustand";
import type { OperationResult } from "./types";

type RecordItem = {
  id: number; time: number; label: string; path: string;
  succeeded: number; skipped: number; cancelled: boolean; errors: string[]; failures: number;
};
export const useActivity = create<{ history: RecordItem[] }>(() => ({ history: [] }));
let counter = 0;

export async function record<T extends OperationResult | string | number | void>(
  label: string, path: string, operation: Promise<T>
): Promise<T> {
  const save = (succeeded: number, errors: string[], skipped = 0, cancelled = false) => {
    const item = { id: ++counter, time: Date.now(), label, path, succeeded, skipped, cancelled,
      errors: errors.slice(0, 100), failures: errors.length };
    useActivity.setState(s => ({ history: [item, ...s.history].slice(0, 100) }));
  };
  try {
    const res = await operation;
    if (typeof res === "object") save(res.succeeded.length, res.errors, res.skipped.length, res.cancelled);
    else save(typeof res === "number" ? res : 1, []);
    return res;
  } catch (e) {
    save(0, [String(e)]);
    throw e;
  }
}
