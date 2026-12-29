import { useEffect, useMemo, useState } from 'react';
import { generateExportOutline, getApiBaseUrl } from '../api';
import {
  buildDiagramSvg,
  buildMindmapSvg,
  downloadDataUrl,
  downloadMarkdown,
  downloadSvg,
  downloadSvgAsPng,
  exportPrintPdf,
  renderCardToPngDataUrl,
  type CardTheme,
} from '../utils/exportHarness';

export type ExportTarget = {
  title: string;
  tag: string;
  body: string;
  note?: string;
  highlights?: string[];
  sharePath: string;
  filename: string;
};

const THEMES: Array<{ key: CardTheme; label: string }> = [
  { key: 'mint', label: '🌿 清风' },
  { key: 'xiaohongshu', label: '📕 小红书' },
  { key: 'dark', label: '🌙 暗夜' },
  { key: 'english', label: '🔤 词卡' },
];

type OutlineCacheEntry = {
  outlineMd: string;
  engine: 'llm' | 'local_algo';
  model: string;
};

export function ExportModal({
  target,
  onClose,
  onToast,
}: {
  target: ExportTarget | null;
  onClose: () => void;
  onToast: (msg: string) => void;
}) {
  const [mode, setMode] = useState<'menu' | 'image' | 'mindmap' | 'diagram'>('menu');
  const [theme, setTheme] = useState<CardTheme>('mint');
  const [busy, setBusy] = useState(false);

  // Cached AI-refined outlines per target+kind so we never waste tokens twice
  const [outlineCache, setOutlineCache] = useState<Record<string, OutlineCacheEntry>>({});
  const [useRefined, setUseRefined] = useState<{ mindmap: boolean; diagram: boolean }>({
    mindmap: false,
    diagram: false,
  });
  const [refiningKind, setRefiningKind] = useState<'mindmap' | 'diagram' | null>(null);
  const [editingKind, setEditingKind] = useState<'mindmap' | 'diagram' | null>(null);

  useEffect(() => {
    setMode('menu');
    setEditingKind(null);
    setUseRefined({ mindmap: false, diagram: false });
  }, [target?.sharePath]);

  const cacheKey = (kind: 'mindmap' | 'diagram') => `${target?.sharePath || ''}::${kind}`;
  const mmCache = target ? outlineCache[cacheKey('mindmap')] : undefined;
  const dgCache = target ? outlineCache[cacheKey('diagram')] : undefined;

  const activeMindmapBody = target
    ? useRefined.mindmap && mmCache
      ? mmCache.outlineMd
      : target.body
    : '';
  const activeDiagramBody = target
    ? useRefined.diagram && dgCache
      ? dgCache.outlineMd
      : target.body
    : '';

  const shareUrl = useMemo(() => {
    if (!target || typeof window === 'undefined') return '';
    const base = getApiBaseUrl();
    return base ? `${base}${target.sharePath}` : `${window.location.origin}${target.sharePath}`;
  }, [target]);

  const cardPngUrl = useMemo(() => {
    if (!target || mode !== 'image') return '';
    return renderCardToPngDataUrl({
      title: target.title,
      tag: target.tag,
      body: target.body,
      note: target.note,
      highlights: target.highlights,
      footer: new Date().toISOString().slice(0, 10),
      theme,
    });
  }, [target, mode, theme]);

  const mindmapSvg = useMemo(() => {
    if (!target || mode !== 'mindmap') return '';
    return buildMindmapSvg({ title: target.title, bodyMd: activeMindmapBody });
  }, [target, mode, activeMindmapBody]);

  const diagram = useMemo(() => {
    if (!target || mode !== 'diagram') return null;
    return buildDiagramSvg({ title: target.title, bodyMd: activeDiagramBody });
  }, [target, mode, activeDiagramBody]);

  if (!target) return null;

  const safeBase = target.filename.replace(/[^\w\u4e00-\u9fa5-]+/g, '-').slice(0, 40) || 'flownote';

  const handleRefineOutline = async (kind: 'mindmap' | 'diagram', force = false) => {
    const key = cacheKey(kind);
    if (!force && outlineCache[key]) {
      setUseRefined((prev) => ({ ...prev, [kind]: true }));
      return;
    }
    setRefiningKind(kind);
    try {
      const res = await generateExportOutline({
        title: target.title,
        body: target.body,
        kind,
      });
      setOutlineCache((prev) => ({
        ...prev,
        [key]: { outlineMd: res.outlineMd, engine: res.engine, model: res.model },
      }));
      setUseRefined((prev) => ({ ...prev, [kind]: true }));
      onToast(
        res.engine === 'llm'
          ? `✨ 已由 ${res.model} 精炼提纲`
          : '⚡ 已用本地 TextRank 提炼精简要点'
      );
    } catch (err) {
      onToast(`精炼失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRefiningKind(null);
    }
  };

  const handleUpdateOutlineText = (kind: 'mindmap' | 'diagram', nextText: string) => {
    const key = cacheKey(kind);
    setOutlineCache((prev) => ({
      ...prev,
      [key]: {
        outlineMd: nextText,
        engine: prev[key]?.engine || 'local_algo',
        model: prev[key]?.model || '手动微调',
      },
    }));
    setUseRefined((prev) => ({ ...prev, [kind]: true }));
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      onToast('已复制只读分享链接');
    } catch {
      onToast(`复制失败，链接：${shareUrl}`);
    }
  };

  const handleDownloadMd = () => {
    const parts = [`# ${target.title}`, '', target.body.trim()];
    if (target.note?.trim()) {
      parts.push('', '## 我的笔记', target.note.trim());
    }
    if (target.highlights && target.highlights.length > 0) {
      parts.push('', '## ★ 标记重点', ...target.highlights.map((h) => `- ${h}`));
    }
    downloadMarkdown(`${safeBase}.md`, parts.join('\n'));
    onToast('已下载 Markdown (.md)');
  };

  const handleExportPdf = () => {
    const ok = exportPrintPdf({
      title: target.title,
      subtitle: `${target.tag} · ${new Date().toISOString().slice(0, 10)}`,
      bodyMd: target.body,
      note: target.note,
    });
    if (!ok) {
      onToast('浏览器拦截了弹窗，请允许弹窗或打开分享页打印 PDF');
    } else {
      onToast('已打开打印预览，选择「另存为 PDF」即可');
    }
  };

  const handleSvgToPng = async (svg: string, suffix: string, label: string) => {
    setBusy(true);
    try {
      await downloadSvgAsPng(svg, `${safeBase}-${suffix}.png`);
      onToast(`已下载${label} PNG`);
    } catch (err) {
      onToast(`导出失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const renderOutlineToolbar = (kind: 'mindmap' | 'diagram') => {
    const cached = kind === 'mindmap' ? mmCache : dgCache;
    const refinedOn = useRefined[kind] && Boolean(cached);
    const isBusy = refiningKind === kind;
    const isEditing = editingKind === kind;

    return (
      <>
        <div className="outline-bar">
          <button
            type="button"
            className="outline-ai-btn"
            disabled={isBusy}
            onClick={() => void handleRefineOutline(kind, Boolean(cached))}
          >
            {isBusy ? '精炼中…' : cached ? '↻ 重新精炼' : '✨ AI 精炼概括'}
          </button>

          {cached && (
            <button
              type="button"
              className="outline-sub-btn"
              onClick={() => setUseRefined((prev) => ({ ...prev, [kind]: !prev[kind] }))}
            >
              {refinedOn ? '切换原文' : '切换精炼版'}
            </button>
          )}

          <button
            type="button"
            className={`outline-sub-btn ${isEditing ? 'active' : ''}`}
            onClick={() => {
              if (!cached) {
                handleUpdateOutlineText(kind, target.body);
              }
              setEditingKind(isEditing ? null : kind);
            }}
          >
            微调
          </button>

          {cached && (
            <span className="outline-model-tag">
              {cached.engine === 'llm' ? '✨' : '⚡'} {cached.model.split('/').pop()}
            </span>
          )}
        </div>

        {isEditing && (
          <textarea
            className="outline-editor"
            rows={5}
            value={kind === 'mindmap' ? activeMindmapBody : activeDiagramBody}
            onChange={(e) => handleUpdateOutlineText(kind, e.target.value)}
            placeholder={
              kind === 'mindmap'
                ? '## 分支1\n- 要点A\n- 要点B'
                : '步骤1 -> 步骤2 -> 步骤3（或粘贴 Markdown 表格）'
            }
          />
        )}
      </>
    );
  };

  return (
    <div className="modal-backdrop export-backdrop" onClick={onClose}>
      <div className="modal-card export-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h3>📤 分享 / 出图工坊</h3>
            <div className="export-sub">{target.title}</div>
          </div>
          <button type="button" className="icon-btn sm" onClick={onClose} aria-label="关闭">×</button>
        </div>

        <div className="export-tabs export-tabs-4">
          <button type="button" className={mode === 'menu' ? 'active' : ''} onClick={() => setMode('menu')}>
            快捷输出
          </button>
          <button type="button" className={mode === 'image' ? 'active' : ''} onClick={() => setMode('image')}>
            🖼 长图
          </button>
          <button type="button" className={mode === 'mindmap' ? 'active' : ''} onClick={() => setMode('mindmap')}>
            🧠 导图
          </button>
          <button type="button" className={mode === 'diagram' ? 'active' : ''} onClick={() => setMode('diagram')}>
            📊 流程图
          </button>
        </div>

        {mode === 'menu' && (
          <div className="export-grid">
            <div className="export-tip">
              ✨ <strong>免费千问精炼提纲</strong>：在「导图 / 流程图」点 <strong>AI 精炼概括</strong>，可将长回答浓缩成清晰节点（支持微调提纲实时重绘）。
            </div>
            <div className="export-link-box">
              <input type="text" readOnly value={shareUrl} aria-label="分享链接" />
              <button type="button" className="send-btn sm" onClick={() => void handleCopyLink()}>
                🔗 复制
              </button>
              <a href={target.sharePath} target="_blank" rel="noreferrer" className="link-btn">
                打开
              </a>
            </div>

            <button type="button" className="export-action" onClick={() => setMode('mindmap')}>
              <span className="ea-ico">🧠</span>
              <div>
                <div className="ea-title">矢量思维导图（支持 AI 精炼）</div>
                <div className="ea-desc">免费千问/轻量模型概括分支，支持微调与 PNG/SVG 导出</div>
              </div>
            </button>

            <button type="button" className="export-action" onClick={() => setMode('diagram')}>
              <span className="ea-ico">📊</span>
              <div>
                <div className="ea-title">流程图 / 方案对比图（支持 AI 精炼）</div>
                <div className="ea-desc">自动识别表格或箭头流程，可一键浓缩为清晰步骤图</div>
              </div>
            </button>

            <button type="button" className="export-action" onClick={() => setMode('image')}>
              <span className="ea-ico">🖼️</span>
              <div>
                <div className="ea-title">4 套模板精美长图 PNG</div>
                <div className="ea-desc">清风笔记 / 小红书风 / 暗夜极客 / 英语词卡</div>
              </div>
            </button>

            <button type="button" className="export-action" onClick={handleDownloadMd}>
              <span className="ea-ico">📄</span>
              <div>
                <div className="ea-title">下载 Markdown (.md)</div>
                <div className="ea-desc">保留完整结构、重点标记与个人笔记</div>
              </div>
            </button>

            <button type="button" className="export-action" onClick={handleExportPdf}>
              <span className="ea-ico">📑</span>
              <div>
                <div className="ea-title">导出打印级 PDF</div>
                <div className="ea-desc">排版为 A4 文档并唤起系统「另存为 PDF」</div>
              </div>
            </button>
          </div>
        )}

        {mode === 'image' && (
          <div className="export-preview-pane">
            <div className="theme-pills">
              {THEMES.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className={theme === t.key ? 'active' : ''}
                  onClick={() => setTheme(t.key)}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="export-img-wrap">
              <img src={cardPngUrl} alt={target.title} />
            </div>
            <div className="export-preview-actions">
              <button
                type="button"
                className="send-btn"
                onClick={() => {
                  downloadDataUrl(cardPngUrl, `${safeBase}-${theme}.png`);
                  onToast('已下载长图 PNG');
                }}
              >
                ⬇ 下载 PNG 长图
              </button>
              <button type="button" className="act-btn" onClick={() => void handleCopyLink()}>
                🔗 复制分享链接
              </button>
            </div>
          </div>
        )}

        {mode === 'mindmap' && (
          <div className="export-preview-pane">
            {renderOutlineToolbar('mindmap')}
            <div className="mindmap-box" dangerouslySetInnerHTML={{ __html: mindmapSvg }} />
            <div className="export-preview-actions">
              <button
                type="button"
                className="send-btn"
                disabled={busy}
                onClick={() => void handleSvgToPng(mindmapSvg, 'mindmap', '思维导图')}
              >
                {busy ? '渲染中…' : '⬇ 下载导图 PNG'}
              </button>
              <button
                type="button"
                className="act-btn"
                onClick={() => {
                  downloadSvg(mindmapSvg, `${safeBase}-mindmap.svg`);
                  onToast('已下载导图 SVG');
                }}
              >
                ⬇ 下载 SVG
              </button>
            </div>
          </div>
        )}

        {mode === 'diagram' && diagram && (
          <div className="export-preview-pane">
            {renderOutlineToolbar('diagram')}
            <div className="diagram-badge">
              {diagram.kind === 'table' ? '已自动识别为：方案对比矩阵图' : '已自动识别为：竖向步骤流程图'}
            </div>
            <div className="mindmap-box" dangerouslySetInnerHTML={{ __html: diagram.svg }} />
            <div className="export-preview-actions">
              <button
                type="button"
                className="send-btn"
                disabled={busy}
                onClick={() =>
                  void handleSvgToPng(
                    diagram.svg,
                    diagram.kind,
                    diagram.kind === 'table' ? '对比矩阵图' : '流程图'
                  )
                }
              >
                {busy ? '渲染中…' : '⬇ 下载高清 PNG'}
              </button>
              <button
                type="button"
                className="act-btn"
                onClick={() => {
                  downloadSvg(diagram.svg, `${safeBase}-${diagram.kind}.svg`);
                  onToast('已下载 SVG');
                }}
              >
                ⬇ 下载 SVG
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
