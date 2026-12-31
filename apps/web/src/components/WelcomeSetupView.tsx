import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  claimPairingCode,
  getApiBaseUrl,
  getAuthToken,
  getBakedDefaultApiBase,
  getServerHistory,
  hasBakedDefaultApiBase,
  isNativeApp,
  loginWithPassword,
  parsePairingInput,
  setApiBaseUrl,
  setAuthToken,
  testServerConnection,
} from '../api';
import type { SyncMode, VoiceLang } from '../types';
import { FlowLogoMark } from './Icons';
import { QrScannerModal } from './QrScannerModal';

export type InitialPrefs = {
  syncMode: SyncMode;
  syncIntervalMin: number;
  reviewHour: number;
  voiceLang: VoiceLang;
  autoEnglishCard: boolean;
};

type ConnectMode = 'password' | 'pair' | 'token';

export function WelcomeSetupView({
  reason,
  onAuthenticated,
  onToast,
}: {
  reason?: string;
  onAuthenticated: (initialPrefs?: InitialPrefs) => void;
  onToast: (msg: string) => void;
}) {
  const bakedDefault = getBakedDefaultApiBase();
  const hasBaked = hasBakedDefaultApiBase();
  const isSameOriginWeb = !isNativeApp() && !hasBaked && !getApiBaseUrl();
  const currentHostLabel = typeof window !== 'undefined' ? window.location.host : '';

  const [connectMode, setConnectMode] = useState<ConnectMode>('password');
  const [serverUrl, setServerUrl] = useState(() => getApiBaseUrl() || bakedDefault);
  const [serverHistory, setServerHistory] = useState<string[]>(() => getServerHistory());
  const [editingCustomUrl, setEditingCustomUrl] = useState(
    () => !isSameOriginWeb && (!hasBaked || (Boolean(getApiBaseUrl()) && getApiBaseUrl() !== bakedDefault))
  );

  const [password, setPassword] = useState('');
  const [pairInput, setPairInput] = useState('');
  const [tokenInput, setTokenInput] = useState(() => getAuthToken());
  const [scannerOpen, setScannerOpen] = useState(false);

  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  // Collapsible initial default settings (only sent after login if user actually changed something)
  const [showPrefs, setShowPrefs] = useState(false);
  const [prefsTouched, setPrefsTouched] = useState(false);
  const [syncMode, setSyncMode] = useState<SyncMode>('interval');
  const [syncIntervalMin, setSyncIntervalMin] = useState(5);
  const [reviewHour, setReviewHour] = useState(21);
  const [voiceLang, setVoiceLang] = useState<VoiceLang>('auto');
  const [autoEnglishCard, setAutoEnglishCard] = useState(true);

  useEffect(() => {
    setServerHistory(getServerHistory());
  }, []);

  const currentPrefs: InitialPrefs = {
    syncMode,
    syncIntervalMin,
    reviewHour,
    voiceLang,
    autoEnglishCard,
  };

  const effectiveBase = (raw?: string): string => {
    const clean = (raw ?? serverUrl).trim();
    if (clean) return clean;
    if (bakedDefault) return bakedDefault;
    return typeof window !== 'undefined' ? window.location.origin : '';
  };

  const finishAuth = useCallback(
    (targetBase: string, token: string, toastText: string) => {
      const saved = setApiBaseUrl(targetBase);
      setAuthToken(token);
      setServerUrl(saved);
      setServerHistory(getServerHistory());
      onToast(toastText);
      onAuthenticated(prefsTouched ? currentPrefs : undefined);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onAuthenticated, onToast, prefsTouched, syncMode, syncIntervalMin, reviewHour, voiceLang, autoEnglishCard]
  );

  const performPairClaim = useCallback(
    async (rawInput: string) => {
      const parsed = parsePairingInput(rawInput);
      if (!parsed.code) {
        setStatus({ ok: false, text: '未识别到有效配对口令或 6 位短码，请检查输入。' });
        return;
      }
      const targetBase = parsed.server || effectiveBase();
      if (!targetBase) {
        setStatus({ ok: false, text: '请先填写服务器地址，或直接扫描带地址的配对二维码。' });
        return;
      }
      setBusy(true);
      setStatus(null);
      try {
        const res = await claimPairingCode(targetBase, parsed.code);
        finishAuth(targetBase, res.authToken || '', '✓ 配对成功，正在进入流记…');
      } catch (err) {
        setStatus({ ok: false, text: `配对失败：${err instanceof Error ? err.message : String(err)}` });
      } finally {
        setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [serverUrl, bakedDefault, finishAuth]
  );

  const handleQrDetected = useCallback(
    (raw: string) => {
      setScannerOpen(false);
      setPairInput(raw);
      void performPairClaim(raw);
    },
    [performPairClaim]
  );

  const handlePasswordLogin = async (e: FormEvent) => {
    e.preventDefault();
    const pwd = password.trim();
    if (!pwd) {
      setStatus({ ok: false, text: '请输入个人登录密码' });
      return;
    }
    const useSameOrigin = !editingCustomUrl && isSameOriginWeb;
    const targetBase = useSameOrigin ? '' : effectiveBase();
    if (!useSameOrigin && !targetBase) {
      setStatus({ ok: false, text: '请先填写服务器地址' });
      return;
    }
    setBusy(true);
    setStatus(null);
    try {
      const res = await loginWithPassword(targetBase, pwd);
      setPassword('');
      finishAuth(useSameOrigin ? '' : targetBase, res.authToken, '✓ 登录成功，正在进入流记…');
    } catch (err) {
      setStatus({ ok: false, text: `登录失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setBusy(false);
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

  const handleTestDirect = async () => {
    const targetBase = effectiveBase();
    setTesting(true);
    setStatus(null);
    try {
      const res = await testServerConnection(targetBase, tokenInput.trim());
      if (res.ok) {
        setStatus({
          ok: true,
          text: `连接成功 · FlowNote v${res.version || '?'}（${res.messages ?? 0} 条记录 · ${res.assets ?? 0} 张卡片）`,
        });
      } else {
        setStatus({ ok: false, text: `连接失败：${res.error || '请检查地址或网络'}` });
      }
    } finally {
      setTesting(false);
    }
  };

  const handleDirectConnect = async () => {
    const targetBase = effectiveBase();
    if (!targetBase) {
      setStatus({ ok: false, text: '请先填写服务器地址' });
      return;
    }
    setBusy(true);
    setStatus(null);
    try {
      const res = await testServerConnection(targetBase, tokenInput.trim());
      if (!res.ok) {
        setStatus({ ok: false, text: `连接失败：${res.error || '请检查地址或网络'}` });
        return;
      }
      finishAuth(targetBase, tokenInput.trim(), '✓ 已连接服务器，正在进入流记…');
    } finally {
      setBusy(false);
    }
  };

  const syncPresetVal = syncMode === 'interval' ? `interval:${syncIntervalMin}` : syncMode;
  const handleSyncSelect = (val: string) => {
    setPrefsTouched(true);
    if (val === 'realtime' || val === 'scheduled' || val === 'manual') {
      setSyncMode(val);
    } else if (val.startsWith('interval:')) {
      setSyncMode('interval');
      setSyncIntervalMin(Number(val.split(':')[1]) || 5);
    }
  };

  const showCompactPresetPill =
    !editingCustomUrl && ((isSameOriginWeb && Boolean(currentHostLabel)) || (hasBaked && (!serverUrl || serverUrl === bakedDefault)));

  return (
    <div className="welcome-backdrop">
      <div className="welcome-card">
        <div className="welcome-brand">
          <span className="brand-logo-svg" aria-hidden="true">
            <FlowLogoMark size={44} />
          </span>
          <h1 className="welcome-title">
            流记 <span className="app-title-en">FlowNote</span>
          </h1>
          <p className="welcome-sub">单一记录流 · 双向同步 · AI 知识沉淀</p>
        </div>

        {reason && <div className="welcome-reason">{reason}</div>}

        <div className="filter-row" style={{ marginBottom: 14, justifyContent: 'center' }}>
          <button
            type="button"
            className={`f-pill ${connectMode === 'password' ? 'active' : ''}`}
            onClick={() => { setConnectMode('password'); setStatus(null); }}
          >
            🔐 密码登录
          </button>
          <button
            type="button"
            className={`f-pill ${connectMode === 'pair' ? 'active' : ''}`}
            onClick={() => { setConnectMode('pair'); setStatus(null); }}
          >
            📷 扫码 / 短码
          </button>
          <button
            type="button"
            className={`f-pill ${connectMode === 'token' ? 'active' : ''}`}
            onClick={() => { setConnectMode('token'); setStatus(null); }}
          >
            ⚙️ 自建 / 令牌
          </button>
        </div>

        {connectMode === 'password' && (
          <form onSubmit={(e) => void handlePasswordLogin(e)} className="welcome-form">
            {showCompactPresetPill ? (
              <div className="welcome-baked-pill">
                <span>{isSameOriginWeb ? `当前站点已就绪（${currentHostLabel}）` : '官方云端已预设'}</span>
                <button type="button" className="link-btn" onClick={() => setEditingCustomUrl(true)}>
                  切换其他服务器
                </button>
              </div>
            ) : (
              <label className="field">
                <span>服务器地址</span>
                <input
                  type="url"
                  name="username"
                  autoComplete="username"
                  list="welcome-server-history"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder={bakedDefault || 'https://你的后端域名 或 http://192.168.1.x:3080'}
                  autoCapitalize="off"
                  autoCorrect="off"
                />
                <datalist id="welcome-server-history">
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
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="输入建站或后端设置的密码"
              />
            </label>

            <button type="submit" className="primary-btn welcome-submit" disabled={busy}>
              {busy ? '登录中…' : '登录并进入流记'}
            </button>
          </form>
        )}

        {connectMode === 'pair' && (
          <div className="welcome-form">
            <button
              type="button"
              className="primary-btn welcome-submit"
              disabled={busy}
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
            <button
              type="button"
              className="secondary-btn welcome-submit"
              disabled={busy || !pairInput.trim()}
              onClick={() => void performPairClaim(pairInput)}
            >
              {busy ? '配对中…' : '立即配对并进入'}
            </button>
            <div className="welcome-hint">
              在电脑端双击 <code>control-pc.bat</code> 点「📱 连接手机」即可出码。
            </div>
          </div>
        )}

        {connectMode === 'token' && (
          <div className="welcome-form">
            <label className="field">
              <span>服务器地址</span>
              <input
                type="url"
                list="welcome-server-history-tok"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder={bakedDefault || 'https://你的后端域名 或 http://192.168.1.x:3080'}
                autoCapitalize="off"
                autoCorrect="off"
              />
              <datalist id="welcome-server-history-tok">
                {serverHistory.map((u) => (
                  <option key={u} value={u} />
                ))}
              </datalist>
            </label>
            <label className="field">
              <span>访问令牌 AUTH_TOKEN（可选）</span>
              <input
                type="password"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="如自建后端未设密码和令牌，可留空"
              />
            </label>
            <div className="welcome-hint" style={{ textAlign: 'left' }}>
              如自建后端未设密码和令牌，留空直接点「连接并进入」即可。
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="secondary-btn"
                style={{ flex: 1 }}
                disabled={testing || busy}
                onClick={() => void handleTestDirect()}
              >
                {testing ? '测试中…' : '测试连接'}
              </button>
              <button
                type="button"
                className="primary-btn"
                style={{ flex: 1.4 }}
                disabled={busy || testing}
                onClick={() => void handleDirectConnect()}
              >
                {busy ? '连接中…' : '连接并进入'}
              </button>
            </div>
          </div>
        )}

        {status && (
          <div className={`welcome-status ${status.ok ? 'ok' : 'err'}`}>
            {status.text}
          </div>
        )}

        <div className="welcome-prefs-wrap">
          <button
            type="button"
            className="welcome-prefs-toggle"
            onClick={() => setShowPrefs((v) => !v)}
          >
            <span>⚙️ 初始默认设置（可选，登录后自动应用）</span>
            <span>{showPrefs ? '▴' : '▾'}</span>
          </button>

          {showPrefs && (
            <div className="welcome-prefs-box">
              <div className="field-row">
                <label className="field">
                  <span>默认同步频率</span>
                  <select value={syncPresetVal} onChange={(e) => handleSyncSelect(e.target.value)}>
                    <option value="interval:5">每 5 分钟（默认）</option>
                    <option value="realtime">实时同步（约 8s）</option>
                    <option value="interval:15">每 15 分钟</option>
                    <option value="interval:60">每小时</option>
                    <option value="manual">仅手动同步</option>
                  </select>
                </label>
                <label className="field">
                  <span>晚间复习时间</span>
                  <select
                    value={reviewHour}
                    onChange={(e) => {
                      setPrefsTouched(true);
                      setReviewHour(Number(e.target.value));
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
              <label className="field">
                <span>语音识别语言</span>
                <select
                  value={voiceLang}
                  onChange={(e) => {
                    setPrefsTouched(true);
                    setVoiceLang(e.target.value as VoiceLang);
                  }}
                >
                  <option value="auto">自动（中英混说）</option>
                  <option value="zh">中文</option>
                  <option value="en">英文</option>
                  <option value="ja">日语</option>
                </select>
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={autoEnglishCard}
                  onChange={(e) => {
                    setPrefsTouched(true);
                    setAutoEnglishCard(e.target.checked);
                  }}
                />
                <span>英语查询自动生成词卡并排入晚间复习</span>
              </label>
            </div>
          )}
        </div>
      </div>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleQrDetected}
      />
    </div>
  );
}
