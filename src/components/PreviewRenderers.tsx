import React, { useMemo, useState } from "react";
import { Check, Copy } from "lucide-react";

const MONO_FONT =
  '"Cascadia Code", "JetBrains Mono", Consolas, "Microsoft YaHei UI", monospace';

/* ======================== Inline Markdown ======================== */

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const pattern =
    /(`[^`]+`)|(\*\*[^*]+\*\*)|(~~[^~]+~~)|(\*[^*\s][^*]*\*)|(\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const k = `${keyPrefix}-${idx++}`;

    if (match[1]) {
      nodes.push(
        <code
          key={k}
          className="px-1.5 py-0.5 rounded text-[12.5px]"
          style={{
            background: "var(--tf-chrome)",
            border: "1px solid var(--tf-border)",
            color: "var(--tf-accent)",
            fontFamily: MONO_FONT,
          }}
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (match[2]) {
      nodes.push(
        <strong key={k} className="font-semibold">
          {renderInline(token.slice(2, -2), k)}
        </strong>
      );
    } else if (match[3]) {
      nodes.push(
        <del key={k} style={{ color: "var(--tf-muted)" }}>
          {token.slice(2, -2)}
        </del>
      );
    } else if (match[4]) {
      nodes.push(<em key={k}>{token.slice(1, -1)}</em>);
    } else if (match[5]) {
      const m = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (m) {
        const [, label, href] = m;
        nodes.push(
          <a
            key={k}
            href={/^https?:\/\//i.test(href) ? href : undefined}
            target="_blank"
            rel="noreferrer"
            title={href}
            className="underline underline-offset-2"
            style={{ color: "var(--tf-accent)" }}
            onClick={(e) => {
              if (!/^https?:\/\//i.test(href)) e.preventDefault();
            }}
          >
            {label}
          </a>
        );
      } else {
        nodes.push(token);
      }
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

const CodeBlock: React.FC<{ code: string; lang: string }> = ({ code, lang }) => {
  const [copied, setCopied] = useState(false);
  const timerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = () => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1400);
    });
  };

  return (
    <div
      className="my-3 rounded-lg"
      style={{
        background: "var(--tf-chrome)",
        border: "1px solid var(--tf-border)",
      }}
    >
      <div
        className="flex items-center justify-between px-3 py-1.5 text-xs"
        style={{
          borderBottom: "1px solid var(--tf-border)",
          color: "var(--tf-muted)",
        }}
      >
        <span style={{ fontFamily: MONO_FONT }}>{lang || "code"}</span>
        <button
          onClick={handleCopy}
          className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[var(--tf-hover)] cursor-pointer"
          style={{ color: copied ? "var(--tf-success)" : "var(--tf-muted)" }}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          <span>{copied ? "已复制" : "复制"}</span>
        </button>
      </div>
      <pre
        className="p-3.5 m-0 overflow-x-auto text-[13px] leading-[1.6]"
        style={{ color: "var(--tf-text)", fontFamily: MONO_FONT }}
      >
        {code}
      </pre>
    </div>
  );
};

/* ======================== Markdown Renderer ======================== */

export const MarkdownRenderer: React.FC<{ content: string }> = ({ content }) => {
  const blocks = useMemo(() => {
    const lines = content.replace(/\r\n/g, "\n").split("\n");
    const out: React.ReactNode[] = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // Fenced code block
      const fenceMatch = line.match(/^```(\w*)/);
      if (fenceMatch) {
        const lang = fenceMatch[1] || "";
        const codeLines: string[] = [];
        i++;
        while (i < lines.length && !lines[i].startsWith("```")) {
          codeLines.push(lines[i]);
          i++;
        }
        i++; // skip closing ```
        out.push(<CodeBlock key={`code-${i}`} code={codeLines.join("\n")} lang={lang} />);
        continue;
      }

      // Empty line
      if (!line.trim()) {
        i++;
        continue;
      }

      // Horizontal rule
      if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(line.trim())) {
        out.push(
          <hr
            key={`hr-${i}`}
            className="my-4 border-0"
            style={{ borderTop: "1px solid var(--tf-border)" }}
          />
        );
        i++;
        continue;
      }

      // Headings
      const headingMatch = line.match(/^(#{1,6})\s+(.*)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const text = headingMatch[2];
        const cls =
          level === 1
            ? "text-[20px] font-semibold mt-2 mb-3 pb-2"
            : level === 2
              ? "text-[17px] font-semibold mt-5 mb-2.5 pb-1.5"
              : level === 3
                ? "text-[15px] font-semibold mt-4 mb-2"
                : "text-[14px] font-semibold mt-3 mb-1.5";
        out.push(
          <div
            key={`h-${i}`}
            className={cls}
            style={{
              color: "var(--tf-text)",
              borderBottom: level <= 2 ? "1px solid var(--tf-border)" : "none",
            }}
          >
            {renderInline(text, `h-${i}`)}
          </div>
        );
        i++;
        continue;
      }

      // Blockquote
      if (line.trimStart().startsWith(">")) {
        const quoteLines: string[] = [];
        while (i < lines.length && lines[i].trimStart().startsWith(">")) {
          quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
          i++;
        }
        out.push(
          <blockquote
            key={`bq-${i}`}
            className="my-3 pl-3.5 py-1.5 text-[13.5px] leading-[1.7] rounded-r"
            style={{
              borderLeft: "3px solid var(--tf-accent)",
              background: "var(--tf-chrome)",
              color: "var(--tf-muted)",
            }}
          >
            {quoteLines.map((ql, qi) => (
              <div key={qi}>{renderInline(ql, `bq-${i}-${qi}`)}</div>
            ))}
          </blockquote>
        );
        continue;
      }

      // GFM Table
      if (
        line.includes("|") &&
        i + 1 < lines.length &&
        /^\s*\|?[\s:-]+\|[\s|:-]+\|?\s*$/.test(lines[i + 1])
      ) {
        const splitRow = (r: string) =>
          r
            .trim()
            .replace(/^\||\|$/g, "")
            .split("|")
            .map((c) => c.trim());
        const headers = splitRow(line);
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
          rows.push(splitRow(lines[i]));
          i++;
        }
        out.push(
          <div
            key={`tbl-${i}`}
            className="my-3 overflow-x-auto rounded-lg"
            style={{ border: "1px solid var(--tf-border)" }}
          >
            <table className="w-full text-[13px] border-collapse">
              <thead>
                <tr style={{ background: "var(--tf-chrome)" }}>
                  {headers.map((h, hi) => (
                    <th
                      key={hi}
                      className="text-left px-3 py-2 font-semibold"
                      style={{ borderBottom: "1px solid var(--tf-border)" }}
                    >
                      {renderInline(h, `th-${i}-${hi}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, ri) => (
                  <tr
                    key={ri}
                    style={{
                      borderTop: ri > 0 ? "1px solid var(--tf-border)" : "none",
                    }}
                  >
                    {headers.map((_, ci) => (
                      <td key={ci} className="px-3 py-1.5 align-top">
                        {renderInline(r[ci] ?? "", `td-${i}-${ri}-${ci}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }

      // Unordered / task list
      if (/^\s*[-*+]\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
          i++;
        }
        out.push(
          <ul key={`ul-${i}`} className="my-2 pl-5 space-y-1.5 list-disc text-[13.5px] leading-[1.7]">
            {items.map((it, ii) => {
              const task = it.match(/^\[([ xX])\]\s+(.*)$/);
              if (task) {
                return (
                  <li key={ii} className="list-none -ml-5 flex items-start gap-2">
                    <input
                      type="checkbox"
                      checked={task[1].toLowerCase() === "x"}
                      readOnly
                      className="mt-1.5 accent-[#3B82F6]"
                    />
                    <span>{renderInline(task[2], `task-${i}-${ii}`)}</span>
                  </li>
                );
              }
              return <li key={ii}>{renderInline(it, `ul-${i}-${ii}`)}</li>;
            })}
          </ul>
        );
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
          i++;
        }
        out.push(
          <ol key={`ol-${i}`} className="my-2 pl-5 space-y-1.5 list-decimal text-[13.5px] leading-[1.7]">
            {items.map((it, ii) => (
              <li key={ii}>{renderInline(it, `ol-${i}-${ii}`)}</li>
            ))}
          </ol>
        );
        continue;
      }

      // Paragraph
      const pLines: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !lines[i].startsWith("```") &&
        !/^(#{1,6})\s+/.test(lines[i]) &&
        !/^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i]) &&
        !lines[i].trimStart().startsWith(">") &&
        !/^(\*{3,}|-{3,}|_{3,})\s*$/.test(lines[i].trim())
      ) {
        pLines.push(lines[i]);
        i++;
      }
      out.push(
        <p key={`p-${i}`} className="my-2 text-[13.5px] leading-[1.75]">
          {pLines.map((pl, pi) => (
            <React.Fragment key={pi}>
              {pi > 0 && <br />}
              {renderInline(pl, `p-${i}-${pi}`)}
            </React.Fragment>
          ))}
        </p>
      );
    }

    return out;
  }, [content]);

  return (
    <div
      className="px-6 py-5 rounded-lg"
      style={{
        background: "var(--tf-surface)",
        color: "var(--tf-text)",
      }}
    >
      {blocks}
    </div>
  );
};

