import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchAssets,
  fetchMessages,
  fetchReviewNext,
  fetchSettings,
  fetchSyncChanges,
  fetchTodos,
  fetchUploads,
  getApiBaseUrl,
  isNativeApp,
  resolveDecision,
  saveMessageAsCard,
  saveSettings,
  sendMessage,
  setAuthToken,
  setHighlight,
  subscribeEvents,
} from './api';
import { AssetsView } from './components/AssetsView';
import { ExportModal, type ExportTarget } from './components/ExportModal';
import {
  FlowLogoMark,
  IconCards,
  IconChat,
  IconMoon,
  IconSliders,
  IconToday,
} from './components/Icons';
import { ImageLightbox } from './components/ImageLightbox';
import { SettingsModal } from './components/SettingsModal';
import { StreamView } from './components/StreamView';
import { TodayView } from './components/TodayView';
import { WelcomeSetupView, type InitialPrefs } from './components/WelcomeSetupView';
import type {
  AssetItem,
  Attachment,
  MessagePill,
  ProviderPreset,
  PublicSettings,
  ReviewCard,
  StreamMessage,
  TodoItem,
  UploadFile,
} from './types';

type Tab = 'record' | 'cards' | 'today';

export function App() {
  const [tab, setTab] = useState<Tab>('record');
  const [todaySubTab, setTodaySubTab] = useState<'todo' | 'review'>('todo');
  const autoFocusedEveningRef = useRef(false);
  const lastSyncSeqRef = useRef(0);
  const syncInitializedRef = useRef(false);
  const deltaBusyRef = useRef(false);

  const [messages, setMessages] = useState<StreamMessage[]>([]);
  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [uploads, setUploads] = useState<UploadFile[]>([]);
  const [tonightCards, setTonightCards] = useState<ReviewCard[]>([]);
  const [totalReviewCards, setTotalReviewCards] = useState(0);
  const [reviewHour, setReviewHour] = useState(21);
  const [isEvening, setIsEvening] = useState(false);

  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [presets, setPresets] = useState<ProviderPreset[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [selectedAssetId, setSelectedAssetId] = useState('');
  const [jumpSeq, setJumpSeq] = useState<number | null>(null);
  const [exportTarget, setExportTarget] = useState<ExportTarget | null>(null);
  const [previewImgUrl, setPreviewImgUrl] = useState<string | null>(null);
  const [serverVersion, setServerVersion] = useState(0);
  const [bootState, setBootState] = useState<'checking' | 'setup' | 'ready'>('checking');
  const [setupReason, setSetupReason] = useState('');
  const pendingInitialPrefsRef = useRef<InitialPrefs | null>(null);
  const [toast, setToast] = useState('');

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? '' : prev));
    }, 3200);
  }, []);

  const refreshSideData = useCallback(async () => {
    try {
      const [a, u, r, t] = await Promise.all([
        fetchAssets(),
        fetchUploads(),
        fetchReviewNext(),
        fetchTodos(),
      ]);
      setAssets(a);
      setUploads(u);
      setTonightCards(r.tonightCards || r.dueCards);
      setTotalReviewCards(r.totalCards);
      setReviewHour(r.reviewHour ?? 21);
      setIsEvening(Boolean(r.isEvening));
      setTodos(t);

      if (!autoFocusedEveningRef.current && r.isEvening && (r.tonightCards?.length || 0) > 0) {
        setTodaySubTab('review');
        autoFocusedEveningRef.current = true;
      }
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setBootState('checking');
      if (isNativeApp() && !getApiBaseUrl()) {
        if (!cancelled) {
          setSetupReason('首次启动，请连接云端或自建服务器');
          setBootState('setup');
        }
        return;
      }
      try {
        const [msgs, st] = await Promise.all([fetchMessages(), fetchSettings()]);
        if (cancelled) return;
        let nextSettings = st.settings;
        const pendingPrefs = pendingInitialPrefsRef.current;
        if (pendingPrefs) {
          pendingInitialPrefsRef.current = null;
          try {
            const saved = await saveSettings(pendingPrefs);
            nextSettings = saved.settings;
          } catch {
            // keep existing server settings if applying optional prefs fails
          }
        }
        setMessages(msgs);
        setSettings(nextSettings);
        setReviewHour(nextSettings.reviewHour ?? 21);
        setPresets(st.presets);
        setSetupReason('');
        setBootState('ready');
        await refreshSideData();
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (/unauthorized|401/i.test(msg)) {
          setSetupReason('需要登录或配对以连接服务器');
        } else {
          setSetupReason(`连接服务器失败：${msg}`);
        }
        setBootState('setup');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshSideData, serverVersion]);

  useEffect(() => {
    if (bootState !== 'ready') return;
    return subscribeEvents((ev, data) => {
      if (ev === 'pill.updated') {
        const seq = Number(data.seq);
        const pill = data.pill as MessagePill;
        setMessages((prev) => prev.map((m) => (m.seq === seq ? { ...m, meta: { ...m.meta, pill } } : m)));
        void refreshSideData();
      } else if (ev === 'highlight.updated') {
        const seq = Number(data.seq);
        const highlighted = Boolean(data.highlighted);
        const highlightQuote = typeof data.quoteText === 'string' ? data.quoteText : undefined;
        const highlights = Array.isArray(data.highlights) ? data.highlights.map(String) : undefined;
        setMessages((prev) =>
          prev.map((m) =>
            m.seq === seq
              ? {
                  ...m,
                  meta: {
                    ...m.meta,
                    highlighted,
                    ...(highlightQuote !== undefined ? { highlightQuote } : {}),
                    ...(highlights !== undefined ? { highlights } : {}),
                  },
                }
              : m
          )
        );
        void refreshSideData();
      } else if (ev === 'decision.pushed') {
        const incoming: StreamMessage = {
          seq: Number(data.seq),
          role: 'pc_agent',
          content: String(data.content || ''),
          modalities: ['text'],
          attachments: [],
          meta: (data.meta as StreamMessage['meta']) || {},
          createdAt: String(data.createdAt || new Date().toISOString()),
        };
        setMessages((prev) => (prev.some((m) => m.seq === incoming.seq) ? prev : [...prev, incoming]));
        showToast('收到电脑端 Codex 的待拍板决策');
        void refreshSideData();
      } else if (ev === 'decision.resolved') {
        const seq = Number(data.seq);
        const meta = data.meta as StreamMessage['meta'];
        setMessages((prev) => prev.map((m) => (m.seq === seq ? { ...m, meta } : m)));
        void refreshSideData();
      } else if (ev === 'message.created') {
        void fetchMessages().then(setMessages).catch(() => {});
        void refreshSideData();
      } else if (ev === 'asset.updated' || ev === 'todo.updated' || ev === 'upload.created') {
        void refreshSideData();
      }
    });
  }, [refreshSideData, showToast, serverVersion, bootState]);

  const checkDeltaSync = useCallback(async () => {
    if (bootState !== 'ready') return;
    if (deltaBusyRef.current) return;
    deltaBusyRef.current = true;
    try {
      const res = await fetchSyncChanges(lastSyncSeqRef.current);
      if (!syncInitializedRef.current) {
        lastSyncSeqRef.current = res.latestSeq;
        syncInitializedRef.current = true;
        return;
      }
      if (res.latestSeq <= lastSyncSeqRef.current) return;
      lastSyncSeqRef.current = res.latestSeq;

      const events = res.events || [];
      const hasDecision = events.some((e) => e.op.includes('decision'));
      await refreshSideData();
      if (hasDecision) {
        void fetchMessages().then(setMessages).catch(() => {});
      }

      const pcAssetIds = new Set(
        events
          .filter((e) => e.op === 'pc.created' || e.op === 'pc.edited')
          .map((e) => e.asset_id)
      );
      if (pcAssetIds.size > 0) {
        showToast(`电脑端已同步 ${pcAssetIds.size} 篇文档更新`);
      } else if (res.todoChanged) {
        showToast('已同步最新待办变更');
      }
    } catch {
      // ignore transient offline/delta error
    } finally {
      deltaBusyRef.current = false;
    }
  }, [refreshSideData, showToast, bootState]);

  // Active delta sync for mobile & Cloudflare Workers (foreground resume + 15s visible poll)
  useEffect(() => {
    if (bootState !== 'ready') return;
    void checkDeltaSync();
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void checkDeltaSync();
      }
    };
    const onFocusOrOnline = () => void checkDeltaSync();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocusOrOnline);
    window.addEventListener('online', onFocusOrOnline);

    const timer =
      settings?.syncMode === 'manual'
        ? 0
        : window.setInterval(() => {
            if (document.visibilityState === 'visible') {
              void checkDeltaSync();
            }
          }, 15 * 1000);

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocusOrOnline);
      window.removeEventListener('online', onFocusOrOnline);
      if (timer) window.clearInterval(timer);
    };
  }, [checkDeltaSync, settings?.syncMode, serverVersion, bootState]);

  // Periodic background sync obeying user's configured syncMode & syncIntervalMin
  useEffect(() => {
    if (!settings || settings.syncMode === 'manual' || settings.syncMode === 'realtime') return;
    if (settings.syncMode === 'interval') {
      const ms = Math.max(1, settings.syncIntervalMin || 5) * 60 * 1000;
      const timer = window.setInterval(() => void refreshSideData(), ms);
      return () => window.clearInterval(timer);
    }
    if (settings.syncMode === 'scheduled') {
      let lastDay = '';
      const timer = window.setInterval(() => {
        const now = new Date();
        const dayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
        if (now.getHours() === (settings.syncHour ?? 21) && lastDay !== dayKey) {
          lastDay = dayKey;
          void refreshSideData();
        }
      }, 60 * 1000);
      return () => window.clearInterval(timer);
    }
  }, [settings?.syncMode, settings?.syncIntervalMin, settings?.syncHour, refreshSideData]);

  const handleSend = async (payload: {
    text: string;
    quoteSeq?: number;
    quoteText?: string;
    skill?: {
      id?: string;
      label: string;
      prompt: string;
      forceArtifact?: boolean;
      forceEnglish?: boolean;
    };
    modalities?: string[];
    attachments?: Attachment[];
  }) => {
    const clientId = `c_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`;
    const tempSeq = -Date.now();
    const optimistic: StreamMessage = {
      seq: tempSeq,
      role: 'user',
      content: payload.text || '（附件消息）',
      modalities: payload.modalities || ['text'],
      attachments: payload.attachments || [],
      clientId,
      meta: {
        ...(payload.quoteSeq ? { quoteSeq: payload.quoteSeq } : {}),
        ...(payload.quoteText ? { quoteText: payload.quoteText } : {}),
        ...(payload.skill ? { skill: { id: payload.skill.id, label: payload.skill.label } } : {}),
      },
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);
    setSending(true);
    try {
      const res = await sendMessage({ ...payload, clientId });
      setMessages((prev) => {
        const withoutTemp = prev.filter((m) => m.seq !== tempSeq);
        const next = [...withoutTemp, res.userMessage];
        if (res.aiMessage) next.push(res.aiMessage);
        return next;
      });
      if (payload.attachments && payload.attachments.length > 0) {
        void refreshSideData();
      }
      const aiMsg = res.aiMessage;
      if (aiMsg && aiMsg.meta.pill?.tier === 'pending') {
        const poll = async () => {
          try {
            setMessages(await fetchMessages());
            await refreshSideData();
          } catch {
            // ignore
          }
        };
        window.setTimeout(() => void poll(), 1800);
        window.setTimeout(() => void poll(), 4500);
      }
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.seq !== tempSeq));
      showToast(`发送失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSending(false);
    }
  };

  const handleSaveCard = async (aiSeq: number, mode: 'card' | 'handoff') => {
    try {
      const res = await saveMessageAsCard(aiSeq, mode, false);
      const isMerged = res.op === 'merged';
      const simPct = res.similarity ? `（相似度 ${Math.round(res.similarity * 100)}%）` : '';
      showToast(
        mode === 'handoff'
          ? isMerged
            ? `⚡ 0-Token 本地归并 Handoff 活文档${simPct}`
            : '⚡ 0-Token 本地生成 Handoff 活文档并同步电脑'
          : isMerged
            ? `⚡ 0-Token 本地算法自动归并到已有卡片${simPct}`
            : '⚡ 本地算法极速成卡（0 Token）'
      );
      setMessages(await fetchMessages());
      await refreshSideData();
    } catch (err) {
      showToast(`存卡片失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleToggleHighlight = async (seq: number, enable: boolean, quoteText?: string) => {
    const res = await setHighlight(seq, enable, quoteText);
    setMessages((prev) =>
      prev.map((m) =>
        m.seq === seq
          ? {
              ...m,
              meta: {
                ...m.meta,
                highlighted: res.highlighted,
                highlights: res.highlights || [],
                highlightQuote:
                  res.highlights && res.highlights.length > 0
                    ? res.highlights[res.highlights.length - 1]
                    : undefined,
              },
            }
          : m
      )
    );
    await refreshSideData();
  };

  const openExportMsg = (m: StreamMessage) => {
    const highlights = Array.isArray(m.meta.highlights)
      ? m.meta.highlights
      : m.meta.highlightQuote
        ? [m.meta.highlightQuote]
        : [];
    setExportTarget({
      title: `流记片段 #${m.seq}`,
      tag: m.role === 'user' ? '我的记录' : 'AI 回答',
      body: m.content,
      highlights,
      sharePath: `/share/msg/${m.seq}`,
      filename: `flownote-msg-${m.seq}`,
    });
  };

  const openExportAsset = (a: AssetItem) => {
    const ec = a.data?.englishCard;
    const body = ec
      ? [
          `## 场景`,
          ec.scenarioZh,
          ``,
          `## 核心表达（${ec.register || '通用'}${ec.phonetic ? ` · ${ec.phonetic}` : ''}）`,
          `- **${ec.expression}**`,
          ec.collocations?.length ? `\n## 高频搭配\n${ec.collocations.map((c) => `- ${c}`).join('\n')}` : '',
          ec.synonyms?.length
            ? `\n## 同场景表达\n${ec.synonyms.map((s) => `- **${s.expr}**（${s.register}）${s.note ? `：${s.note}` : ''}`).join('\n')}`
            : '',
          ec.examples?.length ? `\n## 例句\n${ec.examples.map((ex) => `- ${ex}`).join('\n')}` : '',
        ]
          .filter(Boolean)
          .join('\n')
      : a.bodyMd;
    setExportTarget({
      title: a.title,
      tag: a.type === 'english_card' ? '英语词卡 2.0' : `${a.valueTier} · v${a.version}`,
      body,
      note: typeof a.data?.userNote === 'string' ? a.data.userNote : undefined,
      sharePath: `/share/card/${a.id}`,
      filename: a.title,
    });
  };

  const handleResolveDecision = async (decisionId: string, choice: string) => {
    try {
      await resolveDecision(decisionId, choice);
      showToast('已拍板并同步至活文档与 Codex');
      await refreshSideData();
    } catch (err) {
      showToast(`提交决策失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const openAsset = (assetId: string) => {
    setSelectedAssetId(assetId);
    setTab('cards');
  };

  const jumpToMessage = (seq: number) => {
    setTab('record');
    setJumpSeq(seq);
  };

  const pendingDecisions = messages.filter(
    (m) => m.role === 'pc_agent' && m.meta.decision && !m.meta.decision.chosen
  ).length;
  const openTodosCount = todos.filter((t) => !t.done).length;
  const todayBadgeCount = openTodosCount + (isEvening ? tonightCards.length : 0);

  const handleLogout = () => {
    setAuthToken('');
    setSettings(null);
    setMessages([]);
    setAssets([]);
    setUploads([]);
    setTodos([]);
    setTonightCards([]);
    syncInitializedRef.current = false;
    lastSyncSeqRef.current = 0;
    setSettingsOpen(false);
    setSetupReason('已退出登录，请重新登录或切换服务器');
    setBootState('setup');
  };

  if (bootState === 'checking') {
    return (
      <div className="welcome-backdrop">
        <div className="welcome-splash">
          <span className="brand-logo-svg" aria-hidden="true">
            <FlowLogoMark size={44} />
          </span>
          <div className="welcome-title">流记 <span className="app-title-en">FlowNote</span></div>
          <div className="welcome-sub">正在连接流记服务…</div>
        </div>
      </div>
    );
  }

  if (bootState === 'setup') {
    return (
      <>
        <WelcomeSetupView
          reason={setupReason}
          onAuthenticated={(prefs) => {
            pendingInitialPrefsRef.current = prefs ?? null;
            setServerVersion((v) => v + 1);
          }}
          onToast={showToast}
        />
        {toast && <div className="toast">{toast}</div>}
      </>
    );
  }

  return (
    <div className="app-backdrop">
      <div className="app-workspace">
        <div className="app-shell">
          <header className="app-header">
            <div className="brand-wrap">
              <span className="brand-logo-svg" aria-hidden="true">
                <FlowLogoMark size={30} />
              </span>
              <div className="brand-text">
                <div className="app-title">
                  流记 <span className="app-title-en">FlowNote</span>
                </div>
                <div className="app-subtitle">
                  {settings?.hasChatApiKey
                    ? settings.chatModel
                    : '未配置对话模型 · 点击偏好设置'}
                </div>
              </div>
            </div>

            <div className="header-right">
              {isEvening && tonightCards.length > 0 && (
                <button
                  type="button"
                  className="top-chip"
                  onClick={() => {
                    setTodaySubTab('review');
                    setTab('today');
                  }}
                >
                  <IconMoon size={13} />
                  <span>复习 {tonightCards.length}</span>
                </button>
              )}
              {pendingDecisions > 0 && (
                <button type="button" className="top-chip hot" onClick={() => setTab('record')}>
                  待拍板 {pendingDecisions}
                </button>
              )}
              <button type="button" className="settings-btn icon-label" onClick={() => setSettingsOpen(true)}>
                <IconSliders size={14} />
                <span>偏好</span>
              </button>
            </div>
          </header>

          <main className="app-main">
            {tab === 'record' && (
              <StreamView
                messages={messages}
                sending={sending}
                voiceMode={settings?.voiceMode || 'auto'}
                voiceLang={settings?.voiceLang || 'auto'}
                jumpSeq={jumpSeq}
                onClearJump={() => setJumpSeq(null)}
                onSend={handleSend}
                onSaveCard={handleSaveCard}
                onToggleHighlight={handleToggleHighlight}
                onResolveDecision={handleResolveDecision}
                onOpenAsset={openAsset}
                onExportMsg={openExportMsg}
                onPreviewImage={setPreviewImgUrl}
                onToast={showToast}
              />
            )}
            {tab === 'cards' && (
              <AssetsView
                assets={assets}
                uploads={uploads}
                initialSelectedId={selectedAssetId}
                onClearSelected={() => setSelectedAssetId('')}
                onJumpMessage={jumpToMessage}
                onRefreshUploads={refreshSideData}
                onExportAsset={openExportAsset}
                onPreviewImage={setPreviewImgUrl}
                onToast={showToast}
              />
            )}
            {tab === 'today' && (
              <TodayView
                subTab={todaySubTab}
                onSubTabChange={setTodaySubTab}
                todos={todos}
                totalReviewCards={totalReviewCards}
                tonightCards={tonightCards}
                reviewHour={reviewHour}
                isEvening={isEvening}
                voiceMode={settings?.voiceMode || 'auto'}
                voiceLang={settings?.voiceLang || 'auto'}
                onChanged={refreshSideData}
                onOpenAsset={openAsset}
                onGoRecord={() => setTab('record')}
                onOpenSettings={() => setSettingsOpen(true)}
                onToast={showToast}
              />
            )}
          </main>

          <nav className="app-tabbar app-tabbar-3" aria-label="主导航">
            <button type="button" className={tab === 'record' ? 'active' : ''} onClick={() => setTab('record')}>
              <span className="ico"><IconChat size={20} /></span>
              <span>记录</span>
            </button>
            <button type="button" className={tab === 'cards' ? 'active' : ''} onClick={() => setTab('cards')}>
              <span className="ico"><IconCards size={20} /></span>
              <span>卡片</span>
            </button>
            <button type="button" className={tab === 'today' ? 'active' : ''} onClick={() => setTab('today')}>
              <span className="ico">
                {isEvening && tonightCards.length > 0 ? <IconMoon size={20} /> : <IconToday size={20} />}
              </span>
              <span>今日{todayBadgeCount > 0 ? ` · ${todayBadgeCount}` : ''}</span>
            </button>
          </nav>

          {toast && <div className="toast">{toast}</div>}
        </div>
      </div>

      <ExportModal
        target={exportTarget}
        onClose={() => setExportTarget(null)}
        onToast={showToast}
      />

      <ImageLightbox
        url={previewImgUrl}
        onClose={() => setPreviewImgUrl(null)}
      />

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        presets={presets}
        onClose={() => setSettingsOpen(false)}
        onSaved={(next) => {
          setSettings(next);
          setReviewHour(next.reviewHour ?? 21);
          void refreshSideData();
        }}
        onServerChanged={() => {
          setSettings(null);
          setSettingsOpen(false);
          setServerVersion((v) => v + 1);
        }}
        onLogout={handleLogout}
        onToast={showToast}
      />
    </div>
  );
}
