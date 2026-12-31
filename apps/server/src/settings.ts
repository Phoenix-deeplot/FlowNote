import { nowIso, type SqlDriver } from './db.ts';

export type VoiceMode = 'auto' | 'api' | 'browser';
export type VoiceLang = 'auto' | 'zh' | 'en' | 'ja';
export type SyncMode = 'realtime' | 'interval' | 'scheduled' | 'manual';

export type RuntimeSettings = {
  chatBaseUrl: string;
  chatApiKey: string;
  chatModel: string;
  visionBaseUrl: string;
  visionApiKey: string;
  visionModel: string;
  distillModel: string;
  summaryBaseUrl: string;
  summaryApiKey: string;
  summaryModel: string;
  imageBaseUrl: string;
  imageApiKey: string;
  imageModel: string;
  voiceMode: VoiceMode;
  voiceLang: VoiceLang;
  localAsrUrl: string;
  asrBaseUrl: string;
  asrApiKey: string;
  asrModel: string;
  autoEnglishCard: boolean;
  reviewHour: number;
  syncMode: SyncMode;
  syncIntervalMin: number;
  syncHour: number;
  authToken: string;
  authPasswordHash: string;
};

export type PublicSettings = {
  chatBaseUrl: string;
  chatApiKeyMasked: string;
  hasChatApiKey: boolean;
  chatModel: string;
  visionBaseUrl: string;
  visionApiKeyMasked: string;
  hasVisionApiKey: boolean;
  visionModel: string;
  distillModel: string;
  summaryBaseUrl: string;
  summaryApiKeyMasked: string;
  hasSummaryApiKey: boolean;
  summaryModel: string;
  imageBaseUrl: string;
  imageApiKeyMasked: string;
  hasImageApiKey: boolean;
  imageModel: string;
  voiceMode: VoiceMode;
  voiceLang: VoiceLang;
  localAsrUrl: string;
  asrBaseUrl: string;
  asrApiKeyMasked: string;
  hasAsrApiKey: boolean;
  asrModel: string;
  autoEnglishCard: boolean;
  reviewHour: number;
  syncMode: SyncMode;
  syncIntervalMin: number;
  syncHour: number;
  authTokenEnabled: boolean;
  authPasswordEnabled: boolean;
};

export type SettingsPatch = Partial<RuntimeSettings> & {
  clearChatApiKey?: boolean;
  clearVisionApiKey?: boolean;
  clearSummaryApiKey?: boolean;
  clearImageApiKey?: boolean;
  clearAsrApiKey?: boolean;
  clearAuthToken?: boolean;
  authPassword?: string;
  clearAuthPassword?: boolean;
};

export type EnvSeed = {
  OPENAI_BASE_URL?: string;
  OPENAI_API_KEY?: string;
  OPENAI_MODEL?: string;
  VISION_BASE_URL?: string;
  VISION_API_KEY?: string;
  VISION_MODEL?: string;
  SUMMARY_BASE_URL?: string;
  SUMMARY_API_KEY?: string;
  SUMMARY_MODEL?: string;
  IMAGE_BASE_URL?: string;
  IMAGE_API_KEY?: string;
  IMAGE_MODEL?: string;
  ASR_BASE_URL?: string;
  ASR_API_KEY?: string;
  ASR_MODEL?: string;
  LOCAL_ASR_URL?: string;
  AUTH_TOKEN?: string;
  ADMIN_PASSWORD?: string;
  APP_HOST?: string;
  LOCK_MODEL_SETTINGS?: string;
};

