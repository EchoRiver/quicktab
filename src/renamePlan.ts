import type { FileEntry } from "./types";

export const initialRules = {
  prefix: "", suffix: "", find: "", replacement: "", base: "",
  numbered: false, start: 1, digits: 3, date: false,
};

export function renamePlan(items: FileEntry[], all: FileEntry[], rules: typeof initialRules) {
  const occupied = new Set(all.map(x => x.name.toLowerCase()));
  const used = new Set<string>();
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, "0")).join("");
  return items.map(({name, isDir, path}, index) => {
    const dot = isDir ? -1 : name.lastIndexOf(".");
    const ext = dot > 0 ? name.slice(dot) : "";
    const stem = rules.base || name.slice(0, name.length - ext.length);
    const body = rules.find ? stem.split(rules.find).join(rules.replacement) : stem;
    const number = rules.numbered ? String(rules.start + index).padStart(Math.min(rules.digits, 8), "0") : "";
    const newName = rules.prefix + (rules.date ? date + "_" : "") + body + rules.suffix + number + ext;
    const key = newName.toLowerCase();
    const invalid = !newName.trim() || newName.length > 255 || /[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(newName)
      || /^(con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i.test(newName);
    const error = invalid ? "名称无效" : used.has(key) ? "名称重复" :
      key !== name.toLowerCase() && occupied.has(key) ? "名称已占用" : "";
    used.add(key);
    return { name, newName, path, error };
  });
}
