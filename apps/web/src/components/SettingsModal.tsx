import { useEffect, useState } from 'react';
import {
  downloadSyncConfigFile,
  getApiBaseUrl,
  getAuthToken,
  saveSettings,
  setApiBaseUrl,
  setAuthToken,
  testServerConnection,
} from '../api';
import type { ProviderPreset, PublicSettings, SyncMode, VoiceLang, VoiceMode } from '../types';
import { BackendConfigForm } from './BackendConfigForm';

export function SettingsModal({
  open,
  settings,
  presets,
  onClose,
  onSaved,
  onServerChanged,
  onToast,
}: {
  open: boolean;
  settings: PublicSettings | null;
  presets: ProviderPreset[];
  onClose: () => void;
  onSaved: (next: PublicSettings) => void;
  onServerChanged?: () => void;
  onToast: (msg: string) => void;
}) {
  const [serverUrl, setServerUrl] = useState('');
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

  useEffect(() => {
    if (!open) return;
    setServerUrl(getApiBaseUrl());
    setServerToken(getAuthToken());
    setConnStatus(null);
    setShowAdvanced(false);
    if (!settings) return;
    setAutoEnglishCard(settings.autoEnglishCard ?? true);
    setVoiceMode(settings.voiceMode);
    setVoiceLang(settings.voiceLang || 'auto');
    setReviewHour(settings.reviewHour ?? 21);
    setSyncMode(settings.syncMode || 'interval');
    setSyncIntervalMin(settings.syncIntervalMin ?? 5);
    setSyncHour(settings.syncHour ?? 21);
  }, [open, settings]);

  if (!open) return null;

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

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>偏好与服务器</h3>
          <button type="button" className="icon-btn sm" onClick={onClose} aria-label="关闭">×</button>
        </div>

        <div className="modal-body">
          <div className="settings-sub-card">
            <div className="settings-sub-title">云端服务器连接（App / 跨端测试）</div>
            <label className="field">
              <span>后端地址</span>
              <input
                type="url"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="https://你的后端域名 或 http://192.168.1.x:3080"
                autoCapitalize="off"
                autoCorrect="off"
              />
            </label>
            <label className="field">
              <span>访问令牌（可选，后端未设 AUTH_TOKEN 可留空）</span>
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
            {connStatus && (
              <div
                style={{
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

              <div className="modal-actions">
                <button type="button" className="primary-btn" disabled={saving} onClick={() => void handleSavePrefs()}>
                  {saving ? '保存中…' : '保存偏好'}
                </button>
              </div>

              <div className="backend-tip-card">
                <span>
                  API Key 已收归后端（电脑端「<strong>后台 → 模型与密钥</strong>」或 <code>.env</code>）；同步脚本 <code>python agent/sync.py --watch</code> 会自动遵循上方同步频率。
                </span>
                <button type="button" className="link-btn" onClick={() => setShowAdvanced((v) => !v)}>
                  {showAdvanced ? '收起后端密钥配置 ▴' : '应急：展开修改后端密钥 ▾'}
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
              <span>尚未连接到后端服务，请先在上方填入服务器地址并点击「应用并重连」。连上后即可管理同步频率、语音引擎与模型密钥。</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