export function isModelSettingsLocked(envSeed?: EnvSeed): boolean {
  const raw = (envSeed?.LOCK_MODEL_SETTINGS || '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes';
}

export function stripPlatformModelPatch(patch: SettingsPatch): SettingsPatch {
  const safe: SettingsPatch = {};
  if (patch.voiceMode !== undefined) safe.voiceMode = patch.voiceMode;
  if (patch.voiceLang !== undefined) safe.voiceLang = patch.voiceLang;
  if (patch.autoEnglishCard !== undefined) safe.autoEnglishCard = patch.autoEnglishCard;
  if (patch.reviewHour !== undefined) safe.reviewHour = patch.reviewHour;
  if (patch.syncMode !== undefined) safe.syncMode = patch.syncMode;
  if (patch.syncIntervalMin !== undefined) safe.syncIntervalMin = patch.syncIntervalMin;
  if (patch.syncHour !== undefined) safe.syncHour = patch.syncHour;
  return safe;
}

export const PROVIDER_PRESETS = [
  {
    id: 'openai',
    name: 'OpenAI',
    chatBaseUrl: 'https://api.openai.com/v1',
    chatModel: 'gpt-4o-mini',
    visionBaseUrl: 'https://api.openai.com/v1',
    visionModel: 'gpt-4o-mini',
    distillModel: 'gpt-4o-mini',
    imageBaseUrl: 'https://api.openai.com/v1',
    imageModel: 'gpt-image-1',
    asrBaseUrl: 'https://api.openai.com/v1',
    asrModel: 'whisper-1',
    note: '对话、识图、生图、Whisper 语音一体通',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    chatBaseUrl: 'https://api.deepseek.com/v1',
    chatModel: 'deepseek-chat',
    visionModel: '',
    distillModel: 'deepseek-chat',
    imageBaseUrl: '',
    imageModel: '',
    asrBaseUrl: '',
    asrModel: '',
    note: '纯文本性价比极高（生图/语音可单独配硅基流动或智谱 Key）',
  },
  {
    id: 'zhipu',
    name: '智谱 GLM',
    chatBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    chatModel: 'glm-4-flash',
    visionBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    visionModel: 'glm-4v-flash',
    distillModel: 'glm-4-flash',
    summaryBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    summaryModel: 'glm-4-flash',
    imageBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    imageModel: 'cogview-3-flash',
    asrBaseUrl: '',
    asrModel: '',
    note: '国内直连低延迟，Flash 系列含免费文字/识图/生图',
  },
  {
    id: 'siliconflow',
    name: '硅基流动',
    chatBaseUrl: 'https://api.siliconflow.cn/v1',
    chatModel: 'Qwen/Qwen2.5-7B-Instruct',
    visionBaseUrl: 'https://api.siliconflow.cn/v1',
    visionModel: 'Qwen/Qwen2.5-VL-7B-Instruct',
    distillModel: 'deepseek-ai/DeepSeek-V3',
    summaryBaseUrl: 'https://api.siliconflow.cn/v1',
    summaryModel: 'Qwen/Qwen2.5-7B-Instruct',
    imageBaseUrl: 'https://api.siliconflow.cn/v1',
    imageModel: 'Kwai-Kolors/Kolors',
    asrBaseUrl: 'https://api.siliconflow.cn/v1',
    asrModel: 'FunAudioLLM/SenseVoiceSmall',
    note: '含免费千问 Qwen2.5-7B 导图概括 + Kolors 生图 + SenseVoice 语音',
  },
] as const;

const SETTING_KEYS: Array<keyof RuntimeSettings> = [
  'chatBaseUrl',
  'chatApiKey',
  'chatModel',
  'visionBaseUrl',
  'visionApiKey',
  'visionModel',
  'distillModel',
  'summaryBaseUrl',
  'summaryApiKey',
  'summaryModel',
  'imageBaseUrl',
  'imageApiKey',
  'imageModel',
  'voiceMode',
  'voiceLang',
  'localAsrUrl',
  'asrBaseUrl',
  'asrApiKey',
  'asrModel',
  'autoEnglishCard',
  'reviewHour',
  'syncMode',
  'syncIntervalMin',
  'syncHour',
  'authToken',
  'authPasswordHash',
];

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  if (!clean || clean.length % 2 !== 0) return new Uint8Array(0);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    const val = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    if (!Number.isFinite(val)) return new Uint8Array(0);
    out[i] = val;
  }
  return out;
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function makeAuthToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return 'fn_' + bytesToHex(bytes);
}

const PBKDF2_ITERS = 100000;

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERS },
    key,
    256
  );
  return `pbkdf2$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(bits))}`;
}

