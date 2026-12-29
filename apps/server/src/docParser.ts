// Pure Web-API Zero-Dependency DOCX & XLSX Parser (0 Node.js imports — Node, Cloudflare Workers, Vercel)

const MAX_ZIP_ENTRIES = 120;
const MAX_ENTRY_BYTES = 4 * 1024 * 1024; // 4 MB per XML entry (zip bomb guard)
const MAX_TOTAL_BYTES = 12 * 1024 * 1024; // 12 MB total inflated
const MAX_XLSX_SHEETS = 6;
const MAX_XLSX_ROWS = 150;
const MAX_XLSX_COLS = 25;

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

async function inflateDeflateRaw(compressed: Uint8Array, expectedLimit: number): Promise<Uint8Array> {
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const stream = new Blob([copy.buffer]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > expectedLimit) {
      await reader.cancel().catch(() => {});
      throw new Error('压缩文件解压后超出安全上限');
    }
    chunks.push(value);
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const ch of chunks) {
    out.set(ch, offset);
    offset += ch.byteLength;
  }
  return out;
}

export async function unzipEntries(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = new Map<string, Uint8Array>();
  if (bytes.byteLength < 22) throw new Error('无效的压缩文档');

  // Locate EOCD record within the trailing 64KB + 22 bytes
  const minPos = Math.max(0, bytes.byteLength - 65557);
  let eocdPos = -1;
  for (let i = bytes.byteLength - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) throw new Error('无法定位 ZIP 目录结构');

  const totalEntries = view.getUint16(eocdPos + 10, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);
  const count = Math.min(totalEntries, MAX_ZIP_ENTRIES);

  const decoder = new TextDecoder('utf-8', { fatal: false });
  let pos = cdOffset;
  let totalInflated = 0;

  for (let i = 0; i < count; i++) {
    if (pos + 46 > bytes.byteLength) break;
    if (view.getUint32(pos, true) !== CD_SIG) break;

    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const lfhOffset = view.getUint32(pos + 42, true);

    const nameStart = pos + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > bytes.byteLength) break;
    const name = decoder.decode(bytes.subarray(nameStart, nameEnd)).replace(/\\/g, '/');
    pos = nameEnd + extraLen + commentLen;

    // Only keep XML/rels entries needed for DOCX/XLSX extraction (skip embedded media/fonts)
    const lower = name.toLowerCase();
    const isTarget =
      lower === 'word/document.xml' ||
      lower === 'xl/sharedstrings.xml' ||
      lower === 'xl/workbook.xml' ||
      lower === 'xl/_rels/workbook.xml.rels' ||
      /^xl\/worksheets\/sheet\d+\.xml$/.test(lower);
    if (!isTarget) continue;

    if (uncompressedSize > MAX_ENTRY_BYTES) continue;
    if (lfhOffset + 30 > bytes.byteLength) continue;
    if (view.getUint32(lfhOffset, true) !== LFH_SIG) continue;

    const lfhNameLen = view.getUint16(lfhOffset + 26, true);
    const lfhExtraLen = view.getUint16(lfhOffset + 28, true);
    const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.byteLength) continue;

    const rawSlice = bytes.subarray(dataStart, dataEnd);
    let inflated: Uint8Array;
    if (method === 0) {
      inflated = rawSlice;
    } else if (method === 8) {
      inflated = await inflateDeflateRaw(rawSlice, MAX_ENTRY_BYTES);
    } else {
      continue;
    }

    totalInflated += inflated.byteLength;
    if (totalInflated > MAX_TOTAL_BYTES) break;
    entries.set(name, inflated);
  }

  return entries;
}

function getEntryText(entries: Map<string, Uint8Array>, targetPath: string): string {
  const lowerTarget = targetPath.toLowerCase();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  for (const [k, v] of entries.entries()) {
    if (k.toLowerCase() === lowerTarget) {
      return decoder.decode(v);
    }
  }
  return '';
}

function extractParagraphText(pXml: string): string {
  const tokens = pXml.match(/<w:t(?:\s[^>]*)?>[\s\S]*?<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<w:cr\s*\/>/g);
  if (!tokens) return '';
  let out = '';
  for (const tk of tokens) {
    if (tk.startsWith('<w:tab')) out += '\t';
    else if (tk.startsWith('<w:br') || tk.startsWith('<w:cr')) out += '\n';
    else {
      const inner = tk.replace(/^<w:t(?:\s[^>]*)?>/, '').replace(/<\/w:t>$/, '');
      out += decodeXmlEntities(inner);
    }
  }
  return out.replace(/[ \t]+/g, ' ').trim();
}

function formatDocxParagraph(pXml: string): string {
  const text = extractParagraphText(pXml);
  if (!text) return '';
  const headingMatch = pXml.match(/<w:pStyle\s+w:val="(?:Heading|Title)(\d?)"/i);
  if (headingMatch) {
    const level = Math.min(Math.max(Number(headingMatch[1] || '1'), 1), 4);
    return `${'#'.repeat(level)} ${text}`;
  }
  if (/<w:numPr[\s>]/.test(pXml)) {
    return `- ${text}`;
  }
  return text;
}

