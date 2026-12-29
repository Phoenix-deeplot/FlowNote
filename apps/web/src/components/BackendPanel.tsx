import { useEffect, useState } from 'react';
import {
  deleteUpload,
  patchAsset,
  triggerMcpDemoCapture,
  triggerMcpDemoDecision,
  type HealthStatus,
} from '../api';
import type { AssetItem, McpLog, ProviderPreset, PublicSettings, UploadFile } from '../types';
import { BackendConfigForm } from './BackendConfigForm';

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  return `${(bytes / 1024).toFixed(1)}KB`;
}

function renderPreviewMarkdown(asset: AssetItem): string {
  const sources = asset.sources.join(', ');
  return [
    '---',
    `asset_id: "${asset.id}"`,
    `type: "${asset.type}"`,
    `value_tier: "${asset.valueTier}"`,
    `status: "${asset.status}"`,
    `version: ${asset.version}`,
    `sources: [${sources}]`,
    '---',
    '',
    `# ${asset.title}`,
    '',
    asset.bodyMd.trim(),
  ].join('\n');
}

export function BackendPanel({
  health,
  assets,
  uploads,
  mcpLogs,
  tonightCount,
  settings,
  presets,
  onSettingsSaved,
  onToast,
  onRefresh,
}: {
  health: HealthStatus | null;
  assets: AssetItem[];
  uploads: UploadFile[];
  mcpLogs: McpLog[];
  tonightCount: number;
  settings: PublicSettings | null;
  presets: ProviderPreset[];
  onSettingsSaved: (next: PublicSettings) => void;
  onToast: (msg: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const [tab, setTab] = useState<'cards' | 'files' | 'mcp' | 'config'>('cards');
  const [selectedFile, setSelectedFile] = useState('');
  const [pushing, setPushing] = useState(false);

  useEffect(() => {
    if (!selectedFile && assets.length > 0) setSelectedFile(assets[0].id);
  }, [assets, selectedFile]);

  const activeAsset = assets.find((a) => a.id === selectedFile) || assets[0] || null;
  const engCount = assets.filter((a) => a.type === 'english_card').length;
  const docCount = assets.filter((a) => a.type === 'living_doc').length;
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3080';

  const handleToggleArchive = async (a: AssetItem) => {
    const nextStatus = a.status === 'archived' ? 'active' : 'archived';
    await patchAsset(a.id, { status: nextStatus });
    onToast(nextStatus === 'archived' ? `已归档 ${a.title}` : `已恢复 ${a.title}`);
    await onRefresh();
  };

  const handleMcpDecision = async () => {
    setPushing(true);
    try {
      await triggerMcpDemoDecision();
      onToast('已通过 POST /mcp 推送待拍板决策到左侧「记录」流');
      await onRefresh();
    } catch (err) {
      onToast(`MCP 失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPushing(false);
    }
  };

  const handleMcpCapture = async () => {
    setPushing(true);
    try {
      await triggerMcpDemoCapture();
      onToast('已通过 MCP capture 工具写入一张新卡片');
      await onRefresh();
    } catch (err) {
      onToast(`MCP capture 失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPushing(false);
    }
  };

  return (
    <aside className="backend-panel" aria-label="三控面后台管理台">
      <div className="bp-head">
        <div>
          <div className="bp-title">🖥 流记 · 后台三控台</div>
          <div className="bp-sub">
            {health?.ok
              ? `● v${health.version || '2.0'} · 卡片 ${health.assets} · 附件 ${health.uploads ?? uploads.length} · ★重点 ${health.highlights ?? 0}`
              : '正在连接后端…'}
          </div>
        </div>
        <a className="bp-arch-link" href="/architecture" target="_blank" rel="noreferrer">
          📐 架构演示页
        </a>
      </div>

      <div className="bp-tabs" role="tablist">
        <button type="button" className={tab === 'cards' ? 'active' : ''} onClick={() => setTab('cards')}>
          🗂 卡片控台 ({assets.length})
        </button>
        <button type="button" className={tab === 'files' ? 'active' : ''} onClick={() => setTab('files')}>
          📎 文件与同步流 ({uploads.length})
        </button>
        <button type="button" className={tab === 'mcp' ? 'active' : ''} onClick={() => setTab('mcp')}>
          🔌 MCP ({mcpLogs.length})
        </button>
        <button type="button" className={tab === 'config' ? 'active' : ''} onClick={() => setTab('config')}>
          ⚙ 模型与密钥
        </button>
      </div>

      <div className="bp-body">
        {tab === 'cards' && (
          <div className="bp-mcp">
            <div className="bp-stats-grid four">
              <div className="bp-stat"><div className="bp-stat-n">{docCount}</div><div className="bp-stat-k">活文档</div></div>
              <div className="bp-stat"><div className="bp-stat-n">{engCount}</div><div className="bp-stat-k">英语词卡</div></div>
              <div className="bp-stat"><div className="bp-stat-n">{health?.highlights ?? 0}</div><div className="bp-stat-k">★ 重点</div></div>
              <div className="bp-stat"><div className="bp-stat-n">{tonightCount}</div><div className="bp-stat-k">晚间复习</div></div>
            </div>

            {assets.length === 0 ? (
              <div className="bp-empty">
                One-Pass 省 Token 模式已开启：普通闲聊 0 落盘。<br />
                在左侧查一句英语、明确要求生成文档，或点击气泡「存卡片」即可在此管控。
              </div>
            ) : (
              <div className="bp-logs" style={{ padding: 0 }}>
                {assets.map((a) => (
                  <div key={a.id} className="bp-log-card">
                    <div className="bp-log-head">
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <span className={`tier-tag ${a.valueTier === 'L2' ? 'l2' : 'l1'}`}>
                          {a.type === 'english_card' ? '英语 2.0' : a.valueTier} · v{a.version}
                        </span>
                        {a.hasHighlight && <span className="star-chip">★ 重点×1.6</span>}
                      </div>
                      <button type="button" className="link-btn" onClick={() => void handleToggleArchive(a)}>
                        {a.status === 'archived' ? '恢复' : '归档'}
                      </button>
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 2 }}>{a.title}</div>
                    <div className="bp-log-meta">{a.filePath} · seq:[{a.sources.join(',')}]</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'files' && (
          <div className="bp-sync-split">
            <div className="bp-tree">
              <div className="bp-tree-root">📁 e:/AI-Notes/zt/</div>
              {assets.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className={`bp-file-btn ${activeAsset?.id === a.id ? 'active' : ''}`}
                  onClick={() => setSelectedFile(a.id)}
                >
                  <span>📄 {a.filePath}</span>
                  <span className={`bp-file-ver ${a.valueTier === 'L2' ? 'l2' : 'l1'}`}>v{a.version}</span>
                </button>
              ))}
              <div className="bp-tree-root" style={{ marginTop: 10 }}>📎 独立附件 ({uploads.length})</div>
              {uploads.map((u) => (
                <div key={u.name} className="bp-upload-row">
                  <a href={u.url} target="_blank" rel="noreferrer" className="bp-upload-name">
                    {u.kind === 'image' ? '🖼' : '🎙'} {u.name.slice(0, 18)}
                  </a>
                  <span style={{ fontSize: 10, color: 'var(--ink-3)' }}>{fmtSize(u.size)}</span>
                  <button
                    type="button"
                    className="link-btn danger"
                    onClick={() => void deleteUpload(u.name).then(onRefresh)}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>

            <div className="bp-preview">
              <div className="bp-preview-bar">
                <span>{activeAsset ? `e:/AI-Notes/zt/${activeAsset.filePath}` : 'Markdown 投影预览'}</span>
                <span>Value-Only Sync</span>
              </div>
              <pre className="bp-code">
                {activeAsset ? renderPreviewMarkdown(activeAsset) : '# 暂无同步卡片，普通闲聊不会污染电脑目录。'}
              </pre>
            </div>
          </div>
        )}

        {tab === 'mcp' && (
          <div className="bp-mcp">
            <div className="bp-mcp-card">
              <div className="bp-mcp-card-title">对外 MCP Server（5 个工具）</div>
              <div className="scene-tags" style={{ marginBottom: 10 }}>
                <span className="mcp-tool-chip">memory_search</span>
                <span className="mcp-tool-chip">asset_get</span>
                <span className="mcp-tool-chip">handoff_get</span>
                <span className="mcp-tool-chip">progress_report</span>
                <span className="mcp-tool-chip new">capture</span>
              </div>
              <div className="bp-mcp-actions">
                <button type="button" className="bp-btn-violet" disabled={pushing} onClick={() => void handleMcpDecision()}>
                  🖥 模拟 Codex 推送待拍板
                </button>
                <button type="button" className="bp-btn-outline" disabled={pushing} onClick={() => void handleMcpCapture()}>
                  📥 模拟 MCP 写入卡片
                </button>
              </div>
            </div>

            <div className="snippet-box">
              <div className="snippet-title">~/.codex/config.toml</div>
              <pre>{`[mcp_servers.flownote]\nurl = "${origin}/mcp"`}</pre>
            </div>

            <div className="snippet-title">最近 MCP 调用日志（{mcpLogs.length}）</div>
            <div className="bp-logs" style={{ padding: 0 }}>
              {mcpLogs.length === 0 ? (
                <div className="empty-inline">点击上方测试按钮或用 Codex 调用后将实时记录在此。</div>
              ) : (
                mcpLogs.map((l) => (
                  <div key={l.id} className="bp-log-card">
                    <div className="bp-log-head">
                      <span className="tier-tag l1">{l.toolName}</span>
                      <span className="bp-log-meta">{l.status} · {l.durationMs}ms · {l.createdAt.slice(11, 19)}</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-2)' }}>{l.summary}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
        {tab === 'config' && (
          <div className="bp-mcp">
            {settings ? (
              <BackendConfigForm
                settings={settings}
                presets={presets}
                onSaved={onSettingsSaved}
                onToast={onToast}
              />
            ) : (
              <div className="bp-empty">正在加载后端配置…</div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
