// Pure Web-API LLM, One-Pass Meta, English Card 2.0, Image Gen & Fail-Fast Multilingual ASR Client (Zero Node.js imports)
import {
  MAX_UPLOAD_BYTES,
  base64ToBytes,
  fileExt,
  isSupportedTextFile,
  readUpload,
  readUploadText,
  safeFileName,
  saveUpload,
  shortId,
  type SqlDriver,
} from './db.ts';
import { parseDocxToMarkdown, parseXlsxToMarkdown } from './docParser.ts';
import { rankKeySentences } from './extractor.ts';
import { getSettings, type EnvSeed } from './settings.ts';

export type ChatAttachment = {
  type: 'image' | 'audio' | 'file';
  url: string;
  mime?: string;
  durationMs?: number;
  name?: string;
};

export type FlowMeta = {
  intent: 'chat' | 'english' | 'artifact' | 'idea';
  suggest: 'none' | 'card' | 'handoff';
  title: string;
  explicitArtifact: boolean;
};

export type EnglishCard2Data = {
  headword: string;
  phonetic: string;
  pos: string;
  register: string;
  scenarioZh: string;
  expression: string;
  collocations: string[];
  synonyms: Array<{ expr: string; register: string; note: string }>;
  antonyms: string[];
  examples: string[];
  sceneTags: string[];
  quiz: string;
  // Backwards-compatible fields for FSRS ReviewView
  front: string;
  back: string;
};

export type DistillationResult = {
  topicSummary: string;
  valueTier: 'L1' | 'L2';
  gateReason: string;
  action: 'create' | 'merge';
  targetAssetId?: string | null;
  assetType: 'living_doc' | 'english_card' | 'knowledge_card' | 'task';
  project: string;
  title: string;
  summary: string;
  bodyMd: string;
  rejectedOptions: string[];
  todos: string[];
  engine: 'llm' | 'local_algo' | 'local_fallback';
};

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) {
      try {
        return JSON.parse(fence[1].trim()) as Record<string, unknown>;
      } catch {
        // continue
      }
    }
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function normalizeInlineEnglishCard(p: Record<string, unknown>, fallbackUserText: string): EnglishCard2Data | null {
  const expression = String(p.expression || p.headword || '').trim();
  if (!expression) return null;
  const scenarioZh = String(p.scenarioZh || fallbackUserText).trim();
  const synonyms = Array.isArray(p.synonyms)
    ? p.synonyms
        .map((item) => {
          if (typeof item === 'string') return { expr: item, register: '通用', note: '' };
          const o = item as Record<string, unknown>;
          return {
            expr: String(o.expr || ''),
            register: String(o.register || '通用'),
            note: String(o.note || ''),
          };
        })
        .filter((x) => x.expr)
    : [];
  return {
    headword: String(p.headword || expression.slice(0, 24)),
    phonetic: String(p.phonetic || ''),
    pos: String(p.pos || 'phrase'),
    register: String(p.register || '通用'),
    scenarioZh,
    expression,
    collocations: Array.isArray(p.collocations) ? p.collocations.map(String) : [],
    synonyms,
    antonyms: Array.isArray(p.antonyms) ? p.antonyms.map(String) : [],
    examples: Array.isArray(p.examples) ? p.examples.map(String) : [],
    sceneTags: Array.isArray(p.sceneTags) ? p.sceneTags.map(String).slice(0, 4) : ['日常'],
    quiz: String(p.quiz || `如何在「${scenarioZh}」场景中自然表达？`),
    front: scenarioZh,
    back: expression,
  };
}

function parseOnePassBlocks(
  rawText: string,
  fallbackUserText: string
): { cleanText: string; meta: FlowMeta; inlineEnglishCard: EnglishCard2Data | null } {
  const flowMatch = rawText.match(/<flow_meta>([\s\S]*?)<\/flow_meta>/i);
  const engMatch = rawText.match(/<eng_card>([\s\S]*?)<\/eng_card>/i);

  const cleanText = rawText
    .replace(/<flow_meta>[\s\S]*?<\/flow_meta>/gi, '')
    .replace(/<eng_card>[\s\S]*?<\/eng_card>/gi, '')
    .trim();

  let meta: FlowMeta = classifyLocally(fallbackUserText, false);
  if (flowMatch) {
    const obj = extractJsonObject(flowMatch[1]);
    if (obj) {
      const intent =
        obj.intent === 'english' || obj.intent === 'artifact' || obj.intent === 'idea'
          ? obj.intent
          : 'chat';
      const suggest = obj.suggest === 'card' || obj.suggest === 'handoff' ? obj.suggest : 'none';
      meta = {
        intent,
        suggest,
        title: String(obj.title || fallbackUserText.slice(0, 18)),
        explicitArtifact: Boolean(obj.explicitArtifact) || intent === 'artifact',
      };
    }
  }

  let inlineEnglishCard: EnglishCard2Data | null = null;
  if (engMatch) {
    const obj = extractJsonObject(engMatch[1]);
    if (obj) inlineEnglishCard = normalizeInlineEnglishCard(obj, fallbackUserText);
  }

  return { cleanText: cleanText || rawText.trim(), meta, inlineEnglishCard };
}

const MAX_FILE_CHARS_PER_ITEM = 16000;
const MAX_FILE_CHARS_TOTAL = 24000;

