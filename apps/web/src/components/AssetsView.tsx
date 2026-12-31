import { useEffect, useState } from 'react';
import { deleteAsset, deleteUpload, isNativeApp, patchAsset, refineAsset, resolveApiUrl, searchAssets, speakEnglish } from '../api';
import type { AssetItem, UploadFile } from '../types';
import { IconDownload, IconFile } from './Icons';
import { MarkdownText } from './MarkdownText';
import { SwipeToDelete } from './SwipeToDelete';

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

type EditDraft = {
  title: string;
  summary: string;
  project: string;
  bodyMd: string;
  rejectedText: string;
  userNote: string;
  // English Card 2.0 fields
  headword: string;
  scenarioZh: string;
  expression: string;
  collocationsText: string;
  sceneTagsText: string;
};

export function AssetsView({
  assets,
  uploads,
  initialSelectedId,
  onClearSelected,
  onJumpMessage,
  onRefreshUploads,
  onExportAsset,
  onPreviewImage,
  onToast,
}: {
  assets: AssetItem[];
  uploads: UploadFile[];
  initialSelectedId: string;
  onClearSelected: () => void;
  onJumpMessage: (seq: number) => void;
  onRefreshUploads: () => Promise<void>;
  onExportAsset: (asset: AssetItem) => void;
  onPreviewImage: (url: string) => void;
  onToast: (msg: string) => void;
}) {
  const [view, setView] = useState<'all' | 'english' | 'files'>('all');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AssetItem[] | null>(null);
  const [openId, setOpenId] = useState(initialSelectedId);
  const [editingId, setEditingId] = useState('');
  const [draft, setDraft] = useState<EditDraft | null>(null);
  const [savingId, setSavingId] = useState('');
  const [refiningId, setRefiningId] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState('');
  const [quickNoteId, setQuickNoteId] = useState('');
  const [quickNoteText, setQuickNoteText] = useState('');

  useEffect(() => {
    if (initialSelectedId) {
      setView('all');
      setOpenId(initialSelectedId);
      onClearSelected();
    }
  }, [initialSelectedId, onClearSelected]);

  useEffect(() => {
    const q = query.trim();
    if (!q || view === 'files') {
      setResults(null);
      return;
    }
    const timer = window.setTimeout(() => {
      searchAssets(q)
        .then(setResults)
        .catch(() => setResults([]));
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query, view]);

  const cardList = (results ?? assets).filter((a) =>
    view === 'english' ? a.type === 'english_card' : true
  );
  const engCount = assets.filter((a) => a.type === 'english_card').length;

  const handleDeleteUpload = async (name: string) => {
    await deleteUpload(name);
    onToast(`已删除附件 ${name}`);
    await onRefreshUploads();
  };

  const startEdit = (a: AssetItem) => {
    const ec = a.data?.englishCard;
    setEditingId(a.id);
    setConfirmDeleteId('');
    setQuickNoteId('');
    setDraft({
      title: a.title,
      summary: a.summary,
      project: a.project,
      bodyMd: a.bodyMd,
      rejectedText: a.rejectedOptions.join('\n'),
      userNote: typeof a.data?.userNote === 'string' ? a.data.userNote : '',
      headword: ec?.headword || '',
      scenarioZh: ec?.scenarioZh || '',
      expression: ec?.expression || '',
      collocationsText: (ec?.collocations || []).join(', '),
      sceneTagsText: (ec?.sceneTags || []).join(', '),
    });
  };

  const saveEdit = async (a: AssetItem) => {
    if (!draft) return;
    setSavingId(a.id);
    try {
      const isEng = a.type === 'english_card' && Boolean(a.data?.englishCard);
      const rejectedOptions = draft.rejectedText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      await patchAsset(a.id, {
        title: draft.title.trim() || a.title,
        summary: isEng ? draft.expression.trim() || draft.summary.trim() : draft.summary.trim(),
        project: draft.project.trim() || a.project,
        bodyMd: draft.bodyMd,
        rejectedOptions,
        userNote: draft.userNote,
        expectedVersion: a.version,
        origin: isNativeApp() ? 'mobile' : 'web',
        ...(isEng
          ? {
              englishCard: {
                headword: draft.headword.trim(),
                scenarioZh: draft.scenarioZh.trim(),
                expression: draft.expression.trim(),
                collocations: draft.collocationsText
                  .split(/[,，/]+/)
                  .map((s) => s.trim())
                  .filter(Boolean),
                sceneTags: draft.sceneTagsText
                  .split(/[,，\s#]+/)
                  .map((s) => s.trim())
                  .filter(Boolean),
              },
            }
          : {}),
      });
      setEditingId('');
      setDraft(null);
      if (query.trim()) setResults(await searchAssets(query.trim()));
      await onRefreshUploads();
      onToast('✓ 已保存修改并同步更新索引');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('VERSION_CONFLICT') || msg.includes('409')) {
        if (query.trim()) setResults(await searchAssets(query.trim()));
        await onRefreshUploads();
        onToast('⚠️ 电脑端刚刚更新了此卡片，已刷新最新版本，请核对后再保存');
      } else {
        onToast(`保存失败：${msg}`);
      }
    } finally {
      setSavingId('');
    }
  };

  const saveQuickNote = async (a: AssetItem) => {
    setSavingId(a.id);
    try {
      await patchAsset(a.id, {
        userNote: quickNoteText,
        expectedVersion: a.version,
        origin: isNativeApp() ? 'mobile' : 'web',
      });
      setQuickNoteId('');
      if (query.trim()) setResults(await searchAssets(query.trim()));
      await onRefreshUploads();
      onToast('📝 个人笔记已保存（AI 合并时不会被覆盖）');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('VERSION_CONFLICT') || msg.includes('409')) {
        if (query.trim()) setResults(await searchAssets(query.trim()));
        await onRefreshUploads();
        onToast('⚠️ 电脑端刚刚更新了此卡片，已刷新最新版本，请核对后再保存');
      } else {
        onToast(`保存笔记失败：${msg}`);
      }
    } finally {
      setSavingId('');
    }
  };

  const handleRefine = async (a: AssetItem) => {
    setRefiningId(a.id);
    try {
      const res = await refineAsset(a.id);
      if (query.trim()) setResults(await searchAssets(query.trim()));
      await onRefreshUploads();
      onToast(
        res.engine === 'llm'
          ? '✨ 已用 AI 深度润色（个人笔记已完整保留）'
          : '未配置 LLM API Key，已用本地规则保留原卡片'
      );
    } catch (err) {
      onToast(`润色失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRefiningId('');
    }
  };

  const confirmDelete = async (id: string) => {
    try {
      await deleteAsset(id);
      setConfirmDeleteId('');
      if (openId === id) setOpenId('');
      if (results) setResults(results.filter((r) => r.id !== id));
      await onRefreshUploads();
      onToast('🗑 已删除卡片');
    } catch (err) {
      onToast(`删除失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="panel-scroll">
      <div className="filter-row cards-seg">
        <button type="button" className={`f-pill ${view === 'all' ? 'active' : ''}`} onClick={() => setView('all')}>
          全部卡片 ({assets.length})
        </button>
        <button type="button" className={`f-pill ${view === 'english' ? 'active' : ''}`} onClick={() => setView('english')}>
          🔤 英语词群 ({engCount})
        </button>
        <button type="button" className={`f-pill ${view === 'files' ? 'active' : ''}`} onClick={() => setView('files')}>
          📎 附件文件 ({uploads.length})
        </button>
      </div>

      {view === 'files' ? (
        uploads.length === 0 ? (
          <div className="empty-inline">
            暂无独立附件文件。在「记录」发送拍照图片或长按语音后会自动归集到这里。
          </div>
        ) : (
          <div className="file-list">
            {uploads.map((f) => (
              <SwipeToDelete key={f.name} onDelete={() => handleDeleteUpload(f.name)}>
                <div className="file-card">
                  <div className="file-card-top">
                    <span className="tier-tag l1">{f.kind === 'image' ? '🖼 图片' : f.kind === 'audio' ? '🎙 语音' : '📄 文件'}</span>
                    <span className="asset-path">{fmtSize(f.size)} · {f.createdAt.slice(5, 16).replace('T', ' ')}</span>
                  </div>
                  {f.kind === 'image' && (
                    <img
                      src={resolveApiUrl(f.url)}
                      alt={f.name}
                      className="file-thumb"
                      onClick={() => onPreviewImage(resolveApiUrl(f.url))}
                    />
                  )}
                  {f.kind === 'audio' && <audio src={resolveApiUrl(f.url)} controls preload="metadata" style={{ width: '100%', height: 34 }} />}
                  <div className="file-card-foot">
                    <span className="asset-path">{f.name}</span>
                    <div style={{ display: 'flex', gap: 10 }}>
                      <a href={resolveApiUrl(f.url)} download={f.name} className="link-btn">下载</a>
                      <button type="button" className="link-btn danger" onClick={() => void handleDeleteUpload(f.name)}>
                        删除
                      </button>
                    </div>
                  </div>
                </div>
              </SwipeToDelete>
            ))}
          </div>
        )
      ) : (
        <>
          <div className="search-row">
            <input
              type="search"
              className="search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={view === 'english' ? '检索英语表达、场景标签、搭配…' : '检索卡片、活文档、否决方案…'}
            />
          </div>

          {cardList.length === 0 ? (
            <div className="empty-inline">
              暂无匹配卡片。在「记录」中查英语、明确生成文档，或点击气泡「存卡片」即可沉淀到这里。
            </div>
          ) : (
            <>
              <div className="swipe-tip-row">← 左滑卡片或附件可快速删除</div>
              <div className="asset-list">
                {cardList.map((a) => {
                  const isOpen = openId === a.id;
                  const ec = a.data?.englishCard;
                  return (
                    <SwipeToDelete
                      key={a.id}
                      disabled={editingId === a.id}
                      onDelete={() => confirmDelete(a.id)}
                    >
                      <div
                        className={`asset-card ${isOpen ? 'open' : ''}`}
                        onClick={() => setOpenId(isOpen ? '' : a.id)}
                      >
                    <div className="asset-card-top">
                      <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                        <span className={`tier-tag ${a.valueTier === 'L2' ? 'l2' : 'l1'}`}>
                          {a.type === 'english_card' ? '英语 2.0' : a.valueTier} · v{a.version}
                        </span>
                        {a.hasHighlight && <span className="star-chip">★ 重点</span>}
                      </div>
                      <span className="asset-path desktop-path">{a.filePath}</span>
                    </div>
                    <div className="asset-title">{a.title}</div>
                    <div className="asset-summary">{a.summary}</div>

                    {ec && ec.sceneTags?.length > 0 && (
                      <div className="scene-tags">
                        {ec.sceneTags.map((tg) => (
                          <span key={tg} className="scene-tag">#{tg}</span>
                        ))}
                      </div>
                    )}

                    {isOpen && (
                      <div className="asset-body" onClick={(e) => e.stopPropagation()}>
                        {editingId === a.id && draft ? (
                          <div className="edit-box">
                            <label className="edit-label">标题</label>
                            <input
                              className="edit-input"
                              value={draft.title}
                              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                            />

                            {ec ? (
                              <>
                                <label className="edit-label">词头 (Headword)</label>
                                <input
                                  className="edit-input"
                                  value={draft.headword}
                                  onChange={(e) => setDraft({ ...draft, headword: e.target.value })}
                                />
                                <label className="edit-label">中文场景（复习正面）</label>
                                <input
                                  className="edit-input"
                                  value={draft.scenarioZh}
                                  onChange={(e) => setDraft({ ...draft, scenarioZh: e.target.value })}
                                />
                                <label className="edit-label">地道表达（复习背面）</label>
                                <input
                                  className="edit-input"
                                  value={draft.expression}
                                  onChange={(e) => setDraft({ ...draft, expression: e.target.value })}
                                />
                                <label className="edit-label">高频搭配（逗号或斜杠分隔）</label>
                                <input
                                  className="edit-input"
                                  value={draft.collocationsText}
                                  onChange={(e) => setDraft({ ...draft, collocationsText: e.target.value })}
                                />
                                <label className="edit-label">场景标签（逗号分隔）</label>
                                <input
                                  className="edit-input"
                                  value={draft.sceneTagsText}
                                  onChange={(e) => setDraft({ ...draft, sceneTagsText: e.target.value })}
                                />
                              </>
                            ) : (
                              <>
                                <div className="edit-row-2">
                                  <div>
                                    <label className="edit-label">项目分类</label>
                                    <input
                                      className="edit-input"
                                      value={draft.project}
                                      onChange={(e) => setDraft({ ...draft, project: e.target.value })}
                                    />
                                  </div>
                                  <div>
                                    <label className="edit-label">摘要</label>
                                    <input
                                      className="edit-input"
                                      value={draft.summary}
                                      onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
                                    />
                                  </div>
                                </div>
                                <label className="edit-label">正文 Markdown</label>
                                <textarea
                                  className="edit-textarea"
                                  rows={7}
                                  value={draft.bodyMd}
                                  onChange={(e) => setDraft({ ...draft, bodyMd: e.target.value })}
                                />
                                <label className="edit-label">被否决方案（每行一条）</label>
                                <textarea
                                  className="edit-textarea"
                                  rows={2}
                                  value={draft.rejectedText}
                                  onChange={(e) => setDraft({ ...draft, rejectedText: e.target.value })}
                                />
                              </>
                            )}

                            <label className="edit-label">📝 我的笔记（独立保存，AI 合并时不覆盖）</label>
                            <textarea
                              className="edit-textarea note"
                              rows={3}
                              placeholder="写下你的补充理解、疑问或使用心得…"
                              value={draft.userNote}
                              onChange={(e) => setDraft({ ...draft, userNote: e.target.value })}
                            />

                            <div className="edit-actions">
                              <button
                                type="button"
                                className="send-btn sm"
                                disabled={savingId === a.id}
                                onClick={() => void saveEdit(a)}
                              >
                                {savingId === a.id ? '保存中…' : '💾 保存修改'}
                              </button>
                              <button
                                type="button"
                                className="act-btn"
                                onClick={() => {
                                  setEditingId('');
                                  setDraft(null);
                                }}
                              >
                                取消
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            {ec ? (
                              <div className="eng2-box">
                                <div className="eng2-head">
                                  <div>
                                    <div className="eng2-word">{ec.headword}</div>
                                    {ec.phonetic && <div className="eng2-phon">{ec.phonetic} · {ec.register}</div>}
                                  </div>
                                  <div style={{ display: 'flex', gap: 6 }}>
                                    <button type="button" className="speak-btn" onClick={() => speakEnglish(ec.expression, 'en-US')}>
                                      🔊 美
                                    </button>
                                    <button type="button" className="speak-btn" onClick={() => speakEnglish(ec.expression, 'en-GB')}>
                                      🔊 英
                                    </button>
                                  </div>
                                </div>
                                <div className="eng2-sec"><strong>场景：</strong>{ec.scenarioZh}</div>
                                <div className="eng2-sec"><strong>表达：</strong>{ec.expression}</div>
                                {ec.collocations?.length > 0 && (
                                  <div className="eng2-sec"><strong>搭配：</strong>{ec.collocations.join(' · ')}</div>
                                )}
                                {ec.synonyms?.length > 0 && (
                                  <div className="eng2-sec">
                                    <strong>同义：</strong>
                                    <ul style={{ margin: '4px 0 0', paddingLeft: 16 }}>
                                      {ec.synonyms.map((s, idx) => (
                                        <li key={idx}><b>{s.expr}</b>（{s.register}）{s.note ? `：${s.note}` : ''}</li>
                                      ))}
                                    </ul>
                                  </div>
                                )}
                                {ec.antonyms?.length > 0 && (
                                  <div className="eng2-sec"><strong>反义：</strong>{ec.antonyms.join(' / ')}</div>
                                )}
                                {ec.examples?.length > 0 && (
                                  <div className="eng2-sec">
                                    <strong>例句：</strong>
                                    {ec.examples.map((ex, idx) => (
                                      <div key={idx} className="eng2-ex">• {ex}</div>
                                    ))}
                                  </div>
                                )}
                                {a.relatedEnglish && a.relatedEnglish.length > 0 && (
                                  <div className="eng2-related">
                                    <strong>🔗 关联已存词卡：</strong>
                                    <div className="scene-tags">
                                      {a.relatedEnglish.map((rel) => (
                                        <button
                                          key={rel.id}
                                          type="button"
                                          className="rel-chip"
                                          onClick={() => setOpenId(rel.id)}
                                        >
                                          {rel.title}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <MarkdownText content={a.bodyMd} />
                            )}

                            {quickNoteId === a.id ? (
                              <div className="quick-note-box">
                                <textarea
                                  className="edit-textarea note"
                                  rows={2}
                                  placeholder="随手记一条你的批注…"
                                  value={quickNoteText}
                                  onChange={(e) => setQuickNoteText(e.target.value)}
                                />
                                <div className="edit-actions">
                                  <button
                                    type="button"
                                    className="send-btn sm"
                                    disabled={savingId === a.id}
                                    onClick={() => void saveQuickNote(a)}
                                  >
                                    保存笔记
                                  </button>
                                  <button type="button" className="act-btn" onClick={() => setQuickNoteId('')}>
                                    取消
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="user-note-box">
                                <div className="user-note-head">
                                  <span>📝 我的笔记</span>
                                  <button
                                    type="button"
                                    className="link-btn"
                                    onClick={() => {
                                      setQuickNoteId(a.id);
                                      setQuickNoteText(typeof a.data?.userNote === 'string' ? a.data.userNote : '');
                                    }}
                                  >
                                    {a.data?.userNote ? '修改笔记' : '+ 写笔记'}
                                  </button>
                                </div>
                                {typeof a.data?.userNote === 'string' && a.data.userNote.trim() ? (
                                  <div className="user-note-text">{a.data.userNote}</div>
                                ) : (
                                  <div className="user-note-empty">暂无个人批注（AI 增量合并时永远不会覆盖这里）</div>
                                )}
                              </div>
                            )}

                            {a.rejectedOptions.length > 0 && (
                              <div className="asset-rej-box">
                                <strong>✕ 被否决方案及原因</strong>
                                <ul>{a.rejectedOptions.map((r, i) => <li key={i}>{r}</li>)}</ul>
                              </div>
                            )}

                            {a.attachments.length > 0 && (
                              <div className="asset-atts">
                                {a.attachments.map((att, idx) =>
                                  att.type === 'image' ? (
                                    <img
                                      key={idx}
                                      src={resolveApiUrl(att.url)}
                                      alt=""
                                      onClick={() => onPreviewImage(resolveApiUrl(att.url))}
                                    />
                                  ) : att.type === 'audio' ? (
                                    <audio key={idx} src={resolveApiUrl(att.url)} controls preload="metadata" />
                                  ) : (
                                    <a
                                      key={idx}
                                      className="bubble-file-chip in-card"
                                      href={resolveApiUrl(att.url)}
                                      target="_blank"
                                      rel="noreferrer"
                                      download={att.name || undefined}
                                    >
                                      <IconFile size={14} />
                                      <span className="bf-name">{att.name || '附件文档'}</span>
                                      <span className="bf-dl"><IconDownload size={12} /></span>
                                    </a>
                                  )
                                )}
                              </div>
                            )}

                            <div className="asset-toolbar">
                              <button type="button" className="act-btn" onClick={() => startEdit(a)}>
                                编辑
                              </button>
                              {a.type !== 'english_card' && (
                                <button
                                  type="button"
                                  className="act-btn refine-btn"
                                  disabled={refiningId === a.id}
                                  onClick={() => void handleRefine(a)}
                                >
                                  {refiningId === a.id ? '润色中…' : '✨ AI 深度润色'}
                                </button>
                              )}
                              <button type="button" className="act-btn" onClick={() => onExportAsset(a)}>
                                📤 导出 / 导图 / 分享
                              </button>
                              {confirmDeleteId === a.id ? (
                                <>
                                  <button
                                    type="button"
                                    className="act-btn danger-solid"
                                    onClick={() => void confirmDelete(a.id)}
                                  >
                                    确认删除？
                                  </button>
                                  <button
                                    type="button"
                                    className="act-btn"
                                    onClick={() => setConfirmDeleteId('')}
                                  >
                                    取消
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  className="act-btn danger"
                                  onClick={() => setConfirmDeleteId(a.id)}
                                >
                                  🗑 删除
                                </button>
                              )}
                            </div>

                            <div className="asset-meta-foot">
                              <span>{a.filePath} · {a.status}</span>
                              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                {a.sources.slice(0, 3).map((seq) => (
                                  <button
                                    key={seq}
                                    type="button"
                                    className="jump-seq-btn"
                                    onClick={() => onJumpMessage(seq)}
                                  >
                                    ↗ 跳回 #{seq}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    )}
                      </div>
                    </SwipeToDelete>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
