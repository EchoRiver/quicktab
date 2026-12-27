import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FileImage } from "lucide-react";
import type { FileEntry } from "../types";

// Only small, rendered previews survive scrolling. Never persist private images.
const cache = new Map<string, string>();
const queue = new Set<() => Promise<void>>();
let running = 0;
function pump() {
  while (running < 3 && queue.size) {
    const next = queue.values().next().value!;
    queue.delete(next);
    running++;
    void next().finally(() => { running--; pump(); });
  }
}

async function render(entry: FileEntry) {
  const bytes = await invoke<ArrayBuffer>("thumbnail_source", { path: entry.path });
  const url = URL.createObjectURL(new Blob([bytes], {
    type: entry.extension === "svg" ? "image/svg+xml" : "image/" + (entry.extension === "jpg" ? "jpeg" : entry.extension),
  }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    const ratio = Math.min(1, 256 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/webp", 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function Thumbnail({ entry }: { entry: FileEntry }) {
  const key = [entry.path, entry.modifiedMs, entry.size].join("|");
  const [src, setSrc] = useState(cache.get(key));
  useEffect(() => {
    let active = true;
    const cached = cache.get(key);
    setSrc(cached);
    if (cached) {
      cache.delete(key);
      cache.set(key, cached);
      return;
    }
    if (entry.size > 16 * 1024 * 1024) return;
    const task = async () => {
      try {
        const value = await render(entry);
        cache.set(key, value);
        if (cache.size > 160) cache.delete(cache.keys().next().value!);
        if (active) setSrc(value);
      } catch { /* A missing, locked or unsupported image keeps its file icon. */ }
    };
    queue.add(task);
    pump();
    return () => { active = false; queue.delete(task); };
  }, [key]);
  return src ? <img src={src} alt={entry.name} className="w-full h-full object-cover" /> : <FileImage size={36} />;
}
