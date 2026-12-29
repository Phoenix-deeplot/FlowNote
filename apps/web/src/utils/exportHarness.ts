// Zero-dependency Frontend File & Visual Harness for FlowNote v2.3
// Converts any text reply or card into Multi-Theme PNG Cards, Mindmaps, Flowcharts/Tables, Markdown, or PDF.

export type CardTheme = 'mint' | 'xiaohongshu' | 'dark' | 'english';

export type CardImageInput = {
  title: string;
  tag?: string;
  body: string;
  note?: string;
  highlights?: string[];
  footer?: string;
  theme?: CardTheme;
};

type ThemeSpec = {
  bgStops: [string, string, string];
  circleA: string;
  circleB: string;
  cardBg: string;
  cardStroke: string;
  tagBg: string;
  tagInk: string;
  titleInk: string;
  divider: string;
  bodyInk: string;
  hlBg: string;
  hlStroke: string;
  hlTitleInk: string;
  hlInk: string;
  noteBg: string;
  noteStroke: string;
  noteTitleInk: string;
  noteInk: string;
  brandInk: string;
  footInk: string;
  accentBar?: string;
};

const CARD_THEMES: Record<CardTheme, ThemeSpec> = {
  mint: {
    bgStops: ['#e3f3ea', '#eef4f8', '#e6eef5'],
    circleA: 'rgba(30, 107, 76, 0.06)',
    circleB: 'rgba(59, 130, 246, 0.05)',
    cardBg: '#ffffff',
    cardStroke: 'rgba(203, 213, 225, 0.7)',
    tagBg: '#e6f4ec',
    tagInk: '#1b6547',
    titleInk: '#0f172a',
    divider: '#e2e8f0',
    bodyInk: '#243342',
    hlBg: '#fff9e6',
    hlStroke: '#f4d378',
    hlTitleInk: '#92400e',
    hlInk: '#78350f',
    noteBg: '#eff6ff',
    noteStroke: '#bfdbfe',
    noteTitleInk: '#1e40af',
    noteInk: '#1e3a8a',
    brandInk: '#1e6b4c',
    footInk: '#94a3b8',
  },
  xiaohongshu: {
    bgStops: ['#ffedd5', '#fee2e2', '#fce7f3'],
    circleA: 'rgba(234, 88, 12, 0.09)',
    circleB: 'rgba(225, 29, 72, 0.08)',
    cardBg: '#fffdfb',
    cardStroke: 'rgba(251, 146, 60, 0.35)',
    tagBg: '#ffedd5',
    tagInk: '#c2410c',
    titleInk: '#431407',
    divider: '#fed7aa',
    bodyInk: '#3f2e25',
    hlBg: '#fff1f2',
    hlStroke: '#fda4af',
    hlTitleInk: '#be123c',
    hlInk: '#881337',
    noteBg: '#fefce8',
    noteStroke: '#fde047',
    noteTitleInk: '#a16207',
    noteInk: '#713f12',
    brandInk: '#ea580c',
    footInk: '#9a7b6c',
    accentBar: '#f97316',
  },
  dark: {
    bgStops: ['#020617', '#0f172a', '#111827'],
    circleA: 'rgba(45, 212, 191, 0.12)',
    circleB: 'rgba(56, 189, 248, 0.1)',
    cardBg: '#0f172a',
    cardStroke: 'rgba(45, 212, 191, 0.4)',
    tagBg: 'rgba(20, 184, 166, 0.18)',
    tagInk: '#5eead4',
    titleInk: '#f8fafc',
    divider: '#1e293b',
    bodyInk: '#cbd5e1',
    hlBg: 'rgba(245, 158, 11, 0.12)',
    hlStroke: 'rgba(251, 191, 36, 0.4)',
    hlTitleInk: '#fde68a',
    hlInk: '#fef3c7',
    noteBg: 'rgba(56, 189, 248, 0.12)',
    noteStroke: 'rgba(125, 211, 252, 0.35)',
    noteTitleInk: '#7dd3fc',
    noteInk: '#e0f2fe',
    brandInk: '#2dd4bf',
    footInk: '#64748b',
    accentBar: '#14b8a6',
  },
  english: {
    bgStops: ['#f5f0e6', '#eef2ff', '#f8f5ee'],
    circleA: 'rgba(79, 70, 229, 0.08)',
    circleB: 'rgba(217, 119, 6, 0.07)',
    cardBg: '#fffdf8',
    cardStroke: '#d6d3d1',
    tagBg: '#e0e7ff',
    tagInk: '#3730a3',
    titleInk: '#1e1b4b',
    divider: '#e7e5e4',
    bodyInk: '#292524',
    hlBg: '#fef3c7',
    hlStroke: '#f59e0b',
    hlTitleInk: '#92400e',
    hlInk: '#78350f',
    noteBg: '#f0f9ff',
    noteStroke: '#bae6fd',
    noteTitleInk: '#0369a1',
    noteInk: '#0c4a6e',
    brandInk: '#4338ca',
    footInk: '#78716c',
    accentBar: '#4f46e5',
  },
};

