import { useState, type ReactNode } from 'react';

function applyHighlights(text: string, highlights: string[], keyPrefix: string): ReactNode {
  const valid = highlights.map((s) => s.trim()).filter((s) => s.length > 0 && text.includes(s));
  if (valid.length === 0) return text;

  const ranges: Array<{ start: number; end: number }> = [];
  for (const sn of valid) {
    let from = 0;
    while (from < text.length) {
      const idx = text.indexOf(sn, from);
      if (idx === -1) break;
      ranges.push({ start: idx, end: idx + sn.length });
      from = idx + sn.length;
    }
  }
  ranges.sort((a, b) => a.start - b.start || b.end - a.end);

  const merged: Array<{ start: number; end: number }> = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (!last || r.start >= last.end) merged.push({ ...r });
    else if (r.end > last.end) last.end = r.end;
  }

  const out: ReactNode[] = [];
  let cursor = 0;
  merged.forEach((r, i) => {
    if (r.start > cursor) out.push(text.slice(cursor, r.start));
    out.push(
      <mark key={`${keyPrefix}-hl-${i}`} className="hl-mark">
        {text.slice(r.start, r.end)}
      </mark>
    );
    cursor = r.end;
  });
  if (cursor < text.length) out.push(text.slice(cursor));
  return out;
}

function renderInline(line: string, highlights: string[], keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  const tokenRe = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(line)) !== null) {
    if (match.index > lastIndex) {
      out.push(
        <span key={`${keyPrefix}-t-${idx++}`}>
          {applyHighlights(line.slice(lastIndex, match.index), highlights, `${keyPrefix}-t${idx}`)}
        </span>
      );
    }
    const raw = match[0];
    if (raw.startsWith('**') && raw.endsWith('**')) {
      const inner = raw.slice(2, -2);
      out.push(
        <strong key={`${keyPrefix}-b-${idx++}`}>
          {applyHighlights(inner, highlights, `${keyPrefix}-b${idx}`)}
        </strong>
      );
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      const inner = raw.slice(1, -1);
      out.push(
        <code key={`${keyPrefix}-c-${idx++}`} className="md-inline-code">
          {applyHighlights(inner, highlights, `${keyPrefix}-c${idx}`)}
        </code>
      );
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < line.length) {
    out.push(
      <span key={`${keyPrefix}-tail`}>
        {applyHighlights(line.slice(lastIndex), highlights, `${keyPrefix}-tail`)}
      </span>
    );
  }
  return out.length > 0 ? out : [applyHighlights(line, highlights, `${keyPrefix}-plain`)];
}

function CodeBlockView({ code, lang }: { code: string; lang?: string }) {
  const [wrap, setWrap] = useState(true);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <div className="md-code-wrap">
      <div className="md-code-head">
        <span className="md-code-lang">{lang || 'code'}</span>
        <div className="md-code-btns">
          <button type="button" onClick={() => setWrap((w) => !w)}>
            {wrap ? '横滑' : '换行'}
          </button>
          <button type="button" onClick={() => void handleCopy()}>
            {copied ? '✓ 已复制' : '复制'}
          </button>
        </div>
      </div>
      <pre className={`md-code-block ${wrap ? 'wrap' : 'scroll'}`}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

export function MarkdownText({
  content,
  highlights = [],
  className = '',
}: {
  content: string;
  highlights?: string[];
  className?: string;
}) {
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];

  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^---+$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="md-hr" />);
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(<CodeBlockView key={`code-${i}`} lang={lang} code={codeLines.join('\n')} />);
      continue;
    }

    // Markdown table
    if (
      i + 1 < lines.length &&
      trimmed.includes('|') &&
      /^\|?[\s:\-|]+\|?$/.test(lines[i + 1].trim()) &&
      lines[i + 1].includes('-')
    ) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|')) {
        const cols = splitTableRow(lines[i]);
        while (cols.length < headers.length) cols.push('');
        rows.push(cols.slice(0, headers.length));
        i++;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>
                {headers.map((h, hi) => (
                  <th key={hi}>{renderInline(h, highlights, `th-${i}-${hi}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri}>
                  {row.map((cell, ci) => (
                    <td key={ci}>{renderInline(cell, highlights, `td-${i}-${ri}-${ci}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Headings
    const hMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const text = hMatch[2];
      blocks.push(
        <div key={`h-${i}`} className={`md-h md-h${level}`}>
          {renderInline(text, highlights, `h-${i}`)}
        </div>
      );
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push(
        <blockquote key={`q-${i}`} className="md-quote">
          {quoteLines.map((ql, qi) => (
            <div key={qi}>{renderInline(ql, highlights, `q-${i}-${qi}`)}</div>
          ))}
        </blockquote>
      );
      continue;
    }

    // Unordered list
    if (/^[-*•+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•+]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="md-list">
          {items.map((it, li) => (
            <li key={li}>{renderInline(it, highlights, `ul-${i}-${li}`)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+[.)、]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)、]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)、]\s+/, ''));
        i++;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="md-list md-olist">
          {items.map((it, li) => (
            <li key={li}>{renderInline(it, highlights, `ol-${i}-${li}`)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Regular paragraph
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (
        !cur ||
        cur.startsWith('```') ||
        cur.startsWith('>') ||
        /^---+$/.test(cur) ||
        /^#{1,4}\s+/.test(cur) ||
        /^[-*•+]\s+/.test(cur) ||
        /^\d+[.)、]\s+/.test(cur) ||
        (i + 1 < lines.length && cur.includes('|') && /^\|?[\s:\-|]+\|?$/.test(lines[i + 1].trim()))
      ) {
        break;
      }
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={`p-${i}`} className="md-p">
        {paraLines.map((pl, pi) => (
          <span key={pi}>
            {pi > 0 && <br />}
            {renderInline(pl, highlights, `p-${i}-${pi}`)}
          </span>
        ))}
      </p>
    );
  }

  return <div className={`md-content ${className}`.trim()}>{blocks}</div>;
}