function formatMarkdownTable(rows: string[][]): string {
  if (rows.length === 0) return '';
  const maxCols = Math.min(
    MAX_XLSX_COLS,
    rows.reduce((m, r) => Math.max(m, r.length), 0)
  );
  if (maxCols === 0) return '';

  const escapeCell = (v: string) => (v || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
  const header = rows[0].slice(0, maxCols);
  while (header.length < maxCols) header.push('');

  const lines: string[] = [];
  lines.push(`| ${header.map(escapeCell).join(' | ')} |`);
  lines.push(`| ${header.map(() => '---').join(' | ')} |`);

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i].slice(0, maxCols);
    while (row.length < maxCols) row.push('');
    if (row.every((c) => !c.trim())) continue;
    lines.push(`| ${row.map(escapeCell).join(' | ')} |`);
  }
  return lines.join('\n');
}

function formatDocxTable(tblXml: string): string {
  const trMatches = tblXml.match(/<w:tr(?:\s[^>]*)?>[\s\S]*?<\/w:tr>/g) || [];
  const rows: string[][] = [];
  for (const tr of trMatches.slice(0, MAX_XLSX_ROWS)) {
    const tcMatches = tr.match(/<w:tc(?:\s[^>]*)?>[\s\S]*?<\/w:tc>/g) || [];
    const cells = tcMatches.map((tc) => {
      const ps = tc.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g) || [];
      return ps.map(extractParagraphText).filter(Boolean).join(' ');
    });
    if (cells.length > 0) rows.push(cells);
  }
  return formatMarkdownTable(rows);
}

export async function parseDocxToMarkdown(bytes: Uint8Array): Promise<string> {
  const entries = await unzipEntries(bytes);
  const docXml = getEntryText(entries, 'word/document.xml');
  if (!docXml) throw new Error('DOCX 中未找到 word/document.xml');

  const bodyMatch = docXml.match(/<w:body(?:\s[^>]*)?>([\s\S]*)<\/w:body>/);
  const bodyXml = bodyMatch ? bodyMatch[1] : docXml;

  // Walk top-level <w:tbl> and <w:p> in document order
  const blocks: string[] = [];
  let cursor = 0;
  while (cursor < bodyXml.length) {
    const nextTbl = bodyXml.indexOf('<w:tbl', cursor);
    const nextP = bodyXml.indexOf('<w:p', cursor);
    if (nextTbl === -1 && nextP === -1) break;

    const isTbl = nextTbl !== -1 && (nextP === -1 || nextTbl < nextP);
    if (isTbl) {
      const end = bodyXml.indexOf('</w:tbl>', nextTbl);
      if (end === -1) break;
      const tblXml = bodyXml.slice(nextTbl, end + 8);
      const mdTbl = formatDocxTable(tblXml);
      if (mdTbl) blocks.push(mdTbl);
      cursor = end + 8;
    } else {
      // Ensure tag boundary (<w:p or <w:p>) rather than <w:pPr>
      const ch = bodyXml[nextP + 4];
      if (ch !== ' ' && ch !== '>' && ch !== '/') {
        cursor = nextP + 4;
        continue;
      }
      if (bodyXml.slice(nextP, nextP + 8).startsWith('<w:p/>') || /^<w:p\s[^>]*\/>/.test(bodyXml.slice(nextP, nextP + 160))) {
        const selfClose = bodyXml.indexOf('/>', nextP);
        cursor = selfClose >= 0 ? selfClose + 2 : nextP + 5;
        continue;
      }
      const end = bodyXml.indexOf('</w:p>', nextP);
      if (end === -1) break;
      const pXml = bodyXml.slice(nextP, end + 6);
      const line = formatDocxParagraph(pXml);
      if (line) blocks.push(line);
      cursor = end + 6;
    }
  }

  return blocks.join('\n\n').trim();
}

