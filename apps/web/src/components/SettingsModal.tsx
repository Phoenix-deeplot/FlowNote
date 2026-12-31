import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  claimPairingCode,
  downloadSyncConfigFile,
  getApiBaseUrl,
  getAuthToken,
  getBakedDefaultApiBase,
  getServerHistory,
  hasBakedDefaultApiBase,
  loginWithPassword,
  parsePairingInput,
  saveSettings,
  setApiBaseUrl,
  setAuthToken,
  testServerConnection,
} from '../api';
import type { ProviderPreset, PublicSettings, SyncMode, VoiceLang, VoiceMode } from '../types';
import { BackendConfigForm } from './BackendConfigForm';
import { QrScannerModal } from './QrScannerModal';

type ConnectMode = 'password' | 'pair' | 'token';

export function SettingsModal({
  open,
  settings,
  presets,
  onClose,
  onSaved,
  onServerChanged,
  onLogout,
  onToast,
}: {
  open: boolean;
  settings: PublicSettings | null;
  presets: ProviderPreset[];
  onClose: () => void;
  onSaved: (next: PublicSettings) => void;
  onServerChanged?: () => void;
  onLogout?: () => void;
  onToast: (msg: string) => void;
}) {
  const [connectMode, setConnectMode] = useState<ConnectMode>('password');
  const [serverUrl, setServerUrl] = useState('');
  const [serverHistory, setServerHistory] = useState<string[]>([]);
  const [editingCustomUrl, setEditingCustomUrl] = useState(false);

  const [loginPassword, setLoginPassword] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  const [pairInput, setPairInput] = useState('');
  const [claiming, setClaiming] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  const [serverToken, setServerToken] = useState('');
  const [testingConn, setTestingConn] = useState(false);
  const [connStatus, setConnStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const [autoEnglishCard, setAutoEnglishCard] = useState(true);
  const [voiceMode, setVoiceMode] = useState<VoiceMode>('auto');
  const [voiceLang, setVoiceLang] = useState<VoiceLang>('auto');
  const [reviewHour, setReviewHour] = useState(21);
  const [syncMode, setSyncMode] = useState<SyncMode>('interval');
  const [syncIntervalMin, setSyncIntervalMin] = useState(5);
  const [syncHour, setSyncHour] = useState(21);
  const [saving, setSaving] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const bakedDefault = getBakedDefaultApiBase();
  const hasBaked = hasBakedDefaultApiBase();

  useEffect(() => {
    if (!open) return;
    const currentUrl = getApiBaseUrl();
    setServerUrl(currentUrl);
    setServerHistory(getServerHistory());
    setEditingCustomUrl(!hasBaked || (Boolean(currentUrl) && currentUrl !== bakedDefault));
    setServerToken(getAuthToken());
    setLoginPassword('');
    setPairInput('');
    setConnStatus(null);
    setShowAdvanced(false);
    setScannerOpen(false);
    if (!settings) return;
    setAutoEnglishCard(settings.autoEnglishCard ?? true);
    setVoiceMode(settings.voiceMode);
    setVoiceLang(settings.voiceLang || 'auto');
    setReviewHour(settings.reviewHour ?? 21);
    setSyncMode(settings.syncMode || 'interval');
    setSyncIntervalMin(settings.syncIntervalMin ?? 5);
    setSyncHour(settings.syncHour ?? 21);
  }, [open, settings, hasBaked, bakedDefault]);

  const effectiveTargetBase = (raw?: string): string => {
    const clean = (raw ?? serverUrl).trim();
    if (clean) return clean;
    if (bakedDefault) return bakedDefault;
    return typeof window !== 'undefined' ? window.location.origin : '';
  };

  const performPairClaim = useCallback(
    async (rawInput: string) => {
      const parsed = parsePairingInput(rawInput);
      if (!parsed.code) {
        setConnStatus({ ok: false, text: '未识别到有效配对口令或 6 位短码，请检查输入。' });
        return;
      }
      const targetBase = parsed.server || effectiveTargetBase();
      if (!targetBase) {
        setConnStatus({ ok: false, text: '请先填写后端地址，或直接扫码包含地址的配对二维码。' });
        return;
      }
      setClaiming(true);
      setConnStatus(null);
      try {
        const res = await claimPairingCode(targetBase, parsed.code);
        const saved = setApiBaseUrl(targetBase);
        setAuthToken(res.authToken || '');
        setServerUrl(saved);
        setServerToken(res.authToken || '');
        setServerHistory(getServerHistory());
        setPairInput('');
        setConnStatus({ ok: true, text: `配对成功，已连接 ${saved}` });
        onToast('✓ 配对成功，已自动连接并保存凭证');
        onServerChanged?.();
        onClose();
      } catch (err) {
        setConnStatus({ ok: false, text: `配对失败：${err instanceof Error ? err.message : String(err)}` });
      } finally {
        setClaiming(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [serverUrl, bakedDefault, onServerChanged, onClose, onToast]
  );

  const handleQrDetected = useCallback(
    (raw: string) => {
      setScannerOpen(false);
      setPairInput(raw);
      void performPairClaim(raw);
    },
    [performPairClaim]
  );

  if (!open) return null;

  const handlePasswordLogin = async (e: FormEvent) => {
    e.preventDefault();
    const pwd = loginPassword.trim();
    if (!pwd) {
      setConnStatus({ ok: false, text: '请输入个人登录密码' });
      return;
    }
    const targetBase = effectiveTargetBase();
    setLoggingIn(true);
    setConnStatus(null);
    try {
      const res = await loginWithPassword(targetBase, pwd);
      const saved = setApiBaseUrl(targetBase);
      setAuthToken(res.authToken);
      setServerUrl(saved);
      setServerToken(res.authToken);
      setServerHistory(getServerHistory());
      setLoginPassword('');
      setConnStatus({ ok: true, text: `登录成功，已连接 ${saved}` });
      onToast('✓ 登录成功，已自动保存凭证');
      onServerChanged?.();
      onClose();
    } catch (err) {
      setConnStatus({ ok: false, text: `登录失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setLoggingIn(false);
    }
  };

  const handlePastePair = async () => {
    try {
      const txt = await navigator.clipboard.readText();
      if (txt.trim()) {
        setPairInput(txt.trim());
        void performPairClaim(txt.trim());
      } else {
        onToast('剪贴板为空');
      }
    } catch {
      onToast('浏览器未授权读取剪贴板，请手动长按粘贴');
    }
  };

  const handleTestConn = async () => {
    setTestingConn(true);
    setConnStatus(null);
    try {
      const res = await testServerConnection(serverUrl, serverToken);
      if (res.ok) {
        setConnStatus({
          ok: true,
          text: `连接成功 · FlowNote v${res.version || '?'}（${res.messages ?? 0} 条记录 · ${res.assets ?? 0} 张卡片）`,
        });
      } else {
        setConnStatus({ ok: false, text: `连接失败：${res.error || '请检查地址或网络'}` });
      }
    } finally {
      setTestingConn(false);
    }
  };

  const handleApplyServer = () => {
    const saved = setApiBaseUrl(serverUrl);
    setAuthToken(serverToken);
    setServerUrl(saved);
    setServerHistory(getServerHistory());
    onToast(saved ? `已切换后端：${saved}` : '已切换为当前同源地址');
    onServerChanged?.();
  };

  const handleSavePrefs = async () => {
    setSaving(true);
    try {
      const res = await saveSettings({
        autoEnglishCard,
        voiceMode,
        voiceLang,
        reviewHour,
        syncMode,
        syncIntervalMin,
        syncHour,
      });
      onSaved(res.settings);
      onToast('偏好与同步策略已保存');
    } catch (err) {
      onToast(`保存失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const visionReady = settings
    ? Boolean(
        settings.hasVisionApiKey ||
          (settings.visionModel && settings.hasChatApiKey) ||
          (settings.hasChatApiKey && !/deepseek/i.test(settings.chatModel))
      )
    : false;
  const summaryReady = settings ? Boolean(settings.hasSummaryApiKey || settings.hasChatApiKey) : false;
  const imageReady = settings ? Boolean(settings.imageModel && (settings.hasImageApiKey || settings.hasChatApiKey)) : false;

  const syncPresetVal = syncMode === 'interval' ? `interval:${syncIntervalMin}` : syncMode;

  const handleSyncSelect = (val: string) => {
    if (val === 'realtime' || val === 'scheduled' || val === 'manual') {
      setSyncMode(val);
    } else if (val.startsWith('interval:')) {
      setSyncMode('interval');
      setSyncIntervalMin(Number(val.split(':')[1]) || 5);
    }
  };

  const showCompactBakedPill = hasBaked && !editingCustomUrl && (!serverUrl || serverUrl === bakedDefault);

  return (
    <>
      <div className="modal-backdrop" onClick={onClose}>
        <div className="modal-card" onClick={(e) => e.stopPropagation()}>
          <div className="modal-head">
            <h3>偏好与服务器</h3>
            <button type="button" className="icon-btn sm" onClick={onClose} aria-label="关闭">×</button>
          </div>

          <div className="modal-body">
            <div className="settings-sub-card">
              <div className="settings-sub-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                <span>连接云端 / 自建服务器</span>
                {settings && <em className="saved-tag">已连接</em>}
              </div>

              <div className="filter-row" style={{ marginBottom: 10 }}>
                <button
                  type="button"
                  className={`f-pill ${connectMode === 'password' ? 'active' : ''}`}
                  onClick={() => { setConnectMode('password'); setConnStatus(null); }}
                >
                  🔐 密码登录
                </button>
                <button
                  type="button"
                  className={`f-pill ${connectMode === 'pair' ? 'active' : ''}`}
                  onClick={() => { setConnectMode('pair'); setConnStatus(null); }}
                >
                  📷 扫码 / 短码
                </button>
                <button
                  type="button"
                  className={`f-pill ${connectMode === 'token' ? 'active' : ''}`}
                  onClick={() => { setConnectMode('token'); setConnStatus(null); }}
                >
                  🔑 手动 Token
                </button>
              </div>

              {connectMode === 'password' && (
                <form onSubmit={(e) => void handlePasswordLogin(e)} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {showCompactBakedPill ? (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 10px', borderRadius: 10, background: 'rgba(15,118,110,0.08)', fontSize: 12 }}>
                      <span style={{ color: '#0f766e', fontWeight: 600 }}>官方云端已预设</span>
                      <button type="button" className="link-btn" onClick={() => setEditingCustomUrl(true)}>
                        切换自建地址
                      </button>
                    </div>
                  ) : (
                    <label className="field">
                      <span>服务器地址（记住历史，支持自动填充）</span>
                      <input
                        type="url"
                        name="username"
                        autoComplete="username"
                        list="flownote-server-history"
                        value={serverUrl}
                        onChange={(e) => setServerUrl(e.target.value)}
                        placeholder={bakedDefault || 'https://你的后端域名 或 http://192.168.1.x:3080'}
                        autoCapitalize="off"
                        autoCorrect="off"
                      />
                      <datalist id="flownote-server-history">
                        {serverHistory.map((u) => (
                          <option key={u} value={u} />
                        ))}
                      </datalist>
                    </label>
                  )}

                  <label className="field">
                    <span>个人登录密码（支持 Face ID / 密码管理器）</span>
                    <input
                      type="password"
                      name="password"
                      autoComplete="current-password"
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="输入建站或后台设置的密码"
                    />
                  </label>

                  <div className="modal-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button type="submit" className="primary-btn" style={{ flex: 1 }} disabled={loggingIn}>
                      {loggingIn ? '登录中…' : '登录并连接'}
                    </button>
                  </div>
                </form>
              )}

              {connectMode === 'pair' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <button
                    type="button"
                    className="primary-btn"
                    style={{ width: '100%' }}
                    disabled={claiming}
                    onClick={() => setScannerOpen(true)}
                  >
                    📷 扫码连接（支持相册选图）
                  </button>
                  <label className="field">
                    <span>配对口令或 6 位短码（5 分钟有效）</span>
                    <div className="field-inline">
                      <input
                        value={pairInput}
                        onChange={(e) => setPairInput(e.target.value)}
                        placeholder="粘贴 flownote://pair?... 或输入 8K3-M9Q"
                        autoCapitalize="off"
                        autoCorrect="off"
                      />
                      <button type="button" className="btn-ghost" onClick={() => void handlePastePair()}>
                        粘贴
                      </button>
                    </div>
                  </label>
                  <div className="modal-actions" style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="secondary-btn"
                      style={{ flex: 1 }}
                      disabled={claiming || !pairInput.trim()}
                      onClick={() => void performPairClaim(pairInput)}
                    >
                      {claiming ? '配对中…' : '立即配对'}
                    </button>
                  </div>
                  <div style={{ fontSize: 11.5, color: '#71717a' }}>
                    在电脑端双击 <code>control-pc.bat</code> 点「📱 连接手机」即可弹出二维码与 6 位短码。
                  </div>
                </div>
              )}

              {connectMode === 'token' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <label className="field">
                    <span>后端地址</span>
                    <input
                      type="url"
                      list="flownote-server-history-tok"
                      value={serverUrl}
                      onChange={(e) => setServerUrl(e.target.value)}
                      placeholder="https://你的后端域名 或 http://192.168.1.x:3080"
                      autoCapitalize="off"
                      autoCorrect="off"
                    />
                    <datalist id="flownote-server-history-tok">
                      {serverHistory.map((u) => (
                        <option key={u} value={u} />
                      ))}
                    </datalist>
                  </label>
                  <label className="field">
                    <span>访问令牌（AUTH_TOKEN，未启用可留空）</span>
                    <input
                      type="password"
                      value={serverToken}
                      onChange={(e) => setServerToken(e.target.value)}
                      placeholder="AUTH_TOKEN"
                    />
                  </label>
                  <div className="modal-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button type="button" className="secondary-btn" disabled={testingConn} onClick={() => void handleTestConn()}>
                      {testingConn ? '测试中…' : '测试连接'}
                    </button>
                    <button type="button" className="primary-btn" onClick={handleApplyServer}>
                      应用并重连
                    </button>
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={() => {
                        downloadSyncConfigFile({
                          server: serverUrl.trim() || window.location.origin,
                          authToken: serverToken.trim(),
                        });
                        onToast('已导出 sync.config.json，放到 FlowNote 根目录后双击 sync-pc.bat 即可同步');
                      }}
                    >
                      导出同步配置
                    </button>
                  </div>
                </div>
              )}

              {connStatus && (
                <div
                  style={{
                    marginTop: 8,
                    fontSize: 12.5,
                    color: connStatus.ok ? '#0f766e' : '#be123c',
                    lineHeight: 1.5,
                  }}
                >
                  {connStatus.text}
                </div>
              )}
            </div>

            {settings ? (
              <>
                <div className="status-strip">
                  <span className={`st-pill ${settings.hasChatApiKey ? 'on' : ''}`}>
                    ● 对话 {settings.hasChatApiKey ? settings.chatModel : '体验'}
                  </span>
                  <span className={`st-pill ${visionReady ? 'on' : ''}`}>
                    ● 识图 {visionReady ? '就绪' : '未配'}
                  </span>
                  <span className={`st-pill ${summaryReady ? 'on' : ''}`}>
                    ● 导图 {summaryReady ? '就绪' : '算法'}
                  </span>
                  <span className={`st-pill ${imageReady ? 'on' : ''}`}>
                    ● 生图 {imageReady ? '就绪' : '未配'}
                  </span>
                </div>

                <div className="field-row">
                  <label className="field">
                    <span>默认同步频率</span>
                    <select value={syncPresetVal} onChange={(e) => handleSyncSelect(e.target.value)}>
                      <option value="realtime">实时同步（约 8s）</option>
                      <option value="interval:5">每 5 分钟（默认）</option>
                      <option value="interval:15">每 15 分钟</option>
                      <option value="interval:60">每小时</option>
                      <option value="scheduled">每日定时同步</option>
                      <option value="manual">仅手动同步</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>每日定时 / 复习时间</span>
                    <select
                      value={reviewHour}
                      onChange={(e) => {
                        const h = Number(e.target.value);
                        setReviewHour(h);
                        setSyncHour(h);
                      }}
                    >
                      <option value={19}>每晚 19:00</option>
                      <option value={20}>每晚 20:00</option>
                      <option value={21}>每晚 21:00（默认）</option>
                      <option value={22}>每晚 22:00</option>
                      <option value={23}>每晚 23:00</option>
                    </select>
                  </label>
                </div>

                <div className="field-row">
                  <label className="field">
                    <span>语音引擎</span>
                    <select value={voiceMode} onChange={(e) => setVoiceMode(e.target.value as VoiceMode)}>
                      <option value="auto">自动三级容灾</option>
                      <option value="api">仅服务端 ASR</option>
                      <option value="browser">仅浏览器识别</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>识别语言</span>
                    <select value={voiceLang} onChange={(e) => setVoiceLang(e.target.value as VoiceLang)}>
                      <option value="auto">自动（中英混说）</option>
                      <option value="zh">中文</option>
                      <option value="en">英文</option>
                      <option value="ja">日语</option>
                    </select>
                  </label>
                </div>

                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={autoEnglishCard}
                    onChange={(e) => setAutoEnglishCard(e.target.checked)}
                  />
                  <span>英语查询后自动生成「词卡 2.0」并排入晚间复习</span>
                </label>

                <div className="modal-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" className="primary-btn" style={{ flex: 1 }} disabled={saving} onClick={() => void handleSavePrefs()}>
                    {saving ? '保存中…' : '保存偏好'}
                  </button>
                  {onLogout && (
                    <button type="button" className="secondary-btn" onClick={onLogout}>
                      退出登录 / 切换服务器
                    </button>
                  )}
                </div>

                <div className="backend-tip-card">
                  <span>
                    模型 API Key 与个人密码保存在服务端，可在下方高级选项或 <code>.env</code> 中配置；电脑端同步脚本会遵循上方频率。
                  </span>
                  <button type="button" className="link-btn" onClick={() => setShowAdvanced((v) => !v)}>
                    {showAdvanced ? '收起模型密钥配置 ▴' : '高级：模型密钥与配对管理 ▾'}
                  </button>
                </div>

                {showAdvanced && (
                  <BackendConfigForm
                    settings={settings}
                    presets={presets}
                    onSaved={onSaved}
                    onToast={onToast}
                  />
                )}
              </>
            ) : (
              <div className="backend-tip-card">
                <span>尚未通过认证连接到后端服务。人在外面用「🔐 密码登录」，在电脑前用「📷 扫码 / 短码」。</span>
              </div>
            )}
          </div>
        </div>
      </div>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleQrDetected}
      />
    </>
  );
}