/* ======================== JSON Renderer ======================== */

export const JsonRenderer: React.FC<{ content: string }> = ({ content }) => {
  const { formatted, error } = useMemo(() => {
    try {
      const parsed = JSON.parse(content);
      return { formatted: JSON.stringify(parsed, null, 2), error: null };
    } catch (e) {
      return { formatted: content, error: String(e) };
    }
  }, [content]);

  const highlightJsonLine = (line: string, lineIdx: number) => {
    const parts: React.ReactNode[] = [];
    const regex =
      /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
    let last = 0;
    let m: RegExpExecArray | null;
    let k = 0;
    while ((m = regex.exec(line)) !== null) {
      if (m.index > last) parts.push(line.slice(last, m.index));
      if (m[1]) {
        parts.push(
          <span
            key={`${lineIdx}-${k++}`}
            style={{ color: m[2] ? "var(--tf-accent)" : "#16a34a" }}
          >
            {m[1]}
          </span>
        );
        if (m[2]) parts.push(m[2]);
      } else if (m[3]) {
        parts.push(
          <span key={`${lineIdx}-${k++}`} style={{ color: "#d97706" }}>
            {m[3]}
          </span>
        );
      } else if (m[4]) {
        parts.push(
          <span key={`${lineIdx}-${k++}`} style={{ color: "#9333ea" }}>
            {m[4]}
          </span>
        );
      }
      last = regex.lastIndex;
    }
    if (last < line.length) parts.push(line.slice(last));
    return parts;
  };

  const lines = formatted.split("\n");

  return (
    <div className="space-y-2">
      {error && (
        <div
          className="px-3 py-1.5 rounded text-xs"
          style={{
            background: "rgba(217,119,6,0.12)",
            color: "#d97706",
            border: "1px solid rgba(217,119,6,0.28)",
          }}
        >
          JSON 解析失败，已回退原文：{error}
        </div>
      )}
      <div
        className="rounded-lg p-3.5 overflow-x-auto text-[13px] leading-[1.6]"
        style={{
          background: "var(--tf-chrome)",
          border: "1px solid var(--tf-border)",
          fontFamily: MONO_FONT,
        }}
      >
        {lines.map((ln, idx) => (
          <div key={idx} className="flex">
            <span
              className="w-10 shrink-0 select-none text-right pr-3 tabular"
              style={{ color: "var(--tf-muted)", opacity: 0.65 }}
            >
              {idx + 1}
            </span>
            <span className="whitespace-pre">{highlightJsonLine(ln, idx)}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

/* ======================== CSV / TSV Renderer ======================== */

function parseDelimited(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

export const CsvRenderer: React.FC<{ content: string; isTsv: boolean }> = ({
  content,
  isTsv,
}) => {
  const MAX_ROWS = 400;
  const { headers, bodyRows, totalRows } = useMemo(() => {
    const all = parseDelimited(content, isTsv ? "\t" : ",");
    if (all.length === 0) return { headers: [], bodyRows: [], totalRows: 0 };
    return {
      headers: all[0],
      bodyRows: all.slice(1, MAX_ROWS + 1),
      totalRows: all.length - 1,
    };
  }, [content, isTsv]);

  if (headers.length === 0) {
    return (
      <div className="text-[13px] py-6 text-center" style={{ color: "var(--tf-muted)" }}>
        （空表格）
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {totalRows > MAX_ROWS && (
        <div
          className="px-3 py-1 rounded text-xs"
          style={{
            background: "var(--tf-accent-soft)",
            color: "var(--tf-accent)",
          }}
        >
          共 {totalRows} 行，已展示前 {MAX_ROWS} 行
        </div>
      )}
      <div
        className="overflow-auto rounded-lg max-h-[65vh]"
        style={{ border: "1px solid var(--tf-border)" }}
      >
        <table className="w-full text-[13px] border-collapse">
          <thead className="sticky top-0" style={{ background: "var(--tf-chrome)" }}>
            <tr>
              <th
                className="px-2.5 py-2 text-right font-normal w-10 tabular"
                style={{
                  color: "var(--tf-muted)",
                  borderBottom: "1px solid var(--tf-border)",
                }}
              >
                #
              </th>
              {headers.map((h, i) => (
                <th
                  key={i}
                  className="text-left px-3 py-2 font-semibold whitespace-nowrap"
                  style={{ borderBottom: "1px solid var(--tf-border)" }}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {bodyRows.map((row, ri) => (
              <tr
                key={ri}
                style={{
                  borderTop: ri > 0 ? "1px solid var(--tf-border)" : "none",
                }}
              >
                <td
                  className="px-2.5 py-1.5 text-right tabular"
                  style={{ color: "var(--tf-muted)" }}
                >
                  {ri + 1}
                </td>
                {headers.map((_, ci) => (
                  <td key={ci} className="px-3 py-1.5 whitespace-nowrap">
                    {row[ci] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/* ======================== Code / Text with Line Numbers ======================== */

const CODE_TOKEN_RE =
  /(\/\/.*$|#.*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?\b)|(\b(?:const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|class|extends|new|this|super|import|export|from|default|async|await|try|catch|finally|throw|typeof|instanceof|interface|type|enum|implements|public|private|protected|static|readonly|def|elif|pass|raise|with|as|lambda|None|True|False|fn|pub|use|mod|struct|impl|trait|match|mut|ref|self|Self|true|false|null|nil|int|string|bool|void|char|float|double|long|using|namespace|template|typename|auto|package|func|go|defer|select|chan|map)\b)/g;

function renderCodeLine(line: string, keyPrefix: string, highlight: boolean): React.ReactNode {
  if (!highlight) return line || " ";
  const out: React.ReactNode[] = [];
  const re = new RegExp(CODE_TOKEN_RE.source, "g");
  let last = 0;
  let idx = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) out.push(line.slice(last, m.index));
    const token = m[0];
    const key = `${keyPrefix}-${idx++}`;
    if (m[1]) {
      out.push(
        <span key={key} style={{ color: "var(--tf-muted)", fontStyle: "italic" }}>
          {token}
        </span>
      );
    } else if (m[2]) {
      out.push(
        <span key={key} style={{ color: "#16a34a" }}>
          {token}
        </span>
      );
    } else if (m[3]) {
      out.push(
        <span key={key} style={{ color: "#d97706" }}>
          {token}
        </span>
      );
    } else {
      out.push(
        <span key={key} style={{ color: "#8B5CF6" }}>
          {token}
        </span>
      );
    }
    last = m.index + token.length;
    if (m.index === re.lastIndex) re.lastIndex++;
  }
  if (last < line.length) out.push(line.slice(last));
  return out.length ? out : line || " ";
}

export const CodeLineRenderer: React.FC<{ content: string; fontSize?: number; highlight?: boolean }> = ({ content, fontSize = 13, highlight = false }) => {
  const lines = useMemo(() => content.replace(/\r\n/g, "\n").split("\n"), [content]);

  return (
    <div
      className="rounded-lg p-3.5 overflow-x-auto leading-[1.6]"
      style={{
        background: "var(--tf-chrome)",
        border: "1px solid var(--tf-border)",
        color: "var(--tf-text)",
        fontFamily: MONO_FONT,
        fontSize: `${fontSize}px`,
      }}
    >
      {lines.map((line, idx) => (
        <div key={idx} className="flex">
          <span
            className="w-11 shrink-0 select-none text-right pr-3 tabular"
            style={{ color: "var(--tf-muted)", opacity: 0.6 }}
          >
            {idx + 1}
          </span>
          <span className="whitespace-pre-wrap break-words flex-1 min-w-0">
            {renderCodeLine(line, `l-${idx}`, highlight)}
          </span>
        </div>
      ))}
    </div>
  );
};