export async function verifyPasswordHash(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const salt = hexToBytes(parts[1]);
  const expectedHex = parts[2].toLowerCase();
  if (salt.length < 8 || expectedHex.length !== 64) return false;
  const saltCopy = new Uint8Array(salt.byteLength);
  saltCopy.set(salt);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: saltCopy, iterations: PBKDF2_ITERS },
    key,
    256
  );
  return timingSafeEqualStr(bytesToHex(new Uint8Array(bits)), expectedHex);
}

export async function verifyAdminPassword(
  password: string,
  settings: RuntimeSettings,
  envSeed?: EnvSeed
): Promise<boolean> {
  const input = password.trim();
  if (!input) return false;
  if (settings.authPasswordHash) {
    return verifyPasswordHash(input, settings.authPasswordHash);
  }
  const envPass = (envSeed?.ADMIN_PASSWORD || '').trim();
  if (!envPass) return false;
  return timingSafeEqualStr(input, envPass);
}

function clampReviewHour(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 21;
  return Math.max(0, Math.min(23, Math.floor(n)));
}

function clampSyncInterval(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 5;
  return Math.max(1, Math.min(1440, Math.floor(n)));
}

export function maskSecret(value: string): string {
  const v = value.trim();
  if (!v) return '';
  if (v.length <= 8) return '****';
  return `${v.slice(0, 4)}****${v.slice(-4)}`;
}

export async function getSettings(driver: SqlDriver, envSeed?: EnvSeed): Promise<RuntimeSettings> {
  const rows = await driver.all<{ key: string; value: string }>('SELECT key, value FROM settings');
  const map = new Map<string, string>();
  for (const r of rows) map.set(r.key, r.value);

  const voiceRaw = map.get('voiceMode') ?? 'auto';
  const voiceMode: VoiceMode =
    voiceRaw === 'api' || voiceRaw === 'browser' || voiceRaw === 'auto' ? voiceRaw : 'auto';

  const langRaw = map.get('voiceLang') ?? 'auto';
  const voiceLang: VoiceLang =
    langRaw === 'auto' || langRaw === 'zh' || langRaw === 'en' || langRaw === 'ja' ? langRaw : 'auto';

  const autoEngRaw = map.get('autoEnglishCard');
  const autoEnglishCard = autoEngRaw === undefined ? true : autoEngRaw !== 'false' && autoEngRaw !== '0';

  const syncRaw = map.get('syncMode') ?? 'interval';
  const syncMode: SyncMode =
    syncRaw === 'realtime' || syncRaw === 'interval' || syncRaw === 'scheduled' || syncRaw === 'manual'
      ? syncRaw
      : 'interval';

  return {
    chatBaseUrl: (map.get('chatBaseUrl') || envSeed?.OPENAI_BASE_URL || 'https://api.openai.com/v1').trim(),
    chatApiKey: (map.get('chatApiKey') || envSeed?.OPENAI_API_KEY || '').trim(),
    chatModel: (map.get('chatModel') || envSeed?.OPENAI_MODEL || 'gpt-4o-mini').trim(),
    visionBaseUrl: (map.get('visionBaseUrl') || envSeed?.VISION_BASE_URL || '').trim().replace(/\/+$/, ''),
    visionApiKey: (map.get('visionApiKey') || envSeed?.VISION_API_KEY || '').trim(),
    visionModel: (map.get('visionModel') || envSeed?.VISION_MODEL || '').trim(),
    distillModel: (map.get('distillModel') || '').trim(),
    summaryBaseUrl: (map.get('summaryBaseUrl') || envSeed?.SUMMARY_BASE_URL || '').trim().replace(/\/+$/, ''),
    summaryApiKey: (map.get('summaryApiKey') || envSeed?.SUMMARY_API_KEY || '').trim(),
    summaryModel: (map.get('summaryModel') || envSeed?.SUMMARY_MODEL || '').trim(),
    imageBaseUrl: (map.get('imageBaseUrl') || envSeed?.IMAGE_BASE_URL || '').trim().replace(/\/+$/, ''),
    imageApiKey: (map.get('imageApiKey') || envSeed?.IMAGE_API_KEY || '').trim(),
    imageModel: (map.get('imageModel') || envSeed?.IMAGE_MODEL || '').trim(),
    voiceMode,
    voiceLang,
    localAsrUrl: (map.get('localAsrUrl') || envSeed?.LOCAL_ASR_URL || '').trim().replace(/\/+$/, ''),
    asrBaseUrl: (map.get('asrBaseUrl') || envSeed?.ASR_BASE_URL || '').trim(),
    asrApiKey: (map.get('asrApiKey') || envSeed?.ASR_API_KEY || '').trim(),
    asrModel: (map.get('asrModel') || envSeed?.ASR_MODEL || 'whisper-1').trim(),
    autoEnglishCard,
    reviewHour: clampReviewHour(map.get('reviewHour') ?? 21),
    syncMode,
    syncIntervalMin: clampSyncInterval(map.get('syncIntervalMin') ?? 5),
    syncHour: clampReviewHour(map.get('syncHour') ?? 21),
    authToken: (map.get('authToken') || envSeed?.AUTH_TOKEN || '').trim(),
    authPasswordHash: (map.get('authPasswordHash') || '').trim(),
  };
}