async function extractTextAttachmentsBlock(
  driver: SqlDriver,
  attachments: ChatAttachment[]
): Promise<{ block: string; summaries: string[] }> {
  const fileAtts = attachments.filter((a) => a.type === 'file' && a.url.startsWith('/uploads/'));
  if (fileAtts.length === 0) return { block: '', summaries: [] };

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const sections: string[] = [];
  const summaries: string[] = [];
  let remaining = MAX_FILE_CHARS_TOTAL;

  for (const att of fileAtts) {
    const stored = await readUpload(driver, safeFileName(att.url));
    if (!stored) continue;
    const displayName = att.name || stored.name;
    const kb = Math.max(0.1, stored.size / 1024).toFixed(1);
    const ext = fileExt(displayName) || fileExt(stored.name);

    let fullText = (await readUploadText(driver, stored.name)).trim();
    if (!fullText) {
      try {
        if (ext === '.docx') {
          fullText = (await parseDocxToMarkdown(stored.bytes)).trim();
        } else if (ext === '.xlsx') {
          fullText = (await parseXlsxToMarkdown(stored.bytes)).trim();
        } else if (isSupportedTextFile(displayName, stored.mime)) {
          fullText = decoder.decode(stored.bytes).replace(/\u0000/g, '').trim();
        }
      } catch (err) {
        console.warn('[extractText]', displayName, err instanceof Error ? err.message : String(err));
      }
    }

    if (!fullText) {
      sections.push(
        `【📎 附件文件：${displayName}（${kb}KB，未提取到可选文字；如为扫描版 PDF 请截图上传交由视觉模型识图）】`
      );
      summaries.push(`${displayName}（${kb}KB，无文字层）`);
      continue;
    }

    const limit = Math.min(MAX_FILE_CHARS_PER_ITEM, Math.max(0, remaining));
    if (limit <= 0) {
      sections.push(`【📎 附件文件：${displayName}（${kb}KB，共 ${fullText.length} 字；本轮总字数已达上限，未再展开）】`);
      summaries.push(`${displayName}（${kb}KB，未展开）`);
      continue;
    }

    const truncated = fullText.length > limit;
    const snippet = truncated ? fullText.slice(0, limit) : fullText;
    remaining -= snippet.length;
    sections.push(
      `【📎 附件文件：${displayName}（${kb}KB，共 ${fullText.length} 字${truncated ? `，已截取前 ${snippet.length} 字` : ''}）】\n\`\`\`\n${snippet}\n\`\`\``
    );
    summaries.push(`${displayName}（${kb}KB · ${fullText.length}字${truncated ? ` · 截前${snippet.length}字` : ''}）`);
  }

  return { block: sections.join('\n\n'), summaries };
}

export function classifyLocally(userText: string, hasImage: boolean, hasFile = false): FlowMeta {
  const t = userText.trim();
  if (/英语|英文|单词|短语|词组|怎么说|表达|翻译|地道的/.test(t)) {
    return { intent: 'english', suggest: 'none', title: t.slice(0, 18), explicitArtifact: false };
  }
  // Strict explicit save/finalize commands only — brainstorming/analysis never auto-creates cards!
  if (/存成卡片|存为卡片|保存为文档|保存成文档|定稿入库|生成卡片并保存|交给电脑执行/.test(t)) {
    return { intent: 'artifact', suggest: 'card', title: t.slice(0, 20), explicitArtifact: true };
  }
  if (hasImage || hasFile || /想法|项目|方案|分析|定价|架构|开发|创业|品牌|seo|商业|计划|策略|总结|报告/i.test(t)) {
    const isHandoff = /交给电脑|codex|实现|开发|架构|写代码/i.test(t);
    return {
      intent: 'idea',
      suggest: isHandoff ? 'handoff' : 'card',
      title: t.slice(0, 18) || (hasFile ? '文件分析' : '图片分析'),
      explicitArtifact: false,
    };
  }
  return { intent: 'chat', suggest: 'none', title: t.slice(0, 16), explicitArtifact: false };
}

