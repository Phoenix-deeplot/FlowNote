import type {
  AssetItem,
  Attachment,
  McpLog,
  ProviderPreset,
  PublicSettings,
  ReviewCard,
  StreamMessage,
  SyncMode,
  TodoItem,
  UploadFile,
  VoiceLang,
  VoiceMode,
} from './types';

const API_BASE_KEY = 'flownote_api_base';

declare global {
  interface Window {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      getPlatform?: () => string;
    };
  }
}

function normalizeServerUrl(raw: string): string {
  const cleaned = raw.trim().replace(/\/+$/, '');
  if (!cleaned) return '';
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  return `https://${cleaned}`;
}

export function isNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.Capacitor?.isNativePlatform?.()) return true;
  return window.location.protocol === 'capacitor:';
}

export function getApiBaseUrl(): string {
  try {
    const saved = localStorage.getItem(API_BASE_KEY);
    if (saved && saved.trim()) return normalizeServerUrl(saved);
  } catch {
    // ignore
  }
  const envUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '';
  return envUrl ? normalizeServerUrl(envUrl) : '';
}

export function setApiBaseUrl(url: string): string {
  const clean = normalizeServerUrl(url);
  try {
    if (clean) localStorage.setItem(API_BASE_KEY, clean);
    else localStorage.removeItem(API_BASE_KEY);
  } catch {
    // ignore
  }
  return clean;
}