export async function getPublicSettings(driver: SqlDriver, envSeed?: EnvSeed): Promise<PublicSettings> {
  const s = await getSettings(driver, envSeed);
  return {
    chatBaseUrl: s.chatBaseUrl,
    chatApiKeyMasked: maskSecret(s.chatApiKey),
    hasChatApiKey: s.chatApiKey.length > 0,
    chatModel: s.chatModel,
    visionBaseUrl: s.visionBaseUrl,
    visionApiKeyMasked: maskSecret(s.visionApiKey),
    hasVisionApiKey: s.visionApiKey.length > 0,
    visionModel: s.visionModel,
    distillModel: s.distillModel,
    summaryBaseUrl: s.summaryBaseUrl,
    summaryApiKeyMasked: maskSecret(s.summaryApiKey),
    hasSummaryApiKey: s.summaryApiKey.length > 0,
    summaryModel: s.summaryModel,
    imageBaseUrl: s.imageBaseUrl,
    imageApiKeyMasked: maskSecret(s.imageApiKey),
    hasImageApiKey: s.imageApiKey.length > 0,
    imageModel: s.imageModel,
    voiceMode: s.voiceMode,
    voiceLang: s.voiceLang,
    localAsrUrl: s.localAsrUrl,
    asrBaseUrl: s.asrBaseUrl,
    asrApiKeyMasked: maskSecret(s.asrApiKey),
    hasAsrApiKey: s.asrApiKey.length > 0,
    asrModel: s.asrModel,
    autoEnglishCard: s.autoEnglishCard,
    reviewHour: s.reviewHour,
    syncMode: s.syncMode,
    syncIntervalMin: s.syncIntervalMin,
    syncHour: s.syncHour,
    authTokenEnabled: s.authToken.length > 0,
    authPasswordEnabled: s.authPasswordHash.length > 0 || Boolean((envSeed?.ADMIN_PASSWORD || '').trim()),
  };
}

