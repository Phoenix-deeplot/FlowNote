import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const MAX_PDF_PAGES = 40;
const MAX_PDF_CHARS = 26000;

export type PdfExtractResult =
  | { kind: 'text'; text: string; pages: number; extractedPages: number }
  | { kind: 'scanned_image'; blob: Blob; pages: number };

export async function extractPdfFile(file: File): Promise<PdfExtractResult> {
  const buf = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
  const pdf = await loadingTask.promise;

  try {
    const totalPages = pdf.numPages;
    const limitPages = Math.min(totalPages, MAX_PDF_PAGES);
    const parts: string[] = [];
    let totalChars = 0;

    for (let p = 1; p <= limitPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const lines: string[] = [];
      let curLine = '';
      for (const item of content.items) {
        if (!('str' in item)) continue;
        curLine += item.str;
        if (item.hasEOL) {
          const clean = curLine.trim();
          if (clean) lines.push(clean);
          curLine = '';
        }
      }
      if (curLine.trim()) lines.push(curLine.trim());
      const pageText = lines.join('\n').trim();
      if (pageText) {
        const block = `## 第 ${p} 页\n\n${pageText}`;
        parts.push(block);
        totalChars += block.length;
        if (totalChars >= MAX_PDF_CHARS) break;
      }
    }

    const combined = parts.join('\n\n').slice(0, MAX_PDF_CHARS).trim();
    const meaningfulLen = combined.replace(/## 第 \d+ 页|\s+/g, '').length;

    if (meaningfulLen >= 30) {
      return {
        kind: 'text',
        text: combined,
        pages: totalPages,
        extractedPages: Math.min(limitPages, parts.length || 1),
      };
    }

    // Scanned / image-only PDF fallback: render page 1 to JPEG for vision model OCR
    const page1 = await pdf.getPage(1);
    const baseVp = page1.getViewport({ scale: 1 });
    const targetScale = Math.min(2, Math.max(1.2, 1400 / Math.max(baseVp.width, baseVp.height)));
    const viewport = page1.getViewport({ scale: targetScale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建 Canvas 渲染扫描页');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page1.render({ canvas, canvasContext: ctx, viewport }).promise;
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('扫描页导出图片失败'))),
        'image/jpeg',
        0.85
      );
    });
    return { kind: 'scanned_image', blob, pages: totalPages };
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}
