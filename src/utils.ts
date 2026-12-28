import { pinyin } from "pinyin-pro";

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return idx === 0 ? `${bytes} B` : `${val.toFixed(val >= 100 ? 0 : 1)} ${units[idx]}`;
}

export function formatDate(ms: number): string {
  if (!ms) return "--";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function getDirTitle(path: string): string {
  const cleaned = path.replace(/[\\/]+$/, "");
  if (!cleaned) return path;
  if (/^[A-Za-z]:$/.test(cleaned)) return `${cleaned}\\`;
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned;
}

export function getParentPath(path: string): string | null {
  const cleaned = path.replace(/[\\/]+$/, "");
  if (/^[A-Za-z]:$/.test(cleaned)) return null;
  const idx = Math.max(cleaned.lastIndexOf("\\"), cleaned.lastIndexOf("/"));
  if (idx <= 0) return null;
  const parent = cleaned.slice(0, idx);
  if (/^[A-Za-z]:$/.test(parent)) return `${parent}\\`;
  return parent;
}

export function splitPathSegments(path: string): { label: string; fullPath: string }[] {
  const cleaned = path.replace(/\//g, "\\").replace(/\\+$/, "");
  if (!cleaned) return [];
  const raw = cleaned.split("\\").filter(Boolean);
  const segments: { label: string; fullPath: string }[] = [];
  let acc = "";
  for (let i = 0; i < raw.length; i++) {
    const part = raw[i];
    if (i === 0 && /^[A-Za-z]:$/.test(part)) {
      acc = `${part}\\`;
      segments.push({ label: part, fullPath: acc });
    } else {
      acc = acc.endsWith("\\") ? `${acc}${part}` : `${acc}\\${part}`;
      segments.push({ label: part, fullPath: acc });
    }
  }
  return segments;
}

export function normalizeWinPath(path: string): string {
  const s = path.replace(/\//g, "\\").trim();
  if (/^[A-Za-z]:$/.test(s)) return `${s}\\`;
  return s;
}

export function isSamePath(a: string, b: string): boolean {
  return (
    normalizeWinPath(a).replace(/\\+$/, "").toLowerCase() ===
    normalizeWinPath(b).replace(/\\+$/, "").toLowerCase()
  );
}

export function toForwardSlash(path: string): string {
  return path.replace(/\\/g, "/");
}

export function stripExtension(name: string, isDir: boolean): string {
  if (isDir) return name;
  const idx = name.lastIndexOf(".");
  return idx > 0 ? name.slice(0, idx) : name;
}

export type PreviewKind =
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "markdown"
  | "json"
  | "csv"
  | "html"
  | "text"
  | "none";

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico"]);
const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "mkv", "avi"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "ogg", "m4a", "flac"]);
const TEXT_EXTS = new Set([
  "txt", "log", "json", "jsonc", "xml", "yaml", "yml", "ini", "toml", "csv", "tsv", "env",
  "js", "mjs", "cjs", "ts", "tsx", "jsx", "py", "rs", "go", "java", "c", "cpp",
  "h", "hpp", "cs", "html", "htm", "css", "scss", "sql", "sh", "bat", "ps1", "cmd",
  "astro", "vue", "svelte", "gitignore", "editorconfig", "conf", "cfg", "properties",
]);

export function getPreviewKind(ext: string, isDir: boolean): PreviewKind {
  if (isDir) return "none";
  const e = ext.toLowerCase();
  if (IMAGE_EXTS.has(e)) return "image";
  if (VIDEO_EXTS.has(e)) return "video";
  if (AUDIO_EXTS.has(e)) return "audio";
  if (e === "pdf") return "pdf";
  if (e === "md" || e === "markdown" || e === "mdx") return "markdown";
  if (e === "json" || e === "jsonc") return "json";
  if (e === "csv" || e === "tsv") return "csv";
  if (e === "html" || e === "htm") return "html";
  if (TEXT_EXTS.has(e) || e === "") return "text";
  return "none";
}

export function generateId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

const pinyinCache = new Map<string, { full: string; first: string }>();

/**
 * Matches filename against query using:
 * 1) direct case-insensitive substring
 * 2) Chinese pinyin initials (e.g. "wd" -> "文档")
 * 3) full Chinese pinyin without tones (e.g. "wendang" -> "文档")
 */
export function matchesFilter(name: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const lower = name.toLowerCase();
  if (lower.includes(q)) return true;

  // Only run pinyin conversion if query is ASCII letters/digits and name contains CJK
  if (/^[a-z0-9]+$/.test(q) && /[\u4e00-\u9fa5]/.test(name)) {
    let cached = pinyinCache.get(name);
    if (!cached) {
      const first = pinyin(name, { pattern: "first", toneType: "none" })
        .replace(/\s+/g, "")
        .toLowerCase();
      const full = pinyin(name, { toneType: "none" })
        .replace(/\s+/g, "")
        .toLowerCase();
      cached = { full, first };
      if (pinyinCache.size >= 30000) pinyinCache.delete(pinyinCache.keys().next().value!);
      pinyinCache.set(name, cached);
    }
    return cached.first.includes(q) || cached.full.includes(q);
  }
  return false;
}

// Empty string is the favorites root. Undefined means outside the favorites UI.
export function favoriteTarget(x: number, y: number) {
  return document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-favorite-group]")?.dataset.favoriteGroup;
}