function colLettersToIndex(ref: string): number {
  const letters = ref.match(/^[A-Za-z]+/)?.[0]?.toUpperCase() || '';
  if (!letters) return -1;
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseSharedStrings(xml: string): string[] {
  if (!xml) return [];
  const list: string[] = [];
  const siMatches = xml.match(/<si(?:\s[^>]*)?>[\s\S]*?<\/si>/g) || [];
  for (const si of siMatches) {
    const ts = si.match(/<t(?:\s[^>]*)?>[\s\S]*?<\/t>/g) || [];
    const combined = ts
      .map((t) => decodeXmlEntities(t.replace(/^<t(?:\s[^>]*)?>/, '').replace(/<\/t>$/, '')))
      .join('');
    list.push(combined);
  }
  return list;
}

function resolveSheetList(entries: Map<string, Uint8Array>): Array<{ name: string; path: string }> {
  const wbXml = getEntryText(entries, 'xl/workbook.xml');
  const relsXml = getEntryText(entries, 'xl/_rels/workbook.xml.rels');
  const relMap = new Map<string, string>();

  if (relsXml) {
    const relTags = relsXml.match(/<Relationship\s[^>]*\/?>/g) || [];
    for (const tag of relTags) {
      const id = tag.match(/Id="([^"]+)"/)?.[1] || '';
      const target = tag.match(/Target="([^"]+)"/)?.[1] || '';
      if (id && target) {
        const clean = target.replace(/^\/+/, '');
        const full = clean.startsWith('xl/') ? clean : `xl/${clean}`;
        relMap.set(id, full);
      }
    }
  }

  const sheets: Array<{ name: string; path: string }> = [];
  if (wbXml) {
    const sheetTags = wbXml.match(/<sheet\s[^>]*\/?>/g) || [];
    for (let i = 0; i < sheetTags.length; i++) {
      const tag = sheetTags[i];
      const name = decodeXmlEntities(tag.match(/name="([^"]+)"/)?.[1] || `Sheet${i + 1}`);
      const rId = tag.match(/r:id="([^"]+)"/)?.[1] || '';
      const mappedPath = relMap.get(rId) || `xl/worksheets/sheet${i + 1}.xml`;
      if (getEntryText(entries, mappedPath)) {
        sheets.push({ name, path: mappedPath });
      }
    }
  }

  if (sheets.length === 0) {
    const fallbackPaths = Array.from(entries.keys())
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    for (let i = 0; i < fallbackPaths.length; i++) {
      sheets.push({ name: `Sheet${i + 1}`, path: fallbackPaths[i] });
    }
  }

  return sheets.slice(0, MAX_XLSX_SHEETS);
}

export async function parseXlsxToMarkdown(bytes: Uint8Array): Promise<string> {
  const entries = await unzipEntries(bytes);
  const sharedStrings = parseSharedStrings(getEntryText(entries, 'xl/sharedStrings.xml'));
  const sheets = resolveSheetList(entries);
  if (sheets.length === 0) throw new Error('XLSX 中未找到有效工作表');

  const sections: string[] = [];
  for (const sheet of sheets) {
    const xml = getEntryText(entries, sheet.path);
    if (!xml) continue;

    const rowMatches = xml.match(/<row(?:\s[^>]*)?>[\s\S]*?<\/row>/g) || [];
    const totalRows = rowMatches.length;
    const rows: string[][] = [];

    for (const rowXml of rowMatches.slice(0, MAX_XLSX_ROWS)) {
      const cellMatches = rowXml.match(/<c\s[^>]*>[\s\S]*?<\/c>|<c\s[^>]*\/>/g) || [];
      const rowValues: string[] = [];
      let nextCol = 0;

      for (const cXml of cellMatches) {
        const ref = cXml.match(/\br="([A-Za-z]+\d+)"/)?.[1] || '';
        const colIdx = ref ? colLettersToIndex(ref) : nextCol;
        if (colIdx >= MAX_XLSX_COLS) continue;
        const typeAttr = cXml.match(/\bt="([^"]+)"/)?.[1] || '';

        let val = '';
        if (typeAttr === 'inlineStr') {
          const ts = cXml.match(/<t(?:\s[^>]*)?>[\s\S]*?<\/t>/g) || [];
          val = ts
            .map((t) => decodeXmlEntities(t.replace(/^<t(?:\s[^>]*)?>/, '').replace(/<\/t>$/, '')))
            .join('');
        } else {
          const vMatch = cXml.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/);
          const rawV = vMatch ? decodeXmlEntities(vMatch[1]) : '';
          if (typeAttr === 's') {
            const idx = Number.parseInt(rawV, 10);
            val = Number.isFinite(idx) && sharedStrings[idx] !== undefined ? sharedStrings[idx] : rawV;
          } else if (typeAttr === 'b') {
            val = rawV === '1' ? 'TRUE' : rawV === '0' ? 'FALSE' : rawV;
          } else {
            val = rawV;
          }
        }

        if (colIdx >= 0) {
          while (rowValues.length <= colIdx) rowValues.push('');
          rowValues[colIdx] = val.trim();
          nextCol = colIdx + 1;
        }
      }

      if (rowValues.some((c) => c.length > 0)) {
        rows.push(rowValues);
      }
    }

    if (rows.length > 0) {
      let section = `### 工作表：${sheet.name}\n\n${formatMarkdownTable(rows)}`;
      if (totalRows > MAX_XLSX_ROWS) {
        section += `\n\n（注：原工作表共 ${totalRows} 行，已截取前 ${MAX_XLSX_ROWS} 行）`;
      }
      sections.push(section);
    }
  }

  return sections.join('\n\n').trim();
}
