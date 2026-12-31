import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FileImage } from "lucide-react";
import type { FileEntry } from "../types";

export const SHELL_THUMB_EXTS = [
  "mp4", "webm", "mov", "mkv", "avi", "m4v",
  "pdf", "docx", "xlsx", "pptx",
];

// Only small, rendered previews survive scrolling. Never persist private images.
const cache = new Map<string, string>();
const queue = new Set<() => Promise<void>>();
let running = 0;
function pump() {
  while (running < 3 && queue.size) {
    const next = queue.values().next().value!;
    queue.delete(next);
    running++;
    void next().finally(() => {
      running--;
      pump();
    });
  }
}

async function renderFromShell(entry: FileEntry): Promise<string> {
  return shellImage(entry.path, 256, false);
}

export async function shellImage(path: string, size: number, iconOnly: boolean) {
  const raw = await invoke<ArrayBuffer>("shell_thumbnail", { path, size, iconOnly });
  const bytes = new Uint8Array(raw);
  if (bytes.length < 8) throw new Error("bad thumbnail");
  const view = new DataView(raw);
  const width = view.getUint32(0, true);
  const height = view.getUint32(4, true);
  if (!width || !height || bytes.length < 8 + width * height * 4) throw new Error("bad thumbnail size");
  const pixels = new Uint8Array(raw, 8, width * height * 4);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(width, height);
  // Shell icons need transparency. GDI thumbnails can have unused alpha bytes.
  for (let i = 0; i < pixels.length; i += 4) {
    image.data[i] = pixels[i + 2];
    image.data[i + 1] = pixels[i + 1];
    image.data[i + 2] = pixels[i];
    image.data[i + 3] = iconOnly ? pixels[i + 3] : 255;
  }
  ctx.putImageData(image, 0, 0);
  return iconOnly ? canvas.toDataURL() : canvas.toDataURL("image/webp", 0.82);
}

async function render(entry: FileEntry) {
  if (SHELL_THUMB_EXTS.includes(entry.extension)) {
    return renderFromShell(entry);
  }
  const bytes = await invoke<ArrayBuffer>("thumbnail_source", { path: entry.path });
  const url = URL.createObjectURL(
    new Blob([bytes], {
      type:
        entry.extension === "svg"
          ? "image/svg+xml"
          : "image/" + (entry.extension === "jpg" ? "jpeg" : entry.extension),
    })
  );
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
    if (!SHELL_THUMB_EXTS.includes(entry.extension) && entry.size > 16 * 1024 * 1024) return;
    const task = async () => {
      try {
        const value = await render(entry);
        cache.set(key, value);
        if (cache.size > 160) cache.delete(cache.keys().next().value!);
        if (active) setSrc(value);
      } catch {
        /* A missing, locked or unsupported file keeps its file icon. */
      }
    };
    queue.add(task);
    pump();
    return () => {
      active = false;
      queue.delete(task);
    };
  }, [key]);
  return src ? (
    <img src={src} alt={entry.name} className="w-full h-full object-cover" />
  ) : (
    <FileImage size={36} />
  );
}