export async function generateChatReply(
  driver: SqlDriver,
  params: {
    contextMessages: Array<{ seq: number; role: string; content: string }>;
    userText: string;
    attachments: ChatAttachment[];
    relatedAssets: Array<{ title: string; summary: string; rejectedOptions: string[] }>;
    userHighlights: Array<{ msgSeq: number; quoteText: string }>;
    quotedMessage?: { seq: number; content: string; isPartial?: boolean } | null;
    skill?: { id?: string; label: string; prompt: string; forceArtifact?: boolean; forceEnglish?: boolean } | null;
  },
  envSeed?: EnvSeed
): Promise<{
  text: string;
  engine: 'llm' | 'local_fallback';
  model: string;
  flowMeta: FlowMeta;
  inlineEnglishCard?: EnglishCard2Data | null;
}> {
  const s = await getSettings(driver, envSeed);
  const hasImage = params.attachments.some((a) => a.type === 'image');
  const hasFile = params.attachments.some((a) => a.type === 'file');
  const fileExtract = hasFile ? await extractTextAttachmentsBlock(driver, params.attachments) : { block: '', summaries: [] };

  const activeBaseUrl = normalizeBaseUrl(hasImage ? s.visionBaseUrl || s.chatBaseUrl : s.chatBaseUrl);
  const activeApiKey = hasImage ? s.visionApiKey || s.chatApiKey : s.chatApiKey;
  const model = (hasImage ? s.visionModel || s.chatModel : s.chatModel) || 'gpt-4o-mini';

  if (hasImage && (!activeApiKey || !activeBaseUrl || (/deepseek/i.test(model) && !s.visionModel))) {
    return {
      text: '📸 图片已收到并存入「📎 附件文件」独立列表！\n\n> 当前主模型是纯文本模型（如 DeepSeek），暂不支持直接识图。请在电脑端「🖥 后台 → ⚙ 模型与密钥」（或后端 `.env`）配置**独立视觉识图模型**，推荐免费模型：智谱 `glm-4v-flash` 或硅基流动 `Qwen/Qwen2.5-VL-7B-Instruct`。',
      engine: 'local_fallback',
      model: 'vision-guide',
      flowMeta: { intent: 'idea', suggest: 'card', title: params.userText.slice(0, 18) || '图片分析', explicitArtifact: false },
    };
  }

  if (!activeApiKey || !activeBaseUrl) {
    const flowMeta = classifyLocally(params.userText, hasImage, hasFile);
    if (params.skill?.forceEnglish) flowMeta.intent = 'english';
    if (params.skill?.forceArtifact) {
      flowMeta.intent = 'artifact';
      flowMeta.explicitArtifact = true;
    }
    const baseText = localChatReply(params.userText, hasImage, hasFile, fileExtract.summaries, flowMeta);
    const text = params.skill
      ? `> ⚡ 已挂载 Skill：**${params.skill.label}**（当前为本地体验模式，填入 API Key 后将严格按专家结构输出）\n\n${baseText}`
      : baseText;
    return {
      text,
      engine: 'local_fallback',
      model: 'local-heuristic',
      flowMeta,
      inlineEnglishCard: flowMeta.intent === 'english' ? localEnglishCard2(params.userText, '') : null,
    };
  }

  const partsCtx: string[] = [];
  if (params.userHighlights.length > 0) {
    partsCtx.push(
      `【★ 用户标记的重点（高权重偏好，优先对齐与保留）】\n${params.userHighlights
        .slice(0, 8)
        .map((h) => `- [seq:${h.msgSeq}] ${h.quoteText.slice(0, 120)}`)
        .join('\n')}`
    );
  }
  if (params.relatedAssets.length > 0) {
    partsCtx.push(
      `【历史相关浓缩卡片（优先复用，减少重复解释）】\n${params.relatedAssets
        .map(
          (a) =>
            `- ${a.title}: ${a.summary}` +
            (a.rejectedOptions.length ? `（曾否决：${a.rejectedOptions.join('；')}）` : '')
        )
        .join('\n')}`
    );
  }
  if (params.quotedMessage) {
    const qLabel = params.quotedMessage.isPartial
      ? `用户本轮精确选中的引用片段（来自 seq:${params.quotedMessage.seq}）`
      : `用户本轮显式引用的历史消息 seq:${params.quotedMessage.seq}`;
    partsCtx.push(`【${qLabel}】\n${params.quotedMessage.content.slice(0, 800)}`);
  }
  if (params.skill?.prompt) {
    partsCtx.push(
      `【🎯 本轮激活的专业 Skill：${params.skill.label}】\n请严格按照以下专家工作流与输出结构回答用户问题（禁止省略关键小节）：\n${params.skill.prompt.slice(0, 2400)}`
    );
  }

  const systemPrompt =
    '你是「流记 · FlowNote」个人 AI 助手，运行在用户的单一记录流中。' +
    '回答简洁、务实、直击重点；不要让用户选文件夹。' +
    '当用户问英语表达时，直接给出自然表达、音标/语域、高频搭配、同反义与 1 句例句，并在 <flow_meta> 之后额外附一行隐藏标签（避免二次调用）：\n' +
    '<eng_card>{"headword":"核心词/短语","phonetic":"音标","pos":"phrase","register":"职场口语|正式邮件|日常口语|通用","scenarioZh":"中文场景","expression":"完整英文表达","collocations":["搭配1","搭配2"],"synonyms":[{"expr":"同义表达","register":"正式/口语","note":"差异"}],"antonyms":["反义"],"examples":["例句1"],"sceneTags":["标签1","标签2"],"quiz":"主动回忆题"}</eng_card>\n' +
    '请在回答的最末尾追加一行隐藏标签（不要解释）：\n' +
    '<flow_meta>{"intent":"chat|english|artifact|idea","suggest":"none|card|handoff","title":"<=16字标题","explicitArtifact":true/false}</flow_meta>\n' +
    '规则：普通闲聊/天气/常识 suggest="none"；英语表达查询 intent="english"；只有在用户明确说“存成卡片/存为卡片/保存为文档/定稿入库/生成卡片并保存/交给电脑执行”时才设 intent="artifact", explicitArtifact=true；方案分析、头脑风暴、总结思路、未定稿讨论一律 explicitArtifact=false，仅设 suggest="card" 或 "handoff" 让用户确认后再落盘。' +
    (partsCtx.length ? '\n\n' + partsCtx.join('\n\n') : '');

  const messages: Array<Record<string, unknown>> = [{ role: 'system', content: systemPrompt }];
  for (const h of params.contextMessages) {
    const role = h.role === 'user' ? 'user' : 'assistant';
    const prefix = h.role === 'pc_agent' ? '[电脑端回流] ' : `[seq:${h.seq}] `;
    messages.push({ role, content: prefix + h.content });
  }

  const effectiveUserText = fileExtract.block
    ? `${params.userText || '请阅读并分析以下附件文件的内容，提炼核心要点与可执行建议。'}\n\n${fileExtract.block}`
    : params.userText;

  if (hasImage) {
    const contentParts: Array<Record<string, unknown>> = [
      { type: 'text', text: effectiveUserText || '请分析这张图片' },
    ];
    for (const att of params.attachments) {
      if (att.type !== 'image' || !att.url.startsWith('/uploads/')) continue;
      const stored = await readUpload(driver, safeFileName(att.url));
      if (stored) {
        contentParts.push({
          type: 'image_url',
          image_url: { url: `data:${stored.mime};base64,${stored.dataB64}` },
        });
      }
    }
    messages.push({ role: 'user', content: contentParts });
  } else {
    messages.push({ role: 'user', content: effectiveUserText });
  }

  const endpoint = `${activeBaseUrl}/chat/completions`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${activeApiKey}`,
    },
    body: JSON.stringify({ model, messages, temperature: 0.45 }),
    signal: AbortSignal.timeout(45000),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`LLM API ${resp.status}: ${errText.slice(0, 200)}`);
  }

  const data = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const rawReply = data.choices?.[0]?.message?.content?.trim() || '（模型未返回内容）';
  const { cleanText, meta, inlineEnglishCard } = parseOnePassBlocks(rawReply, params.userText);
  if (params.skill?.forceEnglish) meta.intent = 'english';
  if (params.skill?.forceArtifact) {
    meta.intent = 'artifact';
    meta.explicitArtifact = true;
  }
  return { text: cleanText, engine: 'llm', model, flowMeta: meta, inlineEnglishCard };
}

export async function generateEnglishCard2(
  driver: SqlDriver,
  params: { userText: string; aiText: string },
  envSeed?: EnvSeed
): Promise<{ data: EnglishCard2Data; engine: 'llm' | 'local_fallback' }> {
  const s = await getSettings(driver, envSeed);
  if (!s.chatApiKey || !s.chatBaseUrl) {
    return { data: localEnglishCard2(params.userText, params.aiText), engine: 'local_fallback' };
  }

  const model = s.distillModel || s.chatModel || 'gpt-4o-mini';
  const prompt = `你是专业英语词典编辑。请根据用户的英语查询和回答，生成「英语场景词卡 2.0」，严格输出一个 JSON 对象：
用户输入：${params.userText}
AI回答：${params.aiText}

JSON Schema:
{
  "headword": "核心词或短语，如 put on hold",
  "phonetic": "美音音标，如 /pʊt ɒn hoʊld/",
  "pos": "词性/类型，如 phrase / verb / noun",
  "register": "语域：职场口语 | 正式邮件 | 日常口语 | 通用",
  "scenarioZh": "一句地道中文使用场景（作为回忆正面）",
  "expression": "最自然的完整英文例表达",
  "collocations": ["搭配1", "搭配2", "搭配3"],
  "synonyms": [
    { "expr": "同义表达", "register": "正式/口语", "note": "差异说明" }
  ],
  "antonyms": ["反义表达1", "反义表达2"],
  "examples": ["职场或生活完整例句1", "例句2"],
  "sceneTags": ["场景标签1", "场景标签2"],
  "quiz": "一句主动回忆复习题"
}`;

  try {
    const endpoint = `${normalizeBaseUrl(s.chatBaseUrl)}/chat/completions`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${s.chatApiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: '你只输出合法 JSON 对象。' },
          { role: 'user', content: prompt },
        ],
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(35000),
    });
    if (!resp.ok) return { data: localEnglishCard2(params.userText, params.aiText), engine: 'local_fallback' };
    const json = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const p = extractJsonObject(json.choices?.[0]?.message?.content || '');
    if (!p) return { data: localEnglishCard2(params.userText, params.aiText), engine: 'local_fallback' };

    const scenarioZh = String(p.scenarioZh || params.userText);
    const expression = String(p.expression || p.headword || params.aiText.slice(0, 120));
    const synonyms = Array.isArray(p.synonyms)
      ? p.synonyms
          .map((item) => {
            if (typeof item === 'string') return { expr: item, register: '通用', note: '' };
            const o = item as Record<string, unknown>;
            return {
              expr: String(o.expr || ''),
              register: String(o.register || '通用'),
              note: String(o.note || ''),
            };
          })
          .filter((x) => x.expr)
      : [];

    return {
      data: {
        headword: String(p.headword || expression.slice(0, 24)),
        phonetic: String(p.phonetic || ''),
        pos: String(p.pos || 'phrase'),
        register: String(p.register || '通用'),
        scenarioZh,
        expression,
        collocations: Array.isArray(p.collocations) ? p.collocations.map(String) : [],
        synonyms,
        antonyms: Array.isArray(p.antonyms) ? p.antonyms.map(String) : [],
        examples: Array.isArray(p.examples) ? p.examples.map(String) : [],
        sceneTags: Array.isArray(p.sceneTags) ? p.sceneTags.map(String).slice(0, 4) : ['日常'],
        quiz: String(p.quiz || `如何在「${scenarioZh}」场景中自然表达？`),
        front: scenarioZh,
        back: expression,
      },
      engine: 'llm',
    };
  } catch {
    return { data: localEnglishCard2(params.userText, params.aiText), engine: 'local_fallback' };
  }
}

export async function runDistillationLLM(
  driver: SqlDriver,
  params: {
    recentMessages: Array<{ seq: number; role: string; content: string }>;
    candidateAssets: Array<{
      id: string;
      type: string;
      title: string;
      project: string;
      summary: string;
      rejectedOptions: string[];
    }>;
    userText: string;
    aiText: string;
    hasImage: boolean;
    mode?: 'card' | 'handoff';
    highlights: string[];
  },
  envSeed?: EnvSeed
): Promise<DistillationResult> {
  const s = await getSettings(driver, envSeed);
  if (!s.chatApiKey || !s.chatBaseUrl) {
    return localDistillHeuristic(params);
  }

  const model = s.distillModel || s.chatModel || 'gpt-4o-mini';
  const hlBlock =
    params.highlights.length > 0
      ? `\n【★ 用户标重点内容（最高权重，总结与合并时必须原意保留，禁止丢弃）】\n${params.highlights
          .map((h) => `<user_highlight>${h}</user_highlight>`)
          .join('\n')}\n`
      : '';

  const prompt = `你是「流记 · FlowNote」按需知识编译器。用户已明确要求将以下讨论编译为${
    params.mode === 'handoff' ? '交给电脑 Codex 的 L2 Handoff 活文档' : '结构化卡片/活文档'
  }。严格输出一个 JSON 对象。
${hlBlock}
【现有候选资产（语义高度一致时 action="merge" 并填 targetAssetId）】
${JSON.stringify(params.candidateAssets, null, 2)}

【相关对话上下文】
${params.recentMessages.map((m) => `[seq:${m.seq}][${m.role}] ${m.content}`).join('\n')}

【本次目标轮次】
USER: ${params.userText}
AI: ${params.aiText}

【输出 JSON Schema】
{
  "topicSummary": "不超过20字摘要",
  "valueTier": "L1" | "L2",
  "gateReason": "沉淀理由",
  "action": "create" | "merge",
  "targetAssetId": "merge 时填候选 id，否则 null",
  "assetType": "living_doc" | "knowledge_card" | "task",
  "project": "简短英文 slug，如 seo-tools / brand-research / general",
  "title": "标题",
  "summary": "1-2句浓缩摘要",
  "bodyMd": "结构化 Markdown（含 核心结论 / 用户决策与重点 / 被否决方案及原因 / 下一步）",
  "rejectedOptions": ["被否决的方案及原因"],
  "todos": ["可执行的后续任务（最多2条）"]
}`;

  try {
    const endpoint = `${normalizeBaseUrl(s.chatBaseUrl)}/chat/completions`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${s.chatApiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: '你只输出合法 JSON 对象。' },
          { role: 'user', content: prompt },
        ],
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(45000),
    });

    if (!resp.ok) return localDistillHeuristic(params);
    const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const parsed = extractJsonObject(data.choices?.[0]?.message?.content || '');
    if (!parsed) return localDistillHeuristic(params);

    const tier = parsed.valueTier === 'L1' || parsed.valueTier === 'L2' ? parsed.valueTier : 'L2';
    const action =
      parsed.action === 'merge' && typeof parsed.targetAssetId === 'string' && parsed.targetAssetId
        ? 'merge'
        : 'create';

    return {
      topicSummary: String(parsed.topicSummary || params.userText.slice(0, 18)),
      valueTier: tier,
      gateReason: String(parsed.gateReason || '用户确认/明确生成'),
      action,
      targetAssetId: action === 'merge' ? String(parsed.targetAssetId) : null,
      assetType:
        parsed.assetType === 'living_doc' || parsed.assetType === 'knowledge_card' || parsed.assetType === 'task'
          ? parsed.assetType
          : tier === 'L2'
            ? 'living_doc'
            : 'knowledge_card',
      project: String(parsed.project || 'general'),
      title: String(parsed.title || params.userText.slice(0, 22)),
      summary: String(parsed.summary || params.aiText.slice(0, 80)),
      bodyMd: String(parsed.bodyMd || `## 结论\n${params.aiText}`),
      rejectedOptions: Array.isArray(parsed.rejectedOptions) ? parsed.rejectedOptions.map(String) : [],
      todos: Array.isArray(parsed.todos) ? parsed.todos.map(String).slice(0, 2) : [],
      engine: 'llm',
    };
  } catch {
    return localDistillHeuristic(params);
  }
}

