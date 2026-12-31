export type Attachment = {
  type: 'image' | 'audio' | 'file';
  url: string;
  mime?: string;
  durationMs?: number;
  name?: string;
};

export type MessagePill = {
  tier: 'pending' | 'suggest' | 'L0' | 'L1' | 'L2';
  suggestType?: 'card' | 'handoff';
  label: string;
  assetId?: string;
  filePath?: string;
  version?: number;
  episodeId?: string;
};

export type DecisionMeta = {
  id: string;
  title: string;
  options: Array<{ key: string; label: string }>;
  chosen: string | null;
};

export type StreamMessage = {
  seq: number;
  role: 'user' | 'ai' | 'pc_agent';
  content: string;
  modalities: string[];
  attachments: Attachment[];
  clientId?: string | null;
  meta: {
    pill?: MessagePill;
    quoteSeq?: number;
    quoteText?: string;
    skill?: { id?: string; label: string };
    highlighted?: boolean;
    highlightQuote?: string;
    highlights?: string[];
    decisionId?: string;
    assetId?: string;
    project?: string;
    decision?: DecisionMeta;
    engine?: string;
    model?: string;
    userSeq?: number;
  };
  createdAt: string;
};

export type EnglishCard2Data = {
  headword: string;
  phonetic?: string;
  pos?: string;
  register?: string;
  scenarioZh: string;
  expression: string;
  collocations: string[];
  synonyms: Array<{ expr: string; register: string; note: string }>;
  antonyms: string[];
  examples: string[];
  sceneTags: string[];
  quiz?: string;
};

export type AssetItem = {
  id: string;
  type: string;
  valueTier: 'L1' | 'L2';
  project: string;
  filePath: string;
  title: string;
  summary: string;
  bodyMd: string;
  data: { englishCard?: EnglishCard2Data; userNote?: string } & Record<string, unknown>;
  rejectedOptions: string[];
  status: string;
  version: number;
  syncEligible: boolean;
  attachments: Attachment[];
  sources: number[];
  hasHighlight?: boolean;
  relatedEnglish?: Array<{ id: string; title: string; expression: string; sceneTags: string[] }>;
  createdAt: string;
  updatedAt: string;
};

export type UploadFile = {
  name: string;
  url: string;
  mime: string;
  kind: 'image' | 'audio' | 'file';
  size: number;
  createdAt: string;
};

export type ReviewCard = {
  assetId: string;
  title: string;
  front: string;
  back: string;
  collocations: string;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  dueAt: string;
  lastGrade: string;
};

export type TodoItem = {
  id: string;
  kind: 'task' | 'decision';
  sourceKind: 'user' | 'ai' | 'pc';
  title: string;
  assetId: string | null;
  decisionId: string | null;
  done: boolean;
  createdAt: string;
};

export type McpLog = {
  id: string;
  toolName: string;
  direction: string;
  status: string;
  summary: string;
  durationMs: number;
  createdAt: string;
};

export type VoiceMode = 'auto' | 'api' | 'browser';
export type VoiceLang = 'auto' | 'zh' | 'en' | 'ja';
export type SyncMode = 'realtime' | 'interval' | 'scheduled' | 'manual';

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
  authPasswordEnabled?: boolean;
};

export type ProviderPreset = {
  id: string;
  name: string;
  chatBaseUrl: string;
  chatModel: string;
  visionBaseUrl?: string;
  visionModel: string;
  distillModel: string;
  summaryBaseUrl?: string;
  summaryModel?: string;
  imageBaseUrl?: string;
  imageModel?: string;
  asrBaseUrl: string;
  asrModel: string;
  note: string;
};
