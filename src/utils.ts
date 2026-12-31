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

const TYPE_NAMES: Record<string, string> = {
  txt: "文本文档", log: "日志文件", md: "Markdown 文档", markdown: "Markdown 文档", mdx: "MDX 文档",
  pdf: "PDF 文档", doc: "Word 文档", docx: "Word 文档", xls: "Excel 工作表", xlsx: "Excel 工作表",
  ppt: "PowerPoint 演示文稿", pptx: "PowerPoint 演示文稿", csv: "CSV 表格", tsv: "TSV 表格",
  json: "JSON 文件", jsonc: "JSON 文件", xml: "XML 文档", yaml: "YAML 文件", yml: "YAML 文件",
  html: "HTML 文档", htm: "HTML 文档", css: "样式表", scss: "样式表", js: "JavaScript 文件",
  mjs: "JavaScript 文件", cjs: "JavaScript 文件", ts: "TypeScript 文件", tsx: "TypeScript 文件",
  jsx: "JavaScript 文件", py: "Python 文件", rs: "Rust 文件", go: "Go 文件", java: "Java 文件",
  c: "C 源文件", cpp: "C++ 源文件", h: "C 头文件", cs: "C# 文件", sql: "SQL 文件",
  png: "PNG 图片", jpg: "JPEG 图片", jpeg: "JPEG 图片", gif: "GIF 图片", webp: "WebP 图片",
  svg: "SVG 矢量图", bmp: "BMP 图片", ico: "图标文件", psd: "Photoshop 文件",
  mp4: "MP4 视频", webm: "WebM 视频", mov: "QuickTime 视频", mkv: "MKV 视频", avi: "AVI 视频",
  mp3: "MP3 音频", wav: "WAV 音频", ogg: "OGG 音频", m4a: "M4A 音频", flac: "FLAC 音频",
  zip: "压缩文件夹", rar: "RAR 压缩文件", "7z": "7-Zip 压缩文件", tar: "TAR 归档", gz: "GZ 压缩文件",
  exe: "应用程序", msi: "Windows 安装包", bat: "Windows 批处理文件", cmd: "Windows 命令脚本",
  ps1: "脚本文件", sh: "Shell 脚本", dll: "应用程序扩展", lnk: "快捷方式", ini: "配置设置",
  conf: "配置设置", cfg: "配置设置", env: "环境配置文件", ttf: "字体文件", otf: "字体文件",
  woff: "网页字体", woff2: "网页字体", iso: "光盘映像",
};

/** Human readable type name shown in the list "类型" column. */
export function describeFileType(ext: string, isDir: boolean): string {
  if (isDir) return "文件夹";
  const e = ext.toLowerCase();
  if (!e) return "文件";
  return TYPE_NAMES[e] ?? `${e.toUpperCase()} 文件`;
}

export function formatDateTime(ms: number): string {
  if (!ms) return "--";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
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
  | "archive"
  | "office"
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
  if (["zip", "jar", "epub"].includes(e)) return "archive";
  if (["docx", "xlsx", "pptx"].includes(e)) return "office";
  if (TEXT_EXTS.has(e) || e === "") return "text";
  return "none";
}

export function isArchiveExt(ext: string): boolean {
  return ["zip", "rar", "7z", "tar", "gz", "bz2", "xz"].includes(ext.toLowerCase());
}

const CODE_EXTS = new Set([
  "js", "mjs", "cjs", "ts", "tsx", "jsx", "py", "rs", "go", "java", "c", "cpp", "h", "hpp",
  "cs", "css", "scss", "sql", "sh", "bat", "cmd", "ps1", "json", "jsonc", "xml", "yaml", "yml",
  "toml", "astro", "vue", "svelte", "html", "htm",
]);

export function isCodeExt(ext: string): boolean {
  return CODE_EXTS.has(ext.toLowerCase());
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

export const THIS_PC = "此电脑";