/* -------- Lightweight / Free Model Visual Outline Summarizer (Mindmap & Diagram) -------- */
function localVisualOutline(title: string, body: string, kind: 'mindmap' | 'diagram'): string {
  const keys = rankKeySentences(body, [], kind === 'mindmap' ? 6 : 5).map((s) => {
    const clean = s.replace(/\*\*/g, '').replace(/`/g, '').trim();
    return clean.length > (kind === 'mindmap' ? 18 : 16)
      ? clean.slice(0, kind === 'mindmap' ? 18 : 16)
      : clean;
  });
  if (keys.length === 0) {
    return kind === 'mindmap' ? `## 核心要点\n- ${title || '主题概括'}` : `${title || '起点'} -> 关键执行 -> 复盘验证`;
  }
  if (kind === 'diagram') {
    return keys.join(' -> ');
  }
  const mid = Math.ceil(keys.length / 2);
  const g1 = keys.slice(0, mid);
  const g2 = keys.slice(mid);
  const out = [`## 核心要点`, ...g1.map((k) => `- ${k}`)];
  if (g2.length > 0) {
    out.push('', `## 行动与补充`, ...g2.map((k) => `- ${k}`));
  }
  return out.join('\n');
}

export async function generateVisualOutline(
  driver: SqlDriver,
  params: { title: string; body: string; kind: 'mindmap' | 'diagram' },
  envSeed?: EnvSeed
): Promise<{ title: string; outlineMd: string; engine: 'llm' | 'local_algo'; model: string }> {
  const s = await getSettings(driver, envSeed);
  const baseUrl = normalizeBaseUrl(s.summaryBaseUrl || s.chatBaseUrl);
  const apiKey = s.summaryApiKey || s.chatApiKey;
  const model = s.summaryModel || s.distillModel || s.chatModel || 'Qwen/Qwen2.5-7B-Instruct';

  if (!apiKey || !baseUrl) {
    return {
      title: params.title,
      outlineMd: localVisualOutline(params.title, params.body, params.kind),
      engine: 'local_algo',
      model: 'local-textrank',
    };
  }

  const instruction =
    params.kind === 'mindmap'
      ? '你是思维导图概括助手。请把用户提供的原文浓缩为极简 Markdown 提纲：\n' +
        '- 输出 3~5 个二级标题 `## 分支名`（每标题 ≤ 10 字）\n' +
        '- 每个标题下 2~4 条 `- 短要点`（每条 ≤ 16 字，高度凝练名词短语/结论）\n' +
        '- 严格只输出提纲 Markdown，禁止寒暄、禁止解释、禁止代码围栏。'
      : '你是流程图/对比图概括助手。请判断原文类型并只输出最适合可视化的一种极简格式：\n' +
        '- 若原文主要是多方案对比：输出极简 Markdown 表格（3~4 列，3~5 行，每个单元格 ≤ 12 字）\n' +
        '- 否则：只输出一行箭头流程链 `步骤1 -> 步骤2 -> 步骤3 -> ...`（4~6 步，每步 ≤ 14 字，高度概括）\n' +
        '- 严格禁止寒暄、禁止解释、禁止代码围栏。';

  try {
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: instruction },
          {
            role: 'user',
            content: `标题：${params.title}\n\n原文：\n${params.body.slice(0, 6000)}`,
          },
        ],
        max_tokens: 450,
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(25000),
    });

    if (!resp.ok) {
      return {
        title: params.title,
        outlineMd: localVisualOutline(params.title, params.body, params.kind),
        engine: 'local_algo',
        model: `fallback-http-${resp.status}`,
      };
    }

    const json = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
    let text = (json.choices?.[0]?.message?.content || '').trim();
    const fence = text.match(/```(?:markdown|md|text)?\s*([\s\S]*?)```/i);
    if (fence) text = fence[1].trim();
    if (!text) {
      return {
        title: params.title,
        outlineMd: localVisualOutline(params.title, params.body, params.kind),
        engine: 'local_algo',
        model: 'local-textrank',
      };
    }
    return { title: params.title, outlineMd: text, engine: 'llm', model };
  } catch {
    return {
      title: params.title,
      outlineMd: localVisualOutline(params.title, params.body, params.kind),
      engine: 'local_algo',
      model: 'local-textrank',
    };
  }
}

