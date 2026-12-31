import type { FileEntry } from "./types";

export const initialRules = {
  prefix: "", suffix: "", find: "", replacement: "", base: "",
  numbered: false, start: 1, digits: 3, date: false,
  caseMode: "keep" as "keep" | "lower" | "upper",
  regex: false,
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
    let regexError = "";
    let replaced = stem;
    if (rules.find) {
      if (rules.regex) {
        try {
          replaced = stem.replace(new RegExp(rules.find, "g"), rules.replacement);
        } catch {
          regexError = "正则表达式无效";
        }
      } else {
        replaced = stem.split(rules.find).join(rules.replacement);
      }
    }
    const body =
      rules.caseMode === "lower"
        ? replaced.toLowerCase()
        : rules.caseMode === "upper"
          ? replaced.toUpperCase()
          : replaced;
    const number = rules.numbered ? String(rules.start + index).padStart(Math.min(rules.digits, 8), "0") : "";
    const newName = rules.prefix + (rules.date ? date + "_" : "") + body + rules.suffix + number + ext;
    const key = newName.toLowerCase();
    const invalid = !newName.trim() || newName.length > 255 || /[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(newName)
      || /^(con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i.test(newName);
    const error = regexError || (invalid ? "名称无效" : used.has(key) ? "名称重复" :
      key !== name.toLowerCase() && occupied.has(key) ? "名称已占用" : "");
    used.add(key);
    return { name, newName, path, error };
  });
}