function escXml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  const paragraphs = String(text || '').replace(/\r\n/g, '\n').split('\n');
  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const ch of Array.from(para)) {
      const test = current + ch;
      if (ctx.measureText(test).width > maxWidth && current.length > 0) {
        lines.push(current);
        current = ch;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export function renderCardToPngDataUrl(input: CardImageInput): string {
  const themeKey: CardTheme = input.theme && CARD_THEMES[input.theme] ? input.theme : 'mint';
  const th = CARD_THEMES[themeKey];
  const scale = 2;
  const canvasW = 540;
  const outerPad = 28;
  const cardPad = 28;
  const cardW = canvasW - outerPad * 2;
  const innerW = cardW - cardPad * 2;

  const fontStack = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif';
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d')!;

  mctx.font = `700 22px ${fontStack}`;
  const titleLines = wrapTextLines(mctx, input.title.trim() || '流记卡片', innerW);

  mctx.font = `400 15px ${fontStack}`;
  const bodyLines = wrapTextLines(mctx, input.body.trim(), innerW);

  const hlItems = (input.highlights || []).filter((h) => h.trim());
  const hlLinesList: string[][] = [];
  if (hlItems.length > 0) {
    mctx.font = `500 13.5px ${fontStack}`;
    for (const h of hlItems) {
      hlLinesList.push(wrapTextLines(mctx, `★ ${h.trim()}`, innerW - 24));
    }
  }

  let noteLines: string[] = [];
  if (input.note && input.note.trim()) {
    mctx.font = `400 13.5px ${fontStack}`;
    noteLines = wrapTextLines(mctx, input.note.trim(), innerW - 24);
  }

  let cardContentH = th.accentBar ? 10 : 0;
  if (input.tag) cardContentH += 34;
  cardContentH += titleLines.length * 32 + 12;
  cardContentH += 14;
  cardContentH += bodyLines.length * 24;

  let hlBoxH = 0;
  if (hlLinesList.length > 0) {
    hlBoxH = 30;
    for (const ls of hlLinesList) hlBoxH += ls.length * 21 + 6;
    hlBoxH += 8;
    cardContentH += 16 + hlBoxH;
  }

  let noteBoxH = 0;
  if (noteLines.length > 0) {
    noteBoxH = 30 + noteLines.length * 21 + 12;
    cardContentH += 14 + noteBoxH;
  }

  cardContentH += 46;
  const cardH = Math.max(240, cardPad * 2 + cardContentH);
  const canvasH = outerPad * 2 + cardH;

  const canvas = document.createElement('canvas');
  canvas.width = canvasW * scale;
  canvas.height = canvasH * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);

  const bg = ctx.createLinearGradient(0, 0, canvasW, canvasH);
  bg.addColorStop(0, th.bgStops[0]);
  bg.addColorStop(0.55, th.bgStops[1]);
  bg.addColorStop(1, th.bgStops[2]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvasW, canvasH);

  ctx.fillStyle = th.circleA;
  ctx.beginPath();
  ctx.arc(canvasW - 40, 46, 90, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = th.circleB;
  ctx.beginPath();
  ctx.arc(40, canvasH - 36, 75, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.shadowColor = themeKey === 'dark' ? 'rgba(0, 0, 0, 0.5)' : 'rgba(15, 23, 42, 0.09)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 10;
  drawRoundedRect(ctx, outerPad, outerPad, cardW, cardH, 20);
  ctx.fillStyle = th.cardBg;
  ctx.fill();
  ctx.restore();

  drawRoundedRect(ctx, outerPad, outerPad, cardW, cardH, 20);
  ctx.strokeStyle = th.cardStroke;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  let y = outerPad + cardPad;
  const x = outerPad + cardPad;

  if (th.accentBar) {
    drawRoundedRect(ctx, x, y - 6, 56, 5, 3);
    ctx.fillStyle = th.accentBar;
    ctx.fill();
    y += 10;
  }

  if (input.tag) {
    ctx.font = `600 12px ${fontStack}`;
    const tagW = Math.min(innerW, ctx.measureText(input.tag).width + 20);
    drawRoundedRect(ctx, x, y, tagW, 24, 12);
    ctx.fillStyle = th.tagBg;
    ctx.fill();
    ctx.fillStyle = th.tagInk;
    ctx.fillText(input.tag, x + 10, y + 16);
    y += 34;
  }

  ctx.font = `700 22px ${fontStack}`;
  ctx.fillStyle = th.titleInk;
  for (const line of titleLines) {
    ctx.fillText(line, x, y + 22);
    y += 32;
  }
  y += 12;

  ctx.strokeStyle = th.divider;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + innerW, y);
  ctx.stroke();
  y += 18;

  ctx.font = `400 15px ${fontStack}`;
  ctx.fillStyle = th.bodyInk;
  for (const line of bodyLines) {
    if (line) ctx.fillText(line, x, y + 14);
    y += 24;
  }

  if (hlLinesList.length > 0) {
    y += 14;
    drawRoundedRect(ctx, x, y, innerW, hlBoxH, 12);
    ctx.fillStyle = th.hlBg;
    ctx.fill();
    ctx.strokeStyle = th.hlStroke;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = `700 12px ${fontStack}`;
    ctx.fillStyle = th.hlTitleInk;
    ctx.fillText('★ 标记重点', x + 12, y + 20);

    let hy = y + 34;
    ctx.font = `500 13.5px ${fontStack}`;
    ctx.fillStyle = th.hlInk;
    for (const ls of hlLinesList) {
      for (const l of ls) {
        ctx.fillText(l, x + 12, hy + 12);
        hy += 21;
      }
      hy += 6;
    }
    y += hlBoxH;
  }

  if (noteLines.length > 0) {
    y += 14;
    drawRoundedRect(ctx, x, y, innerW, noteBoxH, 12);
    ctx.fillStyle = th.noteBg;
    ctx.fill();
    ctx.strokeStyle = th.noteStroke;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = `700 12px ${fontStack}`;
    ctx.fillStyle = th.noteTitleInk;
    ctx.fillText('📝 我的笔记', x + 12, y + 20);

    let ny = y + 34;
    ctx.font = `400 13.5px ${fontStack}`;
    ctx.fillStyle = th.noteInk;
    for (const l of noteLines) {
      if (l) ctx.fillText(l, x + 12, ny + 12);
      ny += 21;
    }
    y += noteBoxH;
  }

  y = outerPad + cardH - cardPad - 20;
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = th.divider;
  ctx.beginPath();
  ctx.moveTo(x, y - 10);
  ctx.lineTo(x + innerW, y - 10);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.font = `600 12px ${fontStack}`;
  ctx.fillStyle = th.brandInk;
  ctx.fillText('🌿 流记 · FlowNote', x, y + 10);

  ctx.font = `400 11.5px ${fontStack}`;
  ctx.fillStyle = th.footInk;
  const footRight = input.footer || new Date().toISOString().slice(0, 10);
  const fw = ctx.measureText(footRight).width;
  ctx.fillText(footRight, x + innerW - fw, y + 10);

  return canvas.toDataURL('image/png');
}

export function downloadDataUrl(dataUrl: string, filename: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function downloadMarkdown(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  downloadDataUrl(url, filename.endsWith('.md') ? filename : `${filename}.md`);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------------- Vector Mindmap Generator (Zero Deps) ---------------- */
type MindNode = {
  label: string;
  children: MindNode[];
};

function trimLabel(s: string, maxLen = 28): string {
  const clean = s.replace(/\*\*/g, '').replace(/`/g, '').trim();
  return clean.length > maxLen ? clean.slice(0, maxLen) + '…' : clean;
}

function parseOutlineTree(title: string, bodyMd: string): MindNode {
  const root: MindNode = { label: trimLabel(title || '主题', 26), children: [] };
  const lines = String(bodyMd || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() && l.trim() !== '---');

  let currentSection: MindNode | null = null;
  for (const raw of lines) {
    const t = raw.trim();
    const hMatch = t.match(/^#{1,4}\s+(.*)$/);
    if (hMatch) {
      currentSection = { label: trimLabel(hMatch[1], 24), children: [] };
      root.children.push(currentSection);
      continue;
    }
    const bMatch = t.match(/^(?:[-*•+]|\d+[.)、])\s+(.*)$/);
    if (bMatch) {
      const node: MindNode = { label: trimLabel(bMatch[1], 28), children: [] };
      if (currentSection) currentSection.children.push(node);
      else root.children.push(node);
      continue;
    }
    const node: MindNode = { label: trimLabel(t, 28), children: [] };
    if (currentSection) currentSection.children.push(node);
    else root.children.push(node);
  }

  if (root.children.length === 0) {
    root.children.push({ label: '（暂无子要点）', children: [] });
  }
  root.children = root.children.slice(0, 10).map((c) => ({
    ...c,
    children: c.children.slice(0, 6),
  }));
  return root;
}

function estNodeW(label: string, isRoot = false): number {
  let w = 0;
  for (const ch of Array.from(label)) {
    w += ch.charCodeAt(0) > 255 ? 14 : 8;
  }
  return Math.max(isRoot ? 110 : 88, Math.min(280, w + (isRoot ? 34 : 26)));
}

export function buildMindmapSvg(input: { title: string; bodyMd: string }): string {
  const tree = parseOutlineTree(input.title, input.bodyMd);
  const rowH = 42;
  const leafGap = 8;

  type Placed = {
    label: string;
    depth: number;
    x: number;
    y: number;
    w: number;
    h: number;
    children: Placed[];
  };

  let cursorY = 36;
  const depthX = [32, 270, 560];
  const rootW = estNodeW(tree.label, true);
  depthX[1] = depthX[0] + rootW + 76;

  let maxL1W = 120;
  for (const c of tree.children) {
    maxL1W = Math.max(maxL1W, estNodeW(c.label));
  }
  depthX[2] = depthX[1] + maxL1W + 72;

  let maxRight = depthX[1] + maxL1W + 40;

  const placedL1: Placed[] = [];
  for (const l1 of tree.children) {
    const l1W = estNodeW(l1.label);
    if (l1.children.length === 0) {
      const y = cursorY;
      cursorY += rowH + leafGap;
      placedL1.push({ label: l1.label, depth: 1, x: depthX[1], y, w: l1W, h: 32, children: [] });
      maxRight = Math.max(maxRight, depthX[1] + l1W + 40);
    } else {
      const placedL2: Placed[] = [];
      for (const l2 of l1.children) {
        const l2W = estNodeW(l2.label);
        const y = cursorY;
        cursorY += rowH;
        placedL2.push({ label: l2.label, depth: 2, x: depthX[2], y, w: l2W, h: 30, children: [] });
        maxRight = Math.max(maxRight, depthX[2] + l2W + 40);
      }
      cursorY += leafGap + 6;
      const midY = (placedL2[0].y + placedL2[placedL2.length - 1].y) / 2;
      placedL1.push({ label: l1.label, depth: 1, x: depthX[1], y: midY, w: l1W, h: 32, children: placedL2 });
    }
  }

  const totalH = Math.max(220, cursorY + 28);
  const rootY =
    placedL1.length > 0
      ? (placedL1[0].y + placedL1[placedL1.length - 1].y) / 2
      : totalH / 2 - 20;

  const rootPlaced: Placed = {
    label: tree.label,
    depth: 0,
    x: depthX[0],
    y: rootY,
    w: rootW,
    h: 40,
    children: placedL1,
  };

  const paths: string[] = [];
  const nodes: string[] = [];
  const branchColors = ['#1e6b4c', '#2563eb', '#7c3aed', '#0d9488', '#d97706', '#e11d48'];

  const renderEdge = (p: Placed, c: Placed, color: string) => {
    const x1 = p.x + p.w;
    const y1 = p.y + p.h / 2;
    const x2 = c.x;
    const y2 = c.y + c.h / 2;
    const mx = (x1 + x2) / 2;
    paths.push(
      `<path d="M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}" fill="none" stroke="${color}" stroke-width="${
        p.depth === 0 ? 2.2 : 1.5
      }" stroke-opacity="0.72" />`
    );
  };

  const renderNode = (n: Placed, color: string) => {
    if (n.depth === 0) {
      nodes.push(
        `<g><rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="12" fill="#1e6b4c" />` +
          `<text x="${n.x + n.w / 2}" y="${n.y + 25}" text-anchor="middle" font-size="14" font-weight="700" fill="#ffffff">${escXml(n.label)}</text></g>`
      );
    } else if (n.depth === 1) {
      nodes.push(
        `<g><rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="10" fill="#f0fdf4" stroke="${color}" stroke-width="1.4" />` +
          `<text x="${n.x + 12}" y="${n.y + 21}" font-size="13" font-weight="600" fill="#16202a">${escXml(n.label)}</text></g>`
      );
    } else {
      nodes.push(
        `<g><rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="8" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.1" />` +
          `<text x="${n.x + 11}" y="${n.y + 19}" font-size="12" fill="#334155">${escXml(n.label)}</text></g>`
      );
    }
  };

  renderNode(rootPlaced, '#1e6b4c');
  rootPlaced.children.forEach((l1, idx) => {
    const col = branchColors[idx % branchColors.length];
    renderEdge(rootPlaced, l1, col);
    renderNode(l1, col);
    for (const l2 of l1.children) {
      renderEdge(l1, l2, col);
      renderNode(l2, col);
    }
  });

  const width = Math.max(640, maxRight);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${totalH}" viewBox="0 0 ${width} ${totalH}" font-family="-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif">
  <rect width="100%" height="100%" fill="#f8fafc" rx="16" />
  ${paths.join('\n  ')}
  ${nodes.join('\n  ')}
  <text x="${width - 20}" y="${totalH - 12}" text-anchor="end" font-size="11" fill="#94a3b8">🌿 流记 · FlowNote 思维导图</text>
</svg>`;
}

/* ---------------- Flowchart & Comparison Table Vector Generator ---------------- */
function parseMarkdownTable(bodyMd: string): { headers: string[]; rows: string[][] } | null {
  const lines = String(bodyMd || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim());
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i].includes('|') && /^\|?[\s:\-|\s]+\|?$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const splitRow = (line: string) =>
        line
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((cell) => cell.replace(/\*\*/g, '').replace(/`/g, '').trim());
      const headers = splitRow(lines[i]);
      if (headers.length < 2) continue;
      const rows: string[][] = [];
      for (let j = i + 2; j < lines.length; j++) {
        if (!lines[j].includes('|')) break;
        const cols = splitRow(lines[j]);
        while (cols.length < headers.length) cols.push('');
        rows.push(cols.slice(0, headers.length));
      }
      if (rows.length > 0) return { headers, rows: rows.slice(0, 10) };
    }
  }
  return null;
}

