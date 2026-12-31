import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  createPairingCode,
  downloadSyncConfigFile,
  generateBackendAuthToken,
  getApiBaseUrl,
  getAuthToken,
  saveSettings,
  setAuthToken,
  testSettings,
} from '../api';
import type { ProviderPreset, PublicSettings, VoiceLang, VoiceMode } from '../types';

export function BackendConfigForm({
  settings,
  presets,
  onSaved,
  onToast,
}: {
  settings: PublicSettings;
  presets: ProviderPreset[];
  onSaved: (next: PublicSettings) => void;
  onToast: (msg: string) => void;
}) {
  const [chatBaseUrl, setChatBaseUrl] = useState('');
  const [chatApiKey, setChatApiKey] = useState('');
  const [chatModel, setChatModel] = useState('');
  const [visionBaseUrl, setVisionBaseUrl] = useState('');
  const [visionApiKey, setVisionApiKey] = useState('');
  const [visionModel, setVisionModel] = useState('');
  const [distillModel, setDistillModel] = useState('');
  const [summaryBaseUrl, setSummaryBaseUrl] = useState('');
  const [summaryApiKey, setSummaryApiKey] = useState('');
  const [summaryModel, setSummaryModel] = useState('');
  const [imageBaseUrl, setImageBaseUrl] = useState('');
  const [imageApiKey, setImageApiKey] = useState('');
  const [imageModel, setImageModel] = useState('');
  const [voiceMode, setVoiceMode] = useState<VoiceMode>('auto');
  const [voiceLang, setVoiceLang] = useState<VoiceLang>('auto');
  const [localAsrUrl, setLocalAsrUrl] = useState('');
  const [asrBaseUrl, setAsrBaseUrl] = useState('');
  const [asrApiKey, setAsrApiKey] = useState('');
  const [asrModel, setAsrModel] = useState('');
  const [localAuth, setLocalAuth] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [generatingToken, setGeneratingToken] = useState(false);
  const [generatedToken, setGeneratedToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [creatingPair, setCreatingPair] = useState(false);
  const [pairInfo, setPairInfo] = useState<{ formattedCode: string; pairUri: string; qrDataUrl: string } | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    setChatBaseUrl(settings.chatBaseUrl);
    setChatApiKey('');
    setChatModel(settings.chatModel);
    setVisionBaseUrl(settings.visionBaseUrl || '');
    setVisionApiKey('');
    setVisionModel(settings.visionModel || '');
    setDistillModel(settings.distillModel || '');
    setSummaryBaseUrl(settings.summaryBaseUrl || '');
    setSummaryApiKey('');
    setSummaryModel(settings.summaryModel || '');
    setImageBaseUrl(settings.imageBaseUrl || '');
    setImageApiKey('');
    setImageModel(settings.imageModel || '');
    setVoiceMode(settings.voiceMode);
    setVoiceLang(settings.voiceLang || 'auto');
    setLocalAsrUrl(settings.localAsrUrl || '');
    setAsrBaseUrl(settings.asrBaseUrl || '');
    setAsrApiKey('');
    setAsrModel(settings.asrModel || '');
  }, [settings]);

  const applyPreset = (p: ProviderPreset) => {
    setChatBaseUrl(p.chatBaseUrl);
    setChatModel(p.chatModel);
    setDistillModel(p.distillModel);
    if (p.visionBaseUrl !== undefined) setVisionBaseUrl(p.visionBaseUrl);
    if (p.visionModel) setVisionModel(p.visionModel);
    if (p.summaryBaseUrl !== undefined) setSummaryBaseUrl(p.summaryBaseUrl);
    if (p.summaryModel !== undefined) setSummaryModel(p.summaryModel);
    if (p.imageBaseUrl !== undefined) setImageBaseUrl(p.imageBaseUrl);
    if (p.imageModel !== undefined) setImageModel(p.imageModel);
    if (p.asrBaseUrl) setAsrBaseUrl(p.asrBaseUrl);
    if (p.asrModel) setAsrModel(p.asrModel);
    onToast(`已填入 ${p.name} 预设，粘贴 API Key 保存即可`);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await saveSettings({
        chatBaseUrl,
        chatApiKey: chatApiKey.trim() || undefined,
        chatModel,
        visionBaseUrl,
        visionApiKey: visionApiKey.trim() || undefined,
        visionModel,
        distillModel,
        summaryBaseUrl,
        summaryApiKey: summaryApiKey.trim() || undefined,
        summaryModel,
        imageBaseUrl,
        imageApiKey: imageApiKey.trim() || undefined,
        imageModel,
        voiceMode,
        voiceLang,
        localAsrUrl,
        asrBaseUrl,
        asrApiKey: asrApiKey.trim() || undefined,
        asrModel,
      });
      if (localAuth.trim()) setAuthToken(localAuth.trim());
      onSaved(res.settings);
      setChatApiKey('');
      setVisionApiKey('');
      setSummaryApiKey('');
      setImageApiKey('');
      setAsrApiKey('');
      onToast('✓ 后端模型与密钥配置已保存');
    } catch (err) {
      onToast(`保存失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (chatApiKey.trim()) await handleSave();
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testSettings();
      setTestResult({ ok: res.ok, message: res.message });
    } catch (err) {
      setTestResult({ ok: false, message: err instanceof Error ? err.message : String(err) });
    } finally {
      setTesting(false);
    }
  };

  const handleGenerateToken = async () => {
    setGeneratingToken(true);
    try {
      const res = await generateBackendAuthToken();
      onSaved(res.settings);
      setGeneratedToken(res.authToken);
      setLocalAuth(res.authToken);
      onToast('已自动生成并启用 AUTH_TOKEN（当前端已自动同步）');
    } catch (err) {
      onToast(`生成失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setGeneratingToken(false);
    }
  };

  const handleCopyToken = async () => {
    if (!generatedToken) return;
    try {
      await navigator.clipboard.writeText(generatedToken);
      onToast('已复制 AUTH_TOKEN');
    } catch {
      onToast('复制失败，请手动选中复制');
    }
  };

  const handleExportSyncConfig = () => {
    downloadSyncConfigFile({
      server: getApiBaseUrl() || origin,
      authToken: generatedToken || getAuthToken(),
    });
    onToast('已导出 sync.config.json，放到 FlowNote 根目录后双击 sync-pc.bat 即可同步');
  };

  const handleSavePassword = async () => {
    const trimmed = newPassword.trim();
    if (trimmed.length < 4) {
      onToast('登录密码至少需要 4 位字符');
      return;
    }
    setSavingPassword(true);
    try {
      const res = await saveSettings({ authPassword: trimmed });
      onSaved(res.settings);
      setNewPassword('');
      onToast('✓ 已设置个人登录密码（远方无电脑时可在 App 直接登录）');
    } catch (err) {
      onToast(`设置密码失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSavingPassword(false);
    }
  };

  const handleClearPassword = async () => {
    setSavingPassword(true);
    try {
      const res = await saveSettings({ clearAuthPassword: true });
      onSaved(res.settings);
      onToast('已清除个人登录密码');
    } catch (err) {
      onToast(`清除失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSavingPassword(false);
    }
  };

  const handleCreatePair = async () => {
    setCreatingPair(true);
    try {
      const res = await createPairingCode();
      const targetServer = getApiBaseUrl() || origin;
      const pairUri = `flownote://pair?s=${encodeURIComponent(targetServer)}&c=${res.code}`;
      const qrDataUrl = await QRCode.toDataURL(pairUri, { width: 200, margin: 2 });
      setPairInfo({ formattedCode: res.formattedCode, pairUri, qrDataUrl });
      onToast('已生成 5 分钟一次性手机配对码');
    } catch (err) {
      onToast(`生成配对码失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setCreatingPair(false);
    }
  };

  const handleCopyPairUri = async () => {
    if (!pairInfo?.pairUri) return;
    try {
      await navigator.clipboard.writeText(pairInfo.pairUri);
      onToast('已复制配对口令');
    } catch {
      onToast('复制失败，请手动选中复制');
    }
  };

  const handleClearKey = async (which: 'chat' | 'vision' | 'summary' | 'image' | 'asr') => {
    const res = await saveSettings(
      which === 'chat'
        ? { clearChatApiKey: true }
        : which === 'vision'
          ? { clearVisionApiKey: true }
          : which === 'summary'
            ? { clearSummaryApiKey: true }
            : which === 'image'
              ? { clearImageApiKey: true }
              : { clearAsrApiKey: true }
    );
    onSaved(res.settings);
    onToast('已清除 API Key');
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3080';

  return (
    <div className="backend-cfg-form">
      <div className="voice-explain">
        所有密钥仅保存在服务端数据库（脱敏展示）或项目根目录 <code>.env</code> 文件中，<strong>手机前端无需重复配置</strong>。
      </div>

      <div className="preset-grid">
        {presets.map((p) => (
          <button key={p.id} type="button" className="preset-btn" onClick={() => applyPreset(p)}>
            <strong>{p.name}</strong>
            <span>{p.note}</span>
          </button>
        ))}
      </div>

      <label className="field">
        <span>主对话 Base URL</span>
        <input value={chatBaseUrl} onChange={(e) => setChatBaseUrl(e.target.value)} placeholder="https://api.deepseek.com/v1" />
      </label>

      <div className="field-row">
        <label className="field">
          <span>
            主对话 API Key{' '}
            {settings.hasChatApiKey ? <em className="saved-tag">{settings.chatApiKeyMasked}</em> : <em className="empty-tag">未设置</em>}
          </span>
          <div className="field-inline">
            <input
              type="password"
              value={chatApiKey}
              onChange={(e) => setChatApiKey(e.target.value)}
              placeholder={settings.hasChatApiKey ? '留空保留原 Key' : 'sk-...'}
            />
            {settings.hasChatApiKey && (
              <button type="button" className="btn-ghost" onClick={() => void handleClearKey('chat')}>清除</button>
            )}
          </div>
        </label>
        <label className="field">
          <span>主对话模型名</span>
          <input value={chatModel} onChange={(e) => setChatModel(e.target.value)} placeholder="deepseek-chat" />
        </label>
      </div>

      {/* Independent Vision Model */}
      <div className="settings-sub-card vision-card">
        <div className="settings-sub-title">📸 独立视觉识图模型（DeepSeek 纯文本必配）</div>
        <div className="quick-fill-row">
          <button
            type="button"
            className="quick-fill-btn"
            onClick={() => {
              setVisionBaseUrl('https://open.bigmodel.cn/api/paas/v4');
              setVisionModel('glm-4v-flash');
              onToast('已填入智谱免费 glm-4v-flash，粘贴 Key 保存即可');
            }}
          >
            智谱免费 glm-4v-flash
          </button>
          <button
            type="button"
            className="quick-fill-btn"
            onClick={() => {
              setVisionBaseUrl('https://api.siliconflow.cn/v1');
              setVisionModel('Qwen/Qwen2.5-VL-7B-Instruct');
              onToast('已填入硅基流动 Qwen2.5-VL-7B-Instruct');
            }}
          >
            硅基流动 Qwen2.5-VL-7B
          </button>
        </div>
        <div className="field-row">
          <label className="field">
            <span>识图模型名</span>
            <input value={visionModel} onChange={(e) => setVisionModel(e.target.value)} placeholder="glm-4v-flash" />
          </label>
          <label className="field">
            <span>识图 Base URL（可选）</span>
            <input value={visionBaseUrl} onChange={(e) => setVisionBaseUrl(e.target.value)} placeholder="留空复用主端点" />
          </label>
        </div>
        <label className="field">
          <span>
            识图 API Key（留空复用主 Key）
            {settings.hasVisionApiKey && <em className="saved-tag">{settings.visionApiKeyMasked}</em>}
          </span>
          <div className="field-inline">
            <input
              type="password"
              value={visionApiKey}
              onChange={(e) => setVisionApiKey(e.target.value)}
              placeholder={settings.hasVisionApiKey ? '留空保留原 Key' : '留空复用主 API Key'}
            />
            {settings.hasVisionApiKey && (
              <button type="button" className="btn-ghost" onClick={() => void handleClearKey('vision')}>清除</button>
            )}
          </div>
        </label>
      </div>

      {/* Free Outline Summarizer */}
      <div className="settings-sub-card summary-card">
        <div className="settings-sub-title">🆓 免费精炼 / 导图与流程图总结模型（可选）</div>
        <div className="quick-fill-row">
          <button
            type="button"
            className="quick-fill-btn"
            onClick={() => {
              setSummaryBaseUrl('https://api.siliconflow.cn/v1');
              setSummaryModel('Qwen/Qwen2.5-7B-Instruct');
              onToast('已填入硅基流动免费千问 Qwen2.5-7B');
            }}
          >
            硅基流动 千问 7B（免费）
          </button>
          <button
            type="button"
            className="quick-fill-btn"
            onClick={() => {
              setSummaryBaseUrl('https://open.bigmodel.cn/api/paas/v4');
              setSummaryModel('glm-4-flash');
              onToast('已填入智谱免费 glm-4-flash');
            }}
          >
            智谱 glm-4-flash（免费）
          </button>
        </div>
        <div className="field-row">
          <label className="field">
            <span>总结模型名</span>
            <input value={summaryModel} onChange={(e) => setSummaryModel(e.target.value)} placeholder="Qwen/Qwen2.5-7B-Instruct" />
          </label>
          <label className="field">
            <span>总结 Base URL（可选）</span>
            <input value={summaryBaseUrl} onChange={(e) => setSummaryBaseUrl(e.target.value)} placeholder="留空复用主端点" />
          </label>
        </div>
        <label className="field">
          <span>
            总结 API Key（留空复用主 Key）
            {settings.hasSummaryApiKey && <em className="saved-tag">{settings.summaryApiKeyMasked}</em>}
          </span>
          <div className="field-inline">
            <input
              type="password"
              value={summaryApiKey}
              onChange={(e) => setSummaryApiKey(e.target.value)}
              placeholder={settings.hasSummaryApiKey ? '留空保留原 Key' : '留空复用主 API Key'}
            />
            {settings.hasSummaryApiKey && (
              <button type="button" className="btn-ghost" onClick={() => void handleClearKey('summary')}>清除</button>
            )}
          </div>
        </label>
      </div>

      {/* Image Generation */}
      <div className="settings-sub-card">
        <div className="settings-sub-title">🎨 AI 生图模型（可选，对话说「画一张…」）</div>
        <div className="field-row">
          <label className="field">
            <span>生图模型名</span>
            <input value={imageModel} onChange={(e) => setImageModel(e.target.value)} placeholder="Kwai-Kolors/Kolors" />
          </label>
          <label className="field">
            <span>生图 Base URL（可选）</span>
            <input value={imageBaseUrl} onChange={(e) => setImageBaseUrl(e.target.value)} placeholder="留空复用主端点" />
          </label>
        </div>
        <label className="field">
          <span>
            生图 API Key（留空复用主 Key）
            {settings.hasImageApiKey && <em className="saved-tag">{settings.imageApiKeyMasked}</em>}
          </span>
          <div className="field-inline">
            <input
              type="password"
              value={imageApiKey}
              onChange={(e) => setImageApiKey(e.target.value)}
              placeholder={settings.hasImageApiKey ? '留空保留原 Key' : '留空复用主 API Key'}
            />
            {settings.hasImageApiKey && (
              <button type="button" className="btn-ghost" onClick={() => void handleClearKey('image')}>清除</button>
            )}
          </div>
        </label>
      </div>

      {/* ASR Voice */}
      <div className="field-row">
        <label className="field">
          <span>云端 ASR 模型名</span>
          <input value={asrModel} onChange={(e) => setAsrModel(e.target.value)} placeholder="FunAudioLLM/SenseVoiceSmall" />
        </label>
        <label className="field">
          <span>云端 ASR Base URL</span>
          <input value={asrBaseUrl} onChange={(e) => setAsrBaseUrl(e.target.value)} placeholder="https://api.siliconflow.cn/v1" />
        </label>
      </div>
      <div className="field-row">
        <label className="field">
          <span>
            云端 ASR API Key
            {settings.hasAsrApiKey && <em className="saved-tag">{settings.asrApiKeyMasked}</em>}
          </span>
          <div className="field-inline">
            <input
              type="password"
              value={asrApiKey}
              onChange={(e) => setAsrApiKey(e.target.value)}
              placeholder={settings.hasAsrApiKey ? '留空保留' : '留空复用主 Key'}
            />
            {settings.hasAsrApiKey && (
              <button type="button" className="btn-ghost" onClick={() => void handleClearKey('asr')}>清除</button>
            )}
          </div>
        </label>
        <label className="field">
          <span>本地离线 ASR 地址（可选）</span>
          <input value={localAsrUrl} onChange={(e) => setLocalAsrUrl(e.target.value)} placeholder="http://127.0.0.1:8090/v1" />
        </label>
      </div>

      <div className="settings-sub-card">
        <div className="settings-sub-title">
          访问令牌（AUTH_TOKEN）与电脑同步配置{' '}
          {settings.authTokenEnabled ? <em className="saved-tag">已启用</em> : <em className="empty-tag">未设置</em>}
        </div>
        <div className="modal-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
          <button type="button" className="secondary-btn" disabled={creatingPair} onClick={() => void handleCreatePair()}>
            {creatingPair ? '生成中…' : '📱 生成手机配对码'}
          </button>
          <button type="button" className="secondary-btn" disabled={generatingToken} onClick={() => void handleGenerateToken()}>
            {generatingToken ? '生成中…' : '一键自动生成 AUTH_TOKEN'}
          </button>
          <button type="button" className="secondary-btn" onClick={handleExportSyncConfig}>
            导出 sync.config.json
          </button>
        </div>

        <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px dashed rgba(24,24,27,0.12)' }}>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
            个人登录密码（远方无电脑时 App 直接登录）{' '}
            {settings.authPasswordEnabled ? <em className="saved-tag">已设置</em> : <em className="empty-tag">未设置</em>}
          </div>
          <div className="field-inline">
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={settings.authPasswordEnabled ? '输入新密码以更新（至少 4 位）' : '设置个人登录密码（至少 4 位）'}
            />
            <button type="button" className="secondary-btn" disabled={savingPassword} onClick={() => void handleSavePassword()}>
              {settings.authPasswordEnabled ? '更新密码' : '设置密码'}
            </button>
            {settings.authPasswordEnabled && (
              <button type="button" className="btn-ghost" disabled={savingPassword} onClick={() => void handleClearPassword()}>
                清除
              </button>
            )}
          </div>
        </div>

        {pairInfo && (
          <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 12, background: '#fafaf9', border: '1px solid rgba(15,118,110,0.22)', textAlign: 'center' }}>
            <img src={pairInfo.qrDataUrl} alt="手机配对二维码" style={{ width: 170, height: 170, borderRadius: 8, background: '#fff' }} />
            <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: '0.12em', color: '#0f766e', marginTop: 4 }}>{pairInfo.formattedCode}</div>
            <div style={{ fontSize: 11.5, color: '#52525b', marginBottom: 6 }}>5 分钟内有效 · 一次性使用，用完即毁</div>
            <button type="button" className="btn-ghost" onClick={() => void handleCopyPairUri()}>📋 复制配对口令</button>
          </div>
        )}

        {generatedToken && (
          <div style={{ marginTop: 8, padding: '8px 10px', borderRadius: 10, background: 'rgba(15,118,110,0.06)', border: '1px solid rgba(15,118,110,0.2)', fontSize: 12 }}>
            <div style={{ marginBottom: 4, color: '#0f766e', fontWeight: 600 }}>新令牌仅展示本次，请及时保存至 App 与 sync.config.json：</div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <code style={{ wordBreak: 'break-all', flex: 1 }}>{generatedToken}</code>
              <button type="button" className="btn-ghost" onClick={() => void handleCopyToken()}>复制令牌</button>
            </div>
          </div>
        )}
      </div>

      {settings.authTokenEnabled && (
        <label className="field">
          <span>前端访问 Token</span>
          <input type="password" value={localAuth} onChange={(e) => setLocalAuth(e.target.value)} placeholder="Bearer Token" />
        </label>
      )}

      {testResult && (
        <div className={`test-result ${testResult.ok ? 'ok' : 'err'}`}>
          {testResult.ok ? '✓ ' : '✕ '}
          {testResult.message}
        </div>
      )}

      <div className="modal-actions">
        <button type="button" className="secondary-btn" disabled={testing} onClick={() => void handleTest()}>
          {testing ? '测试中…' : '测试主连接'}
        </button>
        <button type="button" className="primary-btn" disabled={saving} onClick={() => void handleSave()}>
          {saving ? '保存中…' : '💾 保存后端配置'}
        </button>
      </div>

      <div className="snippet-box">
        <div className="snippet-title">MCP 与电脑同步（推荐 sync.config.json）</div>
        <pre>{`# 1) 导出上方 sync.config.json 到 FlowNote 根目录，双击 sync-pc.bat 即可同步\n# 2) 或运行引导向导：python agent/sync.py --init\n# 3) stdio MCP（自动读取同一份 sync.config.json，无需重复填 Token）:\npython agent/mcp_bridge.py`}</pre>
      </div>
    </div>
  );
}