/* -------- OpenAI-Compatible AI Image Generation -------- */
export function isImageGenIntent(userText: string): boolean {
  const t = userText.trim();
  if (/^(?:帮我|请)?(?:画一张|画一幅|画个|生成一张|生成配图|生成图片|生成海报|生图|文生图|绘制)/.test(t)) {
    return true;
  }
  return /画一张.{0,20}图|生成.{0,12}配图|生成.{0,12}海报/.test(t);
}

export async function generateImageFromPrompt(
  driver: SqlDriver,
  prompt: string,
  envSeed?: EnvSeed
): Promise<
  | { ok: true; attachment: ChatAttachment; model: string; revisedPrompt?: string }
  | { ok: false; reason: string }
> {
  const s = await getSettings(driver, envSeed);
  const model = s.imageModel.trim();
  const baseUrl = normalizeBaseUrl(s.imageBaseUrl || s.chatBaseUrl);
  const apiKey = s.imageApiKey || s.chatApiKey;

  if (!model || !apiKey || !baseUrl) {
    return {
      ok: false,
      reason: '未配置生图模型或 API Key（请在「设置 → 模型与习惯」填入硅基流动 Kwai-Kolors/Kolors、智谱 cogview-3-flash 或 OpenAI gpt-image-1）',
    };
  }

  try {
    const cleanPrompt = prompt
      .replace(/^(?:帮我|请)?(?:画一张|画一幅|画个|生成一张|生成配图|生成图片|生成海报|生图|文生图|绘制)\s*/i, '')
      .trim() || prompt.trim();

    const body: Record<string, unknown> = {
      model,
      prompt: cleanPrompt,
      n: 1,
      size: '1024x1024',
    };

    const resp = await fetch(`${baseUrl}/images/generations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(55000),
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return { ok: false, reason: `生图接口错误 HTTP ${resp.status}: ${errText.slice(0, 180)}` };
    }

    const json = (await resp.json()) as {
      data?: Array<{ b64_json?: string; url?: string; revised_prompt?: string }>;
    };
    const item = json.data?.[0];
    if (!item) {
      return { ok: false, reason: '生图接口未返回图片数据' };
    }

    let bytes: Uint8Array;
    let mime = 'image/png';
    if (item.b64_json) {
      bytes = base64ToBytes(item.b64_json);
    } else if (item.url) {
      const imgResp = await fetch(item.url, { signal: AbortSignal.timeout(25000) });
      if (!imgResp.ok) {
        return { ok: false, reason: `下载生成图片失败 HTTP ${imgResp.status}` };
      }
      mime = imgResp.headers.get('content-type')?.split(';')[0]?.trim() || 'image/png';
      bytes = new Uint8Array(await imgResp.arrayBuffer());
    } else {
      return { ok: false, reason: '生图接口响应缺少 url 或 b64_json' };
    }

    if (bytes.length > MAX_UPLOAD_BYTES) {
      return { ok: false, reason: `生成图片体积 (${(bytes.length / 1024 / 1024).toFixed(2)}MB) 超过当前数据库 2.5MB 上限` };
    }

    const ext = mime.includes('jpeg') || mime.includes('jpg') ? '.jpg' : mime.includes('webp') ? '.webp' : '.png';
    const fileName = `aiimg-${Date.now()}-${shortId('i').slice(2)}${ext}`;
    await saveUpload(driver, fileName, mime, bytes);

    return {
      ok: true,
      attachment: {
        type: 'image',
        url: `/uploads/${fileName}`,
        mime,
        name: fileName,
      },
      model,
      revisedPrompt: item.revised_prompt,
    };
  } catch (err) {
    return { ok: false, reason: `生图请求失败：${err instanceof Error ? err.message : String(err)}` };
  }
}

/* -------- Multi-Engine Fail-Fast Multilingual ASR Router -------- */
async function callOpenAiCompatibleAsr(opts: {
  baseUrl: string;
  apiKey: string;
  model: string;
  fileName: string;
  bytes: Uint8Array;
  mimeType: string;
  voiceLang: string;
  timeoutMs: number;
}): Promise<string> {
  const ext = fileExt(opts.fileName) || '.webm';
  const form = new FormData();
  const copy = new Uint8Array(opts.bytes.byteLength);
  copy.set(opts.bytes);
  form.append('file', new Blob([copy.buffer], { type: opts.mimeType || 'audio/webm' }), `voice${ext}`);
  form.append('model', opts.model);
  // Only lock language when explicitly chosen; 'auto' supports CN/EN mixed & multilingual speech!
  if (opts.voiceLang && opts.voiceLang !== 'auto') {
    form.append('language', opts.voiceLang);
  }

  const headers: Record<string, string> = {};
  if (opts.apiKey) headers.Authorization = `Bearer ${opts.apiKey}`;

  const resp = await fetch(`${normalizeBaseUrl(opts.baseUrl)}/audio/transcriptions`, {
    method: 'POST',
    headers,
    body: form,
    signal: AbortSignal.timeout(opts.timeoutMs),
  });
  if (!resp.ok) {
    const err = await resp.text().catch(() => '');
    throw new Error(`HTTP ${resp.status}: ${err.slice(0, 120)}`);
  }
  const data = (await resp.json()) as { text?: string };
  return (data.text || '').trim();
}

export async function transcribeAudioBytes(
  driver: SqlDriver,
  fileName: string,
  bytes: Uint8Array,
  mimeType: string,
  envSeed?: EnvSeed
): Promise<{
  text: string;
  engine: 'local_asr' | 'cloud_api' | 'none';
  latencyMs: number;
  message?: string;
}> {
  const s = await getSettings(driver, envSeed);
  const t0 = Date.now();
  const errors: string[] = [];

  if (s.voiceMode === 'browser') {
    return {
      text: '',
      engine: 'none',
      latencyMs: 0,
      message: '当前为浏览器实时识别模式，原音已保存。',
    };
  }

  // Priority 1: Local Free Offline Sherpa-ONNX / SenseVoice (Fail-Fast 4s)
  if (s.localAsrUrl) {
    try {
      const text = await callOpenAiCompatibleAsr({
        baseUrl: s.localAsrUrl,
        apiKey: '',
        model: 'sensevoice-small',
        fileName,
        bytes,
        mimeType,
        voiceLang: s.voiceLang,
        timeoutMs: 4000,
      });
      if (text) return { text, engine: 'local_asr', latencyMs: Date.now() - t0 };
    } catch (err) {
      errors.push(`本地ASR未响应(${err instanceof Error ? err.message : 'timeout'})`);
    }
  }

  // Priority 2: Cloud OpenAI-Compatible ASR (SenseVoice / Groq / Whisper, 12s)
  const apiKey = s.asrApiKey || s.chatApiKey;
  const baseUrl = s.asrBaseUrl || s.chatBaseUrl;
  const model = s.asrModel || 'whisper-1';
  if (apiKey && baseUrl) {
    try {
      const text = await callOpenAiCompatibleAsr({
        baseUrl,
        apiKey,
        model,
        fileName,
        bytes,
        mimeType,
        voiceLang: s.voiceLang,
        timeoutMs: 12000,
      });
      return { text, engine: 'cloud_api', latencyMs: Date.now() - t0 };
    } catch (err) {
      errors.push(`云端ASR失败(${err instanceof Error ? err.message : 'error'})`);
    }
  }

  return {
    text: '',
    engine: 'none',
    latencyMs: Date.now() - t0,
    message:
      errors.length > 0
        ? `${errors.join(' → ')}，已回退保留原音`
        : '未配置语音识别 API（推荐填硅基流动 SenseVoice 或启动 agent/asr_local.py），已保留原音',
  };
}

export async function testProviderConnection(
  driver: SqlDriver,
  envSeed?: EnvSeed
): Promise<{ ok: boolean; latencyMs: number; model: string; message: string }> {
  const s = await getSettings(driver, envSeed);
  if (!s.chatApiKey || !s.chatBaseUrl) {
    return { ok: false, latencyMs: 0, model: s.chatModel, message: '请先填写 API Key 和 Base URL。' };
  }
  const t0 = Date.now();
  try {
    const resp = await fetch(`${normalizeBaseUrl(s.chatBaseUrl)}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${s.chatApiKey}`,
      },
      body: JSON.stringify({
        model: s.chatModel || 'gpt-4o-mini',
        messages: [{ role: 'user', content: '回复 OK' }],
        max_tokens: 8,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(20000),
    });
    const latencyMs = Date.now() - t0;
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return { ok: false, latencyMs, model: s.chatModel, message: `HTTP ${resp.status}: ${errText.slice(0, 180)}` };
    }
    return { ok: true, latencyMs, model: s.chatModel, message: `连接成功（${latencyMs}ms），模型响应正常！` };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - t0,
      model: s.chatModel,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

/* ---------------- Local Heuristic Fallbacks (Zero-Key Experience) ---------------- */
function localChatReply(
  userText: string,
  hasImage: boolean,
  hasFile: boolean,
  fileSummaries: string[],
  meta: FlowMeta
): string {
  if (meta.intent === 'english') {
    if (userText.includes('搁置')) {
      return '最自然的表达是："Let\'s put this on hold until the data comes in."\n\n• 音标：/pʊt ɒn hoʊld/\n• 搭配：put sth on hold · pending further data\n• 同义：table the discussion（正式）/ park it for now（口语）\n• 反义：move forward / greenlight';
    }
    return '已为你生成「英语词卡 2.0」（含音标、搭配、同反义与场景关联），自动排入今晚 21:00 复习。';
  }
  if (meta.explicitArtifact) {
    return `已按你的明确指令生成结构化卡片与内容：${userText}\n\n（当前为本地体验模式，填入 API Key 后将由大模型生成完整报告/方案。）`;
  }
  if (hasFile) {
    const desc = fileSummaries.length ? fileSummaries.join('、') : '文本附件';
    return `📄 已收到并成功解析文件：**${desc}**（已存入「📎 附件文件」独立列表）。\n\n> 当前为本地体验模式。请在电脑端「🖥 后台 → ⚙ 模型与密钥」（或后端 \`.env\`）填入主模型 API Key（如 DeepSeek），发送时将自动把文件内容注入上下文进行深度分析。`;
  }
  if (hasImage) {
    return '已收到图片并加入「📎 附件文件」独立列表。填入视觉模型 API Key（如 OpenAI gpt-4o-mini / 智谱 glm-4v-flash / Qwen-VL）后可进行深度识图分析。';
  }
  if (meta.suggest !== 'none') {
    return '这个思路不错！本轮采用 One-Pass 省 Token 模式，**不会擅自落盘**；如果你觉得值得沉淀，点击气泡下方的「💡 存为卡片」即可编译入库。';
  }
  return '收到！（One-Pass 省 Token 模式：普通对话不触发后台蒸馏，0 额外消耗，也不会污染电脑知识库。）';
}

function localEnglishCard2(userText: string, aiText: string): EnglishCard2Data {
  if (userText.includes('搁置')) {
    return {
      headword: 'put on hold',
      phonetic: '/pʊt ɒn hoʊld/',
      pos: 'phrase',
      register: '职场口语',
      scenarioZh: '会议上没拿到数据，想先暂停讨论等数据出来再决定',
      expression: "Let's put this on hold until the data comes in.",
      collocations: ['put sth on hold', 'be on hold', 'pending further data'],
      synonyms: [
        { expr: 'table the discussion', register: '正式', note: '偏美式正式会议“搁置议题”' },
        { expr: 'park it for now', register: '口语', note: '互联网团队常用“先放一边”' },
        { expr: 'circle back later', register: '职场', note: '强调“晚些回头再跟进”' },
      ],
      antonyms: ['move forward', 'greenlight'],
      examples: [
        "We're putting the redesign on hold until Q2 numbers come in.",
        'Let’s not rush the pricing — put it on hold for a week.',
      ],
      sceneTags: ['会议', '产品评审', '决策'],
      quiz: '如何在会上自然表达“这件事先搁置，等数据出来再说”？',
      front: '会议上没拿到数据，想先暂停讨论等数据出来再决定',
      back: "Let's put this on hold until the data comes in.",
    };
  }
  if (/follow up|跟进|回头再|circle back/i.test(userText)) {
    return {
      headword: 'circle back',
      phonetic: '/ˈsɜːrkl bæk/',
      pos: 'phrasal verb',
      register: '职场口语',
      scenarioZh: '会上暂无结论，约定晚些再重新跟进同步',
      expression: "Let's circle back on this tomorrow morning.",
      collocations: ['circle back with the team', 'circle back on sth'],
      synonyms: [
        { expr: 'follow up', register: '通用', note: '邮件与口语都常用' },
        { expr: 'revisit this later', register: '正式', note: '偏书面讨论' },
      ],
      antonyms: ['close the loop', 'finalize now'],
      examples: ["I'll circle back with you once engineering reviews the spec."],
      sceneTags: ['会议', '跟进', '决策'],
      quiz: '你想结束无结论的讨论并约下次同步，怎么说？',
      front: '会上暂无结论，约定晚些再重新跟进同步',
      back: "Let's circle back on this tomorrow morning.",
    };
  }

  const clean = userText.replace(/英语|英文|怎么说|表达|翻译|["“”？?]/g, '').trim() || 'new expression';
  return {
    headword: clean.slice(0, 20),
    phonetic: '',
    pos: 'phrase',
    register: '通用',
    scenarioZh: userText,
    expression: clean,
    collocations: ['use in context'],
    synonyms: [],
    antonyms: [],
    examples: [aiText.slice(0, 120)],
    sceneTags: ['日常', '表达'],
    quiz: `在真实场景中如何表达「${clean}」？`,
    front: userText,
    back: clean,
  };
}

function localDistillHeuristic(params: {
  userText: string;
  aiText: string;
  hasImage: boolean;
  mode?: 'card' | 'handoff';
  highlights: string[];
  candidateAssets: Array<{ id: string; type: string; title: string; project: string }>;
}): DistillationResult {
  const t = params.userText.trim();
  const lower = t.toLowerCase();
  const project = lower.includes('seo')
    ? 'seo-tools'
    : /咖啡|品牌|定价/.test(t)
      ? 'brand-research'
      : 'general';

  const existing = params.candidateAssets.find((a) => a.project === project && a.type === 'living_doc');
  const rejected: string[] = [];
  const rejMatch = t.match(/(?:不要|不做|否决|放弃)([^，。,；;]{2,20})/);
  if (rejMatch) rejected.push(`不采用「${rejMatch[1].trim()}」`);

  const hlSection =
    params.highlights.length > 0
      ? `\n\n## ★ 用户标重点（高权重保真）\n${params.highlights.map((h) => `- ${h}`).join('\n')}`
      : '';

  return {
    topicSummary: t.slice(0, 18),
    valueTier: 'L2',
    gateReason: params.mode === 'handoff' ? '用户手动交给电脑' : '用户确认/明确要求生成卡片',
    action: existing ? 'merge' : 'create',
    targetAssetId: existing?.id ?? null,
    assetType: 'living_doc',
    project,
    title: project === 'seo-tools' ? 'SEO 长尾词工具站（Handoff）' : t.slice(0, 22),
    summary: params.highlights[0]?.slice(0, 68) || t.slice(0, 68),
    bodyMd: `## 核心结论\n- ${t}\n\n## 内容整理\n${params.aiText}${hlSection}\n\n## 被否决方案及原因\n${
      rejected.length ? rejected.map((r) => `- ${r}`).join('\n') : '- 暂无'
    }`,
    rejectedOptions: rejected,
    todos: params.mode === 'handoff' ? [`电脑执行：${t.slice(0, 20)}`] : [],
    engine: 'local_fallback',
  };
}