function parseFlowSteps(title: string, bodyMd: string): string[] {
  const src = String(bodyMd || '').replace(/\r\n/g, '\n');

  // Priority 1: Arrow chains like "A -> B -> C" or "A → B → C"
  for (const line of src.split('\n')) {
    if (/(?:->|→|⇒)/.test(line)) {
      const parts = line
        .split(/(?:->|→|⇒)+/)
        .map((p) => p.replace(/^[-*•\d.)\s#]+/, '').replace(/\*\*/g, '').trim())
        .filter((p) => p.length >= 2 && p.length <= 42);
      if (parts.length >= 2) return parts.slice(0, 8);
    }
  }

  // Priority 2: Ordered steps / Headings / Bullet items
  const steps: string[] = [];
  for (const raw of src.split('\n')) {
    const t = raw.trim();
    if (!t || t === '---' || /^```/.test(t)) continue;
    const m = t.match(/^(?:[-*•+]|\d+[.)、]|#{1,4})\s+(.*)$/);
    if (m) {
      const clean = m[1].replace(/\*\*/g, '').replace(/`/g, '').trim();
      if (clean.length >= 2) steps.push(clean.length > 36 ? clean.slice(0, 36) + '…' : clean);
    }
  }
  if (steps.length >= 2) return steps.slice(0, 8);

  // Fallback: sentences
  const fallback = src
    .split(/[。！？\n]+/)
    .map((s) => s.replace(/\*\*/g, '').trim())
    .filter((s) => s.length >= 4)
    .slice(0, 6);
  return fallback.length >= 1 ? fallback : [title || '核心主题'];
}

export function buildDiagramSvg(input: {
  title: string;
  bodyMd: string;
}): { svg: string; kind: 'table' | 'flow' } {
  const table = parseMarkdownTable(input.bodyMd);
  if (table) {
    const colCount = table.headers.length;
    const colW = Math.max(130, Math.min(220, Math.floor(680 / colCount)));
    const padX = 28;
    const headerH = 44;
    const rowH = 42;
    const width = Math.max(520, padX * 2 + colW * colCount);
    const tableTop = 76;
    const height = tableTop + headerH + table.rows.length * rowH + 54;

    const cells: string[] = [];
    // Header background
    cells.push(
      `<rect x="${padX}" y="${tableTop}" width="${colW * colCount}" height="${headerH}" rx="10" fill="#0f766e" />`
    );
    table.headers.forEach((h, ci) => {
      const cx = padX + ci * colW + 14;
      cells.push(
        `<text x="${cx}" y="${tableTop + 27}" font-size="13.5" font-weight="700" fill="#ffffff">${escXml(trimLabel(h, 14))}</text>`
      );
    });

    table.rows.forEach((row, ri) => {
      const ry = tableTop + headerH + ri * rowH;
      const bg = ri % 2 === 0 ? '#ffffff' : '#f1f5f9';
      cells.push(
        `<rect x="${padX}" y="${ry}" width="${colW * colCount}" height="${rowH}" fill="${bg}" stroke="#e2e8f0" stroke-width="0.8" />`
      );
      row.forEach((val, ci) => {
        const cx = padX + ci * colW + 14;
        cells.push(
          `<text x="${cx}" y="${ry + 26}" font-size="12.5" font-weight="${ci === 0 ? '700' : '400'}" fill="${
            ci === 0 ? '#0f172a' : '#334155'
          }">${escXml(trimLabel(val, 15))}</text>`
        );
      });
    });

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif">
  <rect width="100%" height="100%" fill="#f8fafc" rx="16" />
  <text x="${padX}" y="40" font-size="20" font-weight="800" fill="#0f172a">${escXml(trimLabel(input.title, 24))}</text>
  <text x="${padX}" y="60" font-size="12" fill="#0f766e" font-weight="600">方案对比矩阵图 · 0 成本确定性渲染</text>
  ${cells.join('\n  ')}
  <text x="${width - padX}" y="${height - 18}" text-anchor="end" font-size="11" fill="#94a3b8">🌿 流记 · FlowNote</text>
</svg>`;
    return { svg, kind: 'table' };
  }

  // Vertical mobile-friendly flowchart
  const steps = parseFlowSteps(input.title, input.bodyMd);
  const width = 540;
  const cardW = 468;
  const cardX = 36;
  const nodeH = 56;
  const gap = 30;
  const startY = 82;
  const height = startY + steps.length * nodeH + Math.max(0, steps.length - 1) * gap + 56;
  const palette = ['#0d9488', '#0284c7', '#4f46e5', '#7c3aed', '#d97706', '#059669'];

  const items: string[] = [];
  steps.forEach((step, idx) => {
    const y = startY + idx * (nodeH + gap);
    const col = palette[idx % palette.length];
    items.push(
      `<g>
        <rect x="${cardX}" y="${y}" width="${cardW}" height="${nodeH}" rx="14" fill="#ffffff" stroke="${col}" stroke-width="1.6" />
        <circle cx="${cardX + 28}" cy="${y + nodeH / 2}" r="14" fill="${col}" />
        <text x="${cardX + 28}" y="${y + nodeH / 2 + 5}" text-anchor="middle" font-size="13" font-weight="800" fill="#ffffff">${idx + 1}</text>
        <text x="${cardX + 54}" y="${y + nodeH / 2 + 5}" font-size="14" font-weight="650" fill="#0f172a">${escXml(trimLabel(step, 26))}</text>
      </g>`
    );
    if (idx < steps.length - 1) {
      const midX = width / 2;
      const y1 = y + nodeH + 2;
      const y2 = y + nodeH + gap - 4;
      items.push(
        `<line x1="${midX}" y1="${y1}" x2="${midX}" y2="${y2}" stroke="#94a3b8" stroke-width="2" />` +
          `<polygon points="${midX - 5},${y2 - 5} ${midX + 5},${y2 - 5} ${midX},${y2 + 3}" fill="#64748b" />`
      );
    }
  });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#f0fdfa" />
      <stop offset="100%" stop-color="#eff6ff" />
    </linearGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#bgGrad)" rx="16" />
  <text x="${cardX}" y="42" font-size="20" font-weight="800" fill="#0f172a">${escXml(trimLabel(input.title, 22))}</text>
  <text x="${cardX}" y="63" font-size="12" fill="#0f766e" font-weight="600">步骤流程图 · 共 ${steps.length} 步（0 成本矢量渲染）</text>
  ${items.join('\n  ')}
  <text x="${width - cardX}" y="${height - 18}" text-anchor="end" font-size="11" fill="#94a3b8">🌿 流记 · FlowNote</text>
</svg>`;
  return { svg, kind: 'flow' };
}

export function downloadSvg(svgString: string, filename: string): void {
  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  downloadDataUrl(url, filename.endsWith('.svg') ? filename : `${filename}.svg`);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadSvgAsPng(svgString: string, filename: string): Promise<void> {
  const wMatch = svgString.match(/width="(\d+)"/);
  const hMatch = svgString.match(/height="(\d+)"/);
  const w = Number(wMatch?.[1] || 960);
  const h = Number(hMatch?.[1] || 540);
  const scale = 2;

  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    await new Promise<void>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = w * scale;
        canvas.height = h * scale;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable'));
          return;
        }
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, w, h);
        downloadDataUrl(canvas.toDataURL('image/png'), filename.endsWith('.png') ? filename : `${filename}.png`);
        resolve();
      };
      img.onerror = () => reject(new Error('SVG 渲染失败'));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function exportPrintPdf(input: {
  title: string;
  subtitle?: string;
  bodyMd: string;
  note?: string;
}): boolean {
  const win = window.open('', '_blank', 'width=860,height=720');
  if (!win) return false;
  const noteBlock = input.note?.trim()
    ? `<section class="note"><h3>📝 我的笔记</h3><div class="content">${escXml(input.note.trim())}</div></section>`
    : '';
  win.document.open();
  win.document.write(`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>${escXml(input.title)} - 流记导出</title>
<style>
  @page { size: A4; margin: 18mm 16mm; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: #16202a;
    line-height: 1.75;
    max-width: 720px;
    margin: 20px auto;
    padding: 0 18px;
  }
  .bar { display: flex; justify-content: flex-end; gap: 8px; margin-bottom: 16px; }
  .bar button { padding: 6px 14px; border-radius: 8px; border: 1px solid #1e6b4c; background: #1e6b4c; color: #fff; cursor: pointer; }
  h1 { margin: 0 0 6px; font-size: 24px; color: #0f172a; }
  .sub { font-size: 12px; color: #64748b; border-bottom: 1px solid #e2e8f0; padding-bottom: 12px; margin-bottom: 18px; }
  .content { white-space: pre-wrap; word-break: break-word; font-size: 14.5px; }
  .note { margin-top: 20px; padding: 12px 14px; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 10px; }
  .note h3 { margin: 0 0 6px; font-size: 13px; color: #1e40af; }
  footer { margin-top: 28px; padding-top: 10px; border-top: 1px dashed #cbd5e1; font-size: 11px; color: #94a3b8; }
  @media print { .bar { display: none; } body { margin: 0; padding: 0; } }
</style>
</head>
<body>
  <div class="bar"><button onclick="window.print()">🖨 打印 / 另存为 PDF</button></div>
  <h1>${escXml(input.title)}</h1>
  <div class="sub">${escXml(input.subtitle || '流记 · FlowNote 导出文档')}</div>
  <div class="content">${escXml(input.bodyMd)}</div>
  ${noteBlock}
  <footer>由「流记 · FlowNote」内置 File Harness 生成</footer>
  <script>setTimeout(function(){ window.print(); }, 250);</script>
</body>
</html>`);
  win.document.close();
  return true;
}