export async function updateSettings(
  driver: SqlDriver,
  patch: SettingsPatch,
  envSeed?: EnvSeed
): Promise<PublicSettings> {
  const current = await getSettings(driver, envSeed);
  const next: RuntimeSettings = { ...current };

  if (patch.clearChatApiKey) {
    next.chatApiKey = '';
  } else if (typeof patch.chatApiKey === 'string') {
    const trimmed = patch.chatApiKey.trim();
    if (trimmed && !trimmed.includes('****')) next.chatApiKey = trimmed;
  }

  if (patch.clearVisionApiKey) {
    next.visionApiKey = '';
  } else if (typeof patch.visionApiKey === 'string') {
    const trimmed = patch.visionApiKey.trim();
    if (trimmed && !trimmed.includes('****')) next.visionApiKey = trimmed;
  }

  if (patch.clearSummaryApiKey) {
    next.summaryApiKey = '';
  } else if (typeof patch.summaryApiKey === 'string') {
    const trimmed = patch.summaryApiKey.trim();
    if (trimmed && !trimmed.includes('****')) next.summaryApiKey = trimmed;
  }

  if (patch.clearImageApiKey) {
    next.imageApiKey = '';
  } else if (typeof patch.imageApiKey === 'string') {
    const trimmed = patch.imageApiKey.trim();
    if (trimmed && !trimmed.includes('****')) next.imageApiKey = trimmed;
  }

  if (patch.clearAsrApiKey) {
    next.asrApiKey = '';
  } else if (typeof patch.asrApiKey === 'string') {
    const trimmed = patch.asrApiKey.trim();
    if (trimmed && !trimmed.includes('****')) next.asrApiKey = trimmed;
  }

  if (patch.clearAuthToken) {
    next.authToken = '';
  } else if (typeof patch.authToken === 'string') {
    const trimmed = patch.authToken.trim();
    if (trimmed && !trimmed.includes('****')) next.authToken = trimmed;
  }

  if (patch.clearAuthPassword) {
    next.authPasswordHash = '';
  } else if (typeof patch.authPassword === 'string') {
    const trimmed = patch.authPassword.trim();
    if (trimmed.length >= 4) {
      next.authPasswordHash = await hashPassword(trimmed);
      if (!next.authToken) {
        next.authToken = makeAuthToken();
      }
    }
  }

  if (typeof patch.chatBaseUrl === 'string') next.chatBaseUrl = patch.chatBaseUrl.trim().replace(/\/+$/, '');
  if (typeof patch.chatModel === 'string') next.chatModel = patch.chatModel.trim();
  if (typeof patch.visionBaseUrl === 'string') next.visionBaseUrl = patch.visionBaseUrl.trim().replace(/\/+$/, '');
  if (typeof patch.visionModel === 'string') next.visionModel = patch.visionModel.trim();
  if (typeof patch.distillModel === 'string') next.distillModel = patch.distillModel.trim();
  if (typeof patch.summaryBaseUrl === 'string') next.summaryBaseUrl = patch.summaryBaseUrl.trim().replace(/\/+$/, '');
  if (typeof patch.summaryModel === 'string') next.summaryModel = patch.summaryModel.trim();
  if (typeof patch.imageBaseUrl === 'string') next.imageBaseUrl = patch.imageBaseUrl.trim().replace(/\/+$/, '');
  if (typeof patch.imageModel === 'string') next.imageModel = patch.imageModel.trim();
  if (typeof patch.localAsrUrl === 'string') next.localAsrUrl = patch.localAsrUrl.trim().replace(/\/+$/, '');
  if (typeof patch.asrBaseUrl === 'string') next.asrBaseUrl = patch.asrBaseUrl.trim().replace(/\/+$/, '');
  if (typeof patch.asrModel === 'string') next.asrModel = patch.asrModel.trim();
  if (typeof patch.autoEnglishCard === 'boolean') next.autoEnglishCard = patch.autoEnglishCard;
  if (typeof patch.reviewHour === 'number') next.reviewHour = clampReviewHour(patch.reviewHour);
  if (typeof patch.syncIntervalMin === 'number') next.syncIntervalMin = clampSyncInterval(patch.syncIntervalMin);
  if (typeof patch.syncHour === 'number') next.syncHour = clampReviewHour(patch.syncHour);
  if (
    patch.syncMode === 'realtime' ||
    patch.syncMode === 'interval' ||
    patch.syncMode === 'scheduled' ||
    patch.syncMode === 'manual'
  ) {
    next.syncMode = patch.syncMode;
  }
  if (patch.voiceMode === 'auto' || patch.voiceMode === 'api' || patch.voiceMode === 'browser') {
    next.voiceMode = patch.voiceMode;
  }
  if (patch.voiceLang === 'auto' || patch.voiceLang === 'zh' || patch.voiceLang === 'en' || patch.voiceLang === 'ja') {
    next.voiceLang = patch.voiceLang;
  }

  const ts = nowIso();
  for (const key of SETTING_KEYS) {
    await driver.run(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [key, String(next[key]), ts]
    );
  }

  return getPublicSettings(driver, envSeed);
}