export function resolveApiUrl(path: string): string {
  if (!path) return path;
  if (/^(https?:|data:|blob:)/i.test(path)) return path;
  const base = getApiBaseUrl();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

export async function testServerConnection(
  baseUrl: string,
  token?: string
): Promise<{ ok: boolean; version?: string; messages?: number; assets?: number; error?: string }> {
  const clean = normalizeServerUrl(baseUrl);
  const url = clean ? `${clean}/health` : '/health';
  try {
    const headers = new Headers();
    if (token?.trim()) headers.set('Authorization', `Bearer ${token.trim()}`);
    const resp = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
    if (!resp.ok) return { ok: false, error: `HTTP ${resp.status}` };
    const data = (await resp.json()) as HealthStatus;
    if (!data?.ok) return { ok: false, error: '返回格式不符合 FlowNote 服务规范' };
    return { ok: true, version: data.version, messages: data.messages, assets: data.assets };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function getAuthToken(): string {
  try {
    return localStorage.getItem('flownote_auth_token') || localStorage.getItem('zhitree_auth_token') || '';
  } catch {
    return '';
  }
}

export function setAuthToken(token: string): void {
  try {
    if (token.trim()) localStorage.setItem('flownote_auth_token', token.trim());
    else localStorage.removeItem('flownote_auth_token');
  } catch {
    // ignore
  }
}

export async function generateBackendAuthToken(): Promise<{
  ok: boolean;
  authToken: string;
  settings: PublicSettings;
}> {
  const res = await apiFetch<{ ok: boolean; authToken: string; settings: PublicSettings }>(
    '/v1/settings/generate-token',
    { method: 'POST' }
  );
  if (res.authToken) setAuthToken(res.authToken);
  return res;
}

export function buildSyncConfigText(opts?: {
  server?: string;
  outDir?: string;
  authToken?: string;
  mode?: 'watch' | 'once';
}): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://flownote-api.zhitree.top';
  const cfg = {
    server: normalizeServerUrl(opts?.server ?? (getApiBaseUrl() || origin)) || origin,
    outDir: (opts?.outDir || 'e:/AI-Notes/zt').trim(),
    authToken: (opts?.authToken ?? getAuthToken()).trim(),
    mode: opts?.mode || 'watch',
    intervalSec: 0,
  };
  return JSON.stringify(cfg, null, 2) + '\n';
}

export function downloadSyncConfigFile(opts?: {
  server?: string;
  outDir?: string;
  authToken?: string;
  mode?: 'watch' | 'once';
}): void {
  const content = buildSyncConfigText(opts);
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'sync.config.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getAuthToken();
  const headers = new Headers(init?.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (!(init?.body instanceof FormData) && init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const resp = await fetch(resolveApiUrl(path), { ...init, headers });
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    let msg = text || `HTTP ${resp.status}`;
    if (text) {
      try {
        const parsed = JSON.parse(text) as { error?: string; code?: string };
        if (parsed.code === 'VERSION_CONFLICT') {
          msg = `VERSION_CONFLICT (HTTP 409): ${parsed.error || 'Version conflict'}`;
        } else if (parsed.error) {
          msg = parsed.error;
        }
      } catch {
        // keep raw text
      }
    }
    throw new Error(msg);
  }
  return (await resp.json()) as T;
}

export type HealthStatus = {
  ok: boolean;
  service: string;
  version?: string;
  messages: number;
  assets: number;
  uploads?: number;
  highlights?: number;
  sseClients: number;
};

export async function fetchHealth(): Promise<HealthStatus> {
  return apiFetch('/health');
}

export async function fetchMessages(): Promise<StreamMessage[]> {
  const data = await apiFetch<{ messages: StreamMessage[] }>('/v1/stream/messages?limit=120');
  return data.messages;
}

export async function sendMessage(payload: {
  text: string;
  clientId: string;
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
}): Promise<{ userMessage: StreamMessage; aiMessage: StreamMessage | null; deduplicated?: boolean }> {
  return apiFetch('/v1/stream/messages', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function saveMessageAsCard(
  aiSeq: number,
  mode: 'card' | 'handoff' | 'english' = 'card',
  useLlm = false
): Promise<{ ok: boolean; assetId?: string; engine?: string; op?: string; similarity?: number }> {
  return apiFetch(`/v1/stream/messages/${aiSeq}/save`, {
    method: 'POST',
    body: JSON.stringify({ mode, useLlm }),
  });
}

export async function setHighlight(
  seq: number,
  enable: boolean,
  quoteText?: string
): Promise<{ ok: boolean; highlighted: boolean; highlights?: string[] }> {
  if (!enable) {
    const qs = quoteText ? `?quote=${encodeURIComponent(quoteText)}` : '';
    return apiFetch(`/v1/stream/messages/${seq}/highlight${qs}`, { method: 'DELETE' });
  }
  return apiFetch(`/v1/stream/messages/${seq}/highlight`, {
    method: 'POST',
    body: JSON.stringify({ quoteText }),
  });
}

export async function uploadAttachment(
  file: File | Blob,
  filename?: string,
  extractedText?: string
): Promise<Attachment & { size: number; extractedChars?: number }> {
  const form = new FormData();
  form.append('file', file, filename || (file instanceof File ? file.name : 'upload.bin'));
  if (extractedText && extractedText.trim()) {
    form.append('extractedText', extractedText.trim().slice(0, 80000));
  }
  return apiFetch('/v1/assets/upload', { method: 'POST', body: form });
}

export async function fetchUploads(): Promise<UploadFile[]> {
  const data = await apiFetch<{ files: UploadFile[] }>('/v1/uploads');
  return data.files;
}

export async function generateExportOutline(payload: {
  title: string;
  body: string;
  kind: 'mindmap' | 'diagram';
}): Promise<{ ok: boolean; title: string; outlineMd: string; engine: 'llm' | 'local_algo'; model: string }> {
  return apiFetch('/v1/export/outline', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function generateImage(prompt: string): Promise<{
  ok: boolean;
  attachment?: Attachment;
  model?: string;
  error?: string;
}> {
  return apiFetch('/v1/images/generate', {
    method: 'POST',
    body: JSON.stringify({ prompt }),
  });
}

export async function deleteUpload(name: string): Promise<void> {
  await apiFetch(`/v1/uploads/${encodeURIComponent(name)}`, { method: 'DELETE' });
}

export async function transcribeVoice(
  blob: Blob,
  mimeType: string,
  durationMs: number
): Promise<{
  audioUrl: string;
  mime: string;
  durationMs: number;
  text: string;
  engine: 'local_asr' | 'cloud_api' | 'none';
  latencyMs?: number;
  message: string;
}> {
  const ext = mimeType.includes('mp4') || mimeType.includes('m4a')
    ? 'm4a'
    : mimeType.includes('ogg')
      ? 'ogg'
      : 'webm';
  const form = new FormData();
  form.append('file', blob, `voice.${ext}`);
  form.append('durationMs', String(Math.round(durationMs)));
  return apiFetch('/v1/voice/transcribe', { method: 'POST', body: form });
}

export async function fetchAssets(tier?: string, includeArchived = false): Promise<AssetItem[]> {
  const params = new URLSearchParams();
  if (tier) params.set('tier', tier);
  if (includeArchived) params.set('archived', '1');
  const qs = params.toString() ? `?${params.toString()}` : '';
  const data = await apiFetch<{ assets: AssetItem[] }>(`/v1/assets${qs}`);
  return data.assets;
}

export type AssetPatchPayload = {
  title?: string;
  summary?: string;
  bodyMd?: string;
  project?: string;
  status?: 'active' | 'archived' | 'done' | 'ready_for_codex';
  syncEligible?: boolean;
  rejectedOptions?: string[];
  userNote?: string;
  expectedVersion?: number;
  origin?: 'mobile' | 'pc' | 'web' | 'mcp';
  englishCard?: {
    headword?: string;
    expression?: string;
    scenarioZh?: string;
    collocations?: string[];
    sceneTags?: string[];
  };
};

export async function patchAsset(
  id: string,
  patch: AssetPatchPayload
): Promise<{ ok: boolean; asset: AssetItem | null }> {
  return apiFetch(`/v1/assets/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function refineAsset(id: string): Promise<{ ok: boolean; asset: AssetItem | null; engine: string }> {
  return apiFetch(`/v1/assets/${encodeURIComponent(id)}/refine`, {
    method: 'POST',
  });
}

export async function deleteAsset(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/v1/assets/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export type SyncChangeEvent = {
  seq: number;
  asset_id: string;
  op: string;
  created_at: string;
};

export type SyncChangesResponse = {
  since: number;
  latestSeq: number;
  events: SyncChangeEvent[];
  assets: AssetItem[];
  todoChanged?: boolean;
  deletedAssetIds?: string[];
};

export async function fetchSyncChanges(since: number): Promise<SyncChangesResponse> {
  return apiFetch(`/v1/changes?since=${encodeURIComponent(String(since))}`);
}

export async function searchAssets(query: string, tier?: string): Promise<AssetItem[]> {
  const params = new URLSearchParams({ q: query });
  if (tier) params.set('tier', tier);
  const data = await apiFetch<{ hits: AssetItem[] }>(`/v1/search?${params.toString()}`);
  return data.hits;
}

export async function resolveDecision(decisionId: string, choice: string): Promise<{ ok: boolean; asset: AssetItem | null }> {
  return apiFetch(`/v1/decisions/${encodeURIComponent(decisionId)}/resolve`, {
    method: 'POST',
    body: JSON.stringify({ choice }),
  });
}

export async function fetchReviewNext(): Promise<{
  totalCards: number;
  reviewHour: number;
  isEvening: boolean;
  dueCards: ReviewCard[];
  tonightCards: ReviewCard[];
}> {
  return apiFetch('/v1/review/next?limit=30');
}

export async function gradeReview(
  assetId: string,
  grade: number
): Promise<{ ok: boolean; gradeLabel: string; stability: number; dueAt: string; scheduledDays: number }> {
  return apiFetch(`/v1/review/${encodeURIComponent(assetId)}`, {
    method: 'POST',
    body: JSON.stringify({ grade }),
  });
}

export async function fetchTodos(): Promise<TodoItem[]> {
  const data = await apiFetch<{ todos: TodoItem[] }>('/v1/todos');
  return data.todos;
}

export async function createTodo(payload: {
  title: string;
  sourceKind?: 'user' | 'ai' | 'pc';
  kind?: 'task' | 'decision';
}): Promise<{ ok: boolean; todo: TodoItem }> {
  return apiFetch('/v1/todos', { method: 'POST', body: JSON.stringify(payload) });
}

export async function toggleTodo(id: string, done: boolean): Promise<void> {
  await apiFetch(`/v1/todos/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ done }),
  });
}

export async function updateTodo(id: string, patch: { title?: string; done?: boolean }): Promise<void> {
  await apiFetch(`/v1/todos/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function deleteTodo(id: string): Promise<void> {
  await apiFetch(`/v1/todos/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function fetchSettings(): Promise<{ settings: PublicSettings; presets: ProviderPreset[] }> {
  return apiFetch('/v1/settings');
}

export async function saveSettings(patch: {
  chatBaseUrl?: string;
  chatApiKey?: string;
  chatModel?: string;
  visionBaseUrl?: string;
  visionApiKey?: string;
  visionModel?: string;
  distillModel?: string;
  summaryBaseUrl?: string;
  summaryApiKey?: string;
  summaryModel?: string;
  imageBaseUrl?: string;
  imageApiKey?: string;
  imageModel?: string;
  voiceMode?: VoiceMode;
  voiceLang?: VoiceLang;
  localAsrUrl?: string;
  asrBaseUrl?: string;
  asrApiKey?: string;
  asrModel?: string;
  autoEnglishCard?: boolean;
  reviewHour?: number;
  syncMode?: SyncMode;
  syncIntervalMin?: number;
  syncHour?: number;
  authToken?: string;
  clearChatApiKey?: boolean;
  clearVisionApiKey?: boolean;
  clearSummaryApiKey?: boolean;
  clearImageApiKey?: boolean;
  clearAsrApiKey?: boolean;
  clearAuthToken?: boolean;
}): Promise<{ settings: PublicSettings }> {
  return apiFetch('/v1/settings', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
}

export async function testSettings(): Promise<{ ok: boolean; latencyMs: number; model: string; message: string }> {
  return apiFetch('/v1/settings/test', { method: 'POST' });
}

export async function fetchMcpLogs(): Promise<McpLog[]> {
  const data = await apiFetch<{ logs: McpLog[] }>('/v1/mcp/logs');
  return data.logs;
}

export async function triggerMcpDemoDecision(): Promise<Record<string, unknown>> {
  const nonce = Date.now().toString().slice(-4);
  const token = getAuthToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const resp = await fetch(resolveApiUrl('/mcp'), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: {
        name: 'progress_report',
        arguments: {
          project: 'seo-tools',
          summary: `Codex 已完成长尾词生成器（#${nonce}），等待手机端拍板部署方式：`,
          needs_decision: {
            title: `部署方案二选一（#${nonce}）`,
            options: [
              { key: 'vps', label: 'A. 国内 VPS + SQLite（低延迟）' },
              { key: 'cf', label: 'B. Cloudflare Workers + D1（零运维）' },
            ],
          },
        },
      },
    }),
  });
  if (!resp.ok) throw new Error(`MCP HTTP ${resp.status}`);
  return (await resp.json()) as Record<string, unknown>;
}

export async function triggerMcpDemoCapture(): Promise<Record<string, unknown>> {
  const nonce = Date.now().toString().slice(-4);
  const token = getAuthToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const resp = await fetch(resolveApiUrl('/mcp'), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: {
        name: 'capture',
        arguments: {
          title: `外部 AI 写入测试卡片 #${nonce}`,
          body_md: '## 来源\n由 Codex / Cursor 通过 MCP `capture` 工具直接写入流记。',
          type: 'knowledge_card',
          project: 'mcp-demo',
          value_tier: 'L1',
        },
      },
    }),
  });
  if (!resp.ok) throw new Error(`MCP HTTP ${resp.status}`);
  return (await resp.json()) as Record<string, unknown>;
}

export function subscribeEvents(onEvent: (event: string, data: Record<string, unknown>) => void): () => void {
  const token = getAuthToken();
  const rel = token ? `/v1/stream/events?token=${encodeURIComponent(token)}` : '/v1/stream/events';
  const es = new EventSource(resolveApiUrl(rel));
  const events = [
    'pill.updated',
    'highlight.updated',
    'decision.pushed',
    'decision.resolved',
    'asset.updated',
    'todo.updated',
    'upload.created',
    'message.created',
  ];
  for (const ev of events) {
    es.addEventListener(ev, (e) => {
      try {
        onEvent(ev, JSON.parse((e as MessageEvent).data) as Record<string, unknown>);
      } catch {
        // ignore
      }
    });
  }
  return () => es.close();
}

export async function compressImageFile(file: File, maxDim = 1600): Promise<Blob> {
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob((blob) => resolve(blob || file), 'image/jpeg', 0.82);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

export function speakEnglish(text: string, accent: 'en-US' | 'en-GB' = 'en-US'): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = accent;
  utter.rate = 0.94;
  window.speechSynthesis.speak(utter);
}
