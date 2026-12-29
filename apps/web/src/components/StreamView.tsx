import { useEffect, useRef, useState } from 'react';
import { compressImageFile, resolveApiUrl, transcribeVoice, uploadAttachment } from '../api';
import {
  BUILTIN_SKILLS,
  loadCustomSkills,
  saveCustomSkills,
  type FlowSkill,
} from '../data/skills';
import { useVoiceRecorder } from '../hooks/useVoiceRecorder';
import type { Attachment, StreamMessage, VoiceLang, VoiceMode } from '../types';
import { CameraCaptureModal } from './CameraCaptureModal';
import {
  FlowLogoMark,
  IconArrowUp,
  IconCamera,
  IconDownload,
  IconFile,
  IconImage,
  IconKeyboard,
  IconMic,
  IconPlus,
  IconSpark,
} from './Icons';
import { MarkdownText } from './MarkdownText';
import { VoiceOverlay } from './VoiceOverlay';

const MAX_TEXT_FILE_BYTES = 512 * 1024; // 500 KB
const MAX_OFFICE_FILE_BYTES = 2621440; // 2.5 MB
const MAX_PDF_FILE_BYTES = 15 * 1024 * 1024; // 15 MB (local lazy pdfjs extraction)
const MAX_IMAGE_FILE_BYTES = 2621440; // 2.5 MB
const TEXT_FILE_EXTS = new Set([
  '.md', '.markdown', '.txt', '.csv', '.tsv', '.json', '.jsonl',
  '.yaml', '.yml', '.xml', '.log', '.ini', '.toml', '.sql',
  '.html', '.htm', '.css',
  '.py', '.js', '.jsx', '.ts', '.tsx', '.java', '.go', '.rs',
  '.c', '.cpp', '.h', '.hpp', '.sh', '.ps1', '.vue', '.svelte',
]);
const OFFICE_FILE_EXTS = new Set(['.pdf', '.docx', '.xlsx']);
const IMAGE_FILE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const DOC_ACCEPT =
  '.pdf,.docx,.xlsx,.md,.markdown,.txt,.csv,.tsv,.json,.jsonl,.yaml,.yml,.xml,.log,.ini,.toml,.sql,.html,.htm,.css,.py,.js,.jsx,.ts,.tsx,.java,.go,.rs,.c,.cpp,.h,.hpp,.sh,.ps1,.vue,.svelte,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/*,application/json';

function getFileExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx).toLowerCase() : '';
}

function getMessageHighlights(m: StreamMessage): string[] {
  if (Array.isArray(m.meta.highlights) && m.meta.highlights.length > 0) {
    return m.meta.highlights;
  }
  if (typeof m.meta.highlightQuote === 'string' && m.meta.highlightQuote.trim()) {
    return [m.meta.highlightQuote.trim()];
  }
  return [];
}

function splitSelectableSegments(content: string): string[] {
  const rawLines = content
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && l !== '---' && !/^```/.test(l));
  const out: string[] = [];
  for (const line of rawLines) {
    if (line.length <= 90) {
      out.push(line);
    } else {
      const parts = line
        .split(/(?<=[。！？；!?])/)
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length > 1) out.push(...parts);
      else out.push(line);
    }
  }
  return out.slice(0, 24);
}

export function StreamView({
  messages,
  sending,
  voiceMode,
  voiceLang,
  jumpSeq,
  onClearJump,
  onSend,
  onSaveCard,
  onToggleHighlight,
  onResolveDecision,
  onOpenAsset,
  onExportMsg,
  onPreviewImage,
  onToast,
}: {
  messages: StreamMessage[];
  sending: boolean;
  voiceMode: VoiceMode;
  voiceLang: VoiceLang;
  jumpSeq: number | null;
  onClearJump: () => void;
  onSend: (payload: {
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
  }) => Promise<void>;
  onSaveCard: (aiSeq: number, mode: 'card' | 'handoff') => Promise<void>;
  onToggleHighlight: (seq: number, enable: boolean, quoteText?: string) => Promise<void>;
  onResolveDecision: (decisionId: string, choice: string) => Promise<void>;
  onOpenAsset: (assetId: string) => void;
  onExportMsg: (msg: StreamMessage) => void;
  onPreviewImage: (url: string) => void;
  onToast: (msg: string) => void;
}) {
  const [input, setInput] = useState('');
  const [quotedMsg, setQuotedMsg] = useState<{ seq: number; text: string; isPartial?: boolean } | null>(null);
  const [selectionBar, setSelectionBar] = useState<{ seq: number; text: string; top: number; left: number; mobile: boolean } | null>(null);
  const [segmentMsg, setSegmentMsg] = useState<StreamMessage | null>(null);
  const [flashSeq, setFlashSeq] = useState<number | null>(null);
  const [isVoiceInputMode, setIsVoiceInputMode] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<Attachment[]>([]);
  const [uploadingImg, setUploadingImg] = useState(false);
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [savingSeq, setSavingSeq] = useState<number | null>(null);

  // Compact mounted Skill state
  const [activeSkill, setActiveSkill] = useState<FlowSkill | null>(null);
  const [customSkills, setCustomSkills] = useState<FlowSkill[]>(() => loadCustomSkills());
  const [skillModalOpen, setSkillModalOpen] = useState(false);
  const [addingSkill, setAddingSkill] = useState(false);
  const [newSkillLabel, setNewSkillLabel] = useState('');
  const [newSkillDesc, setNewSkillDesc] = useState('');
  const [newSkillPrompt, setNewSkillPrompt] = useState('');

  const listRef = useRef<HTMLDivElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const msgRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const allSkills = [...BUILTIN_SKILLS, ...customSkills];

  const mountSkill = (sk: FlowSkill) => {
    setActiveSkill(sk);
    setSkillModalOpen(false);
    setAddingSkill(false);
    setIsVoiceInputMode(false);
    window.setTimeout(() => textareaRef.current?.focus(), 40);
  };

  const handleAddSkill = () => {
    const label = newSkillLabel.trim();
    const prompt = newSkillPrompt.trim();
    if (!label || !prompt) {
      onToast('请填写 Skill 名称和专业指令');
      return;
    }
    const created: FlowSkill = {
      id: `sk_${Date.now()}`,
      label,
      desc: newSkillDesc.trim() || '自定义专家工作流',
      placeholder: `输入要交给「${label}」处理的内容…`,
      prompt,
      custom: true,
    };
    const next = [...customSkills, created];
    setCustomSkills(next);
    saveCustomSkills(next);
    setNewSkillLabel('');
    setNewSkillDesc('');
    setNewSkillPrompt('');
    setAddingSkill(false);
    onToast(`已添加 Skill：${label}`);
  };

  const handleDeleteSkill = (id: string) => {
    const next = customSkills.filter((s) => s.id !== id);
    setCustomSkills(next);
    saveCustomSkills(next);
    if (activeSkill?.id === id) setActiveSkill(null);
    onToast('已删除自定义 Skill');
  };

  const scrollToSeq = (seq: number) => {
    const el = msgRefs.current.get(seq);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setFlashSeq(seq);
      window.setTimeout(() => setFlashSeq((cur) => (cur === seq ? null : cur)), 1800);
    } else {
      onToast(`未在当前视图找到消息 #${seq}`);
    }
  };

  useEffect(() => {
    if (jumpSeq) {
      window.setTimeout(() => scrollToSeq(jumpSeq), 80);
      onClearJump();
    }
  }, [jumpSeq, onClearJump]);

  useEffect(() => {
    if (jumpSeq) return;
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, sending, jumpSeq]);

  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 108)}px`;
  }, [input, isVoiceInputMode, activeSkill]);

  useEffect(() => {
    let timer: number | undefined;
    const onSelectionChange = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        try {
          const sel = window.getSelection();
          if (!sel || sel.isCollapsed) {
            setSelectionBar(null);
            return;
          }
          const text = sel.toString().trim();
          if (!text || text.length < 2) {
            setSelectionBar(null);
            return;
          }
          const node = sel.anchorNode;
          const el = node instanceof HTMLElement ? node : node?.parentElement;
          const msgEl = el?.closest('[data-msg-seq]') as HTMLElement | null;
          if (!msgEl) {
            setSelectionBar(null);
            return;
          }
          const seq = Number(msgEl.getAttribute('data-msg-seq'));
          if (!Number.isFinite(seq) || seq <= 0) {
            setSelectionBar(null);
            return;
          }
          const isMobile = window.innerWidth < 720;
          const rect = sel.getRangeAt(0).getBoundingClientRect();
          const top = Math.max(64, rect.top - 52);
          const left = Math.max(16, Math.min(window.innerWidth - 290, rect.left + rect.width / 2 - 140));
          setSelectionBar({ seq, text: text.slice(0, 500), top, left, mobile: isMobile });
        } catch {
          setSelectionBar(null);
        }
      }, 120);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  }, []);

  const skillPayload = activeSkill
    ? {
        id: activeSkill.id,
        label: activeSkill.label,
        prompt: activeSkill.prompt,
        forceArtifact: activeSkill.forceArtifact,
        forceEnglish: activeSkill.forceEnglish,
      }
    : undefined;

  const voice = useVoiceRecorder({
    voiceMode,
    voiceLang,
    onToast,
    onComplete: async (res) => {
      setTranscribing(true);
      try {
        const result = await transcribeVoice(res.blob, res.mimeType, res.durationMs);
        const text = (result.text || res.liveTranscript || '').trim();
        const audioAtt: Attachment = {
          type: 'audio',
          url: result.audioUrl,
          mime: result.mime,
          durationMs: res.durationMs,
        };
        if (result.engine !== 'none') {
          onToast(`识别完成（${result.engine === 'local_asr' ? '本地离线' : '云端ASR'} · ${result.latencyMs ?? 0}ms）`);
        } else if (result.message) {
          onToast(result.message);
        }
        await onSend({
          text: text || `（语音记录 ${(res.durationMs / 1000).toFixed(1)}s）`,
          quoteSeq: quotedMsg?.seq,
          quoteText: quotedMsg?.isPartial ? quotedMsg.text : undefined,
          skill: skillPayload,
          modalities: ['voice'],
          attachments: [audioAtt],
        });
        setQuotedMsg(null);
        setActiveSkill(null);
      } catch (err) {
        onToast(`语音上传失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setTranscribing(false);
      }
    },
  });

  const submitCurrent = async () => {
    const raw = input.trim();
    const canSubmitEmptyWithSkill = Boolean(activeSkill && activeSkill.forceArtifact);
    if (!raw && pendingAttachments.length === 0 && !canSubmitEmptyWithSkill) return;

    const text = raw || (activeSkill ? `按「${activeSkill.label}」处理` : '');
    const atts = pendingAttachments;
    const qSeq = quotedMsg?.seq;
    const qText = quotedMsg?.isPartial ? quotedMsg.text : undefined;
    const sk = skillPayload;

    setInput('');
    setPendingAttachments([]);
    setQuotedMsg(null);
    setActiveSkill(null);

    await onSend({ text, quoteSeq: qSeq, quoteText: qText, skill: sk, attachments: atts });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitCurrent();
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 720;
    if (isDesktop && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submitCurrent();
    }
  };

  const uploadImageBlob = async (blob: Blob, name = 'photo.jpg') => {
    setUploadingImg(true);
    try {
      const uploaded = await uploadAttachment(blob, name);
      setPendingAttachments((prev) => [...prev, uploaded]);
      onToast('📸 图片已就绪，可点下方快捷指令识图');
    } catch (err) {
      onToast(`图片上传失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setUploadingImg(false);
    }
  };

  const handlePickImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_IMAGE_FILE_BYTES * 4) {
      onToast('原图过大，请选择 10MB 以内的图片');
      return;
    }
    setUploadingImg(true);
    try {
      const compressed = await compressImageFile(file);
      const uploaded = await uploadAttachment(compressed, file.name.replace(/\.[^.]+$/, '.jpg'));
      setPendingAttachments((prev) => [...prev, uploaded]);
      onToast('图片已就绪，可点下方快捷指令识图');
    } catch (err) {
      onToast(`图片上传失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setUploadingImg(false);
    }
  };

  const handlePickDoc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const ext = getFileExt(file.name);
    const mime = (file.type || '').toLowerCase();

    if (mime.startsWith('image/') || IMAGE_FILE_EXTS.has(ext)) {
      setUploadingImg(true);
      try {
        const compressed = await compressImageFile(file);
        const uploaded = await uploadAttachment(compressed, file.name.replace(/\.[^.]+$/, '.jpg'));
        setPendingAttachments((prev) => [...prev, uploaded]);
        onToast('图片已就绪，可点下方快捷指令识图');
      } catch (err) {
        onToast(`图片上传失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setUploadingImg(false);
      }
      return;
    }

    // PDF: client-side lazy pdfjs extraction + 3-tier smart fallback
    if (ext === '.pdf' || mime === 'application/pdf') {
      if (file.size > MAX_PDF_FILE_BYTES) {
        onToast('PDF 文件超过 15MB 上限，请拆分或导出关键页后上传');
        return;
      }
      setUploadingImg(true);
      onToast('正在解析 PDF 文字…');
      try {
        const { extractPdfFile } = await import('../utils/pdfExtractor');
        const res = await extractPdfFile(file);
        if (res.kind === 'scanned_image') {
          const imgName = `${file.name.replace(/\.pdf$/i, '')}-p1.jpg`;
          const uploaded = await uploadAttachment(res.blob, imgName);
          setPendingAttachments((prev) => [...prev, uploaded]);
          onToast(`检测到扫描版 PDF（共 ${res.pages} 页），已将首页转为图片供视觉模型识图`);
        } else if (file.size <= MAX_OFFICE_FILE_BYTES) {
          const uploaded = await uploadAttachment(file, file.name, res.text);
          setPendingAttachments((prev) => [...prev, uploaded]);
          onToast(`已解析 PDF「${file.name}」（提取 ${res.text.length} 字 / 共 ${res.pages} 页）`);
        } else {
          const mdBlob = new Blob([res.text], { type: 'text/markdown; charset=utf-8' });
          const mdName = `${file.name.replace(/\.pdf$/i, '')}-提取文本.md`;
          const uploaded = await uploadAttachment(mdBlob, mdName);
          const mb = (file.size / 1024 / 1024).toFixed(1);
          setPendingAttachments((prev) => [...prev, uploaded]);
          onToast(`PDF 较大（${mb}MB），已本地提取前 ${res.extractedPages} 页文字供 AI 分析`);
        }
      } catch (err) {
        onToast(`PDF 解析失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setUploadingImg(false);
      }
      return;
    }

    // DOCX / XLSX: zero-dep server-side Web standard extraction
    if (
      OFFICE_FILE_EXTS.has(ext) ||
      mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    ) {
      if (file.size > MAX_OFFICE_FILE_BYTES) {
        onToast('Word / Excel 文件上限为 2.5MB，请精简或拆表后上传');
        return;
      }
      setUploadingImg(true);
      try {
        const uploaded = await uploadAttachment(file, file.name);
        setPendingAttachments((prev) => [...prev, uploaded]);
        const tip = uploaded.extractedChars
          ? `已解析「${file.name}」（提取 ${uploaded.extractedChars} 字）`
          : `已添加「${file.name}」`;
        onToast(tip);
      } catch (err) {
        onToast(`文档上传失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setUploadingImg(false);
      }
      return;
    }

    const isSupportedText =
      TEXT_FILE_EXTS.has(ext) ||
      mime.startsWith('text/') ||
      mime === 'application/json' ||
      mime === 'application/xml' ||
      mime === 'application/yaml' ||
      mime === 'application/x-yaml';

    if (!isSupportedText) {
      onToast('支持 PDF / Word / Excel / md / txt / csv / json / 代码 及图片');
      return;
    }

    if (file.size > MAX_TEXT_FILE_BYTES) {
      onToast('文本/代码文件上限为 500KB，当前文件过大，请精简或分段后上传');
      return;
    }

    setUploadingImg(true);
    try {
      const uploaded = await uploadAttachment(file, file.name);
      setPendingAttachments((prev) => [...prev, uploaded]);
      const kb = Math.max(0.1, file.size / 1024).toFixed(1);
      onToast(`已添加「${file.name}」（${kb}KB），可点下方快捷指令分析`);
    } catch (err) {
      onToast(`文件上传失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setUploadingImg(false);
    }
  };

  const sendQuickVision = async (promptText: string) => {
    if (pendingAttachments.length === 0) return;
    const atts = pendingAttachments;
    const qSeq = quotedMsg?.seq;
    const qText = quotedMsg?.isPartial ? quotedMsg.text : undefined;
    setPendingAttachments([]);
    setQuotedMsg(null);
    setActiveSkill(null);
    setInput('');
    await onSend({ text: promptText, quoteSeq: qSeq, quoteText: qText, attachments: atts });
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast('已复制到剪贴板');
    } catch {
      onToast('复制失败，请长按手动选择');
    }
  };

  const clearSelectionBar = () => {
    setSelectionBar(null);
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // ignore
    }
  };

  const handleHighlight = async (m: StreamMessage) => {
    let selected = '';
    try {
      const sel = window.getSelection()?.toString().trim() || '';
      if (sel && m.content.includes(sel)) selected = sel;
    } catch {
      // ignore
    }
    if (selected) {
      await onToggleHighlight(m.seq, true, selected);
      clearSelectionBar();
      onToast('★ 已标选中片段为重点');
      return;
    }
    if (m.meta.highlighted) {
      await onToggleHighlight(m.seq, false);
      onToast('已清除重点标记');
      return;
    }
    await onToggleHighlight(m.seq, true);
    onToast('★ 已标记重点（检索×1.6）');
  };

  const handleSave = async (aiSeq: number, mode: 'card' | 'handoff') => {
    setSavingSeq(aiSeq);
    try {
      await onSaveCard(aiSeq, mode);
    } finally {
      setSavingSeq(null);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    void voice.startRecording(e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!voice.isRecording) return;
    voice.moveRecording(e.clientY);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    voice.stopRecording();
  };

  const secureWarn = typeof window !== 'undefined' && !window.isSecureContext;

  const renderAttachments = (atts: Attachment[]) =>
    atts.map((att, idx) =>
      att.type === 'image' ? (
        <img
          key={idx}
          src={resolveApiUrl(att.url)}
          alt={att.name || '图片'}
          className="bubble-img"
          onClick={() => onPreviewImage(resolveApiUrl(att.url))}
        />
      ) : att.type === 'audio' ? (
        <div key={idx} className="bubble-audio">
          <audio src={resolveApiUrl(att.url)} controls preload="metadata" />
          {att.durationMs ? <span>{(att.durationMs / 1000).toFixed(1)}″</span> : null}
        </div>
      ) : (
        <a
          key={idx}
          className="bubble-file-chip"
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
    );

  const canSend = Boolean(input.trim() || pendingAttachments.length > 0 || (activeSkill && activeSkill.forceArtifact));

  return (
    <div className="stream-layout" onClick={() => { if (photoMenuOpen) setPhotoMenuOpen(false); }}>
      <VoiceOverlay
        isRecording={voice.isRecording}
        isCancelling={voice.isCancelling}
        durationMs={voice.durationMs}
        levels={voice.levels}
        liveTranscript={voice.liveTranscript}
      />

      {secureWarn && (
        <div className="warn-banner">
          非 HTTPS 环境，手机可能禁用相机/麦克风。手机请使用 HTTPS 地址访问。
        </div>
      )}

      {selectionBar && !selectionBar.mobile && (
        <div
          className="selection-bar"
          style={{ top: selectionBar.top, left: selectionBar.left }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <button
            type="button"
            onClick={() => {
              setQuotedMsg({ seq: selectionBar.seq, text: selectionBar.text, isPartial: true });
              clearSelectionBar();
            }}
          >
            ↩ 引用选中
          </button>
          <button
            type="button"
            className="hl-btn"
            onClick={() => {
              void onToggleHighlight(selectionBar.seq, true, selectionBar.text).then(() =>
                onToast('★ 已标选中片段为重点')
              );
              clearSelectionBar();
            }}
          >
            ★ 标为重点
          </button>
          <button
            type="button"
            onClick={() => {
              void handleCopy(selectionBar.text);
              clearSelectionBar();
            }}
          >
            复制
          </button>
          <button type="button" className="sel-close" onClick={clearSelectionBar}>
            ×
          </button>
        </div>
      )}

      <div
        ref={listRef}
        className="msg-list"
        onScroll={() => {
          if (selectionBar && !selectionBar.mobile) setSelectionBar(null);
        }}
      >
        {messages.length === 0 && (
          <div className="empty-state">
            <div className="empty-logo"><FlowLogoMark size={42} /></div>
            <h3>今天想记录什么？</h3>
            <p>随时输入想法、拍照识图、上传 PDF / Word / Excel，或挂载专业 Skill 开始深度思考。</p>
            <div className="starter-chips">
              {BUILTIN_SKILLS.slice(0, 3).map((sk) => (
                <button key={sk.id} type="button" onClick={() => mountSkill(sk)}>
                  {sk.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => {
          const isFlash = flashSeq === m.seq;
          if (m.role === 'user') {
            return (
              <div
                key={m.seq}
                ref={(el) => {
                  if (el) msgRefs.current.set(m.seq, el);
                }}
                className={`msg-row user ${isFlash ? 'flash' : ''}`}
              >
                <div className="bubble user" data-msg-seq={m.seq}>
                  {m.meta.skill && (
                    <span className="user-skill-badge">{m.meta.skill.label}</span>
                  )}
                  {m.meta.quoteSeq && (
                    <button
                      type="button"
                      className="quote-ref-chip"
                      onClick={() => scrollToSeq(m.meta.quoteSeq!)}
                    >
                      ↩ 引用 #{m.meta.quoteSeq}
                      {m.meta.quoteText ? `：「${m.meta.quoteText.slice(0, 22)}${m.meta.quoteText.length > 22 ? '…' : ''}」` : ''}
                    </button>
                  )}
                  {renderAttachments(m.attachments)}
                  <div className="bubble-text">{m.content}</div>
                </div>
              </div>
            );
          }

          if (m.role === 'pc_agent') {
            const dec = m.meta.decision;
            return (
              <div
                key={m.seq}
                ref={(el) => {
                  if (el) msgRefs.current.set(m.seq, el);
                }}
                className={`msg-row pc ${isFlash ? 'flash' : ''}`}
              >
                <div className="bubble pc">
                  <div className="pc-badge">🖥 电脑端 · Codex 回流</div>
                  <div className="bubble-text">{dec?.title || m.content}</div>
                  {dec && (
                    <div className="dec-options">
                      {dec.options.map((opt) => {
                        const isChosen = dec.chosen === opt.key;
                        const isRejected = dec.chosen !== null && dec.chosen !== opt.key;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            disabled={dec.chosen !== null}
                            className={`dec-opt ${isChosen ? 'chosen' : ''} ${isRejected ? 'rejected' : ''}`}
                            onClick={() => void onResolveDecision(dec.id, opt.key)}
                          >
                            <span>{opt.label}</span>
                            <span>{isChosen ? '✓ 已选' : isRejected ? '已否决' : '拍板'}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          }

          const pill = m.meta.pill;
          const isSaved = Boolean(pill?.assetId);
          const isSuggest = pill?.tier === 'suggest';
          const isHl = Boolean(m.meta.highlighted);
          const hlSnippets = getMessageHighlights(m);

          return (
            <div
              key={m.seq}
              ref={(el) => {
                if (el) msgRefs.current.set(m.seq, el);
              }}
              className={`msg-row ai ${isFlash ? 'flash' : ''}`}
            >
              <div className={`bubble ai ${isHl ? 'highlighted' : ''}`} data-msg-seq={m.seq}>
                {isHl && (
                  <div className="hl-ribbon">
                    <span>★ 重点{hlSnippets.length > 0 ? ` (${hlSnippets.length})` : ''}</span>
                    {hlSnippets.length > 0 && (
                      <div className="hl-chip-list">
                        {hlSnippets.slice(0, 4).map((sn, i) => (
                          <button
                            key={i}
                            type="button"
                            className="hl-chip"
                            onClick={() => void onToggleHighlight(m.seq, false, sn)}
                          >
                            “{sn.slice(0, 14)}{sn.length > 14 ? '…' : ''}” ×
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {renderAttachments(m.attachments)}
                <MarkdownText content={m.content} highlights={hlSnippets} />
              </div>

              {/* Clean borderless ghost action bar */}
              <div className="msg-actions-bar ghost">
                {isSaved ? (
                  <button type="button" className="act-btn saved" onClick={() => onOpenAsset(pill!.assetId!)}>
                    {pill!.label}
                  </button>
                ) : (
                  <button
                    type="button"
                    className={`act-btn ${isSuggest ? 'suggest' : ''}`}
                    disabled={savingSeq === m.seq || pill?.tier === 'pending'}
                    onClick={() => void handleSave(m.seq, pill?.suggestType === 'handoff' ? 'handoff' : 'card')}
                  >
                    {savingSeq === m.seq
                      ? '整理中…'
                      : pill?.tier === 'pending'
                        ? pill.label
                        : isSuggest
                          ? pill.label
                          : '存卡'}
                  </button>
                )}
                <button
                  type="button"
                  className={`act-btn ${isHl ? 'starred' : ''}`}
                  onClick={() => void handleHighlight(m)}
                >
                  {isHl ? '★ 重点' : '☆ 重点'}
                </button>
                <button
                  type="button"
                  className="act-btn"
                  onClick={() => {
                    setQuotedMsg({ seq: m.seq, text: m.content, isPartial: false });
                    textareaRef.current?.focus();
                  }}
                >
                  ↩ 引用
                </button>
                <button type="button" className="act-btn" onClick={() => setSegmentMsg(m)}>
                  ✂ 选段
                </button>
                <button type="button" className="act-btn" onClick={() => void handleCopy(m.content)}>
                  复制
                </button>
                <button type="button" className="act-btn share-link" onClick={() => onExportMsg(m)}>
                  分享
                </button>
              </div>
            </div>
          );
        })}

        {(sending || transcribing) && (
          <div className="msg-row ai">
            <div className="bubble ai typing">
              {transcribing ? '🎙 正在转写…' : '思考中…'}
            </div>
          </div>
        )}
      </div>

      {selectionBar && selectionBar.mobile && (
        <div className="selection-dock" onMouseDown={(e) => e.preventDefault()}>
          <span className="sel-dock-preview">
            已选：{selectionBar.text.slice(0, 18)}{selectionBar.text.length > 18 ? '…' : ''}
          </span>
          <div className="sel-dock-btns">
            <button
              type="button"
              onClick={() => {
                setQuotedMsg({ seq: selectionBar.seq, text: selectionBar.text, isPartial: true });
                clearSelectionBar();
              }}
            >
              ↩ 引用
            </button>
            <button
              type="button"
              className="hl-btn"
              onClick={() => {
                void onToggleHighlight(selectionBar.seq, true, selectionBar.text).then(() =>
                  onToast('★ 已标选中片段为重点')
                );
                clearSelectionBar();
              }}
            >
              ★ 重点
            </button>
            <button
              type="button"
              onClick={() => {
                void handleCopy(selectionBar.text);
                clearSelectionBar();
              }}
            >
              复制
            </button>
            <button type="button" className="sel-close" onClick={clearSelectionBar}>
              ×
            </button>
          </div>
        </div>
      )}

      {quotedMsg && (
        <div className="quote-compose-bar">
          <span>
            ↩ #{quotedMsg.seq}：{quotedMsg.text.slice(0, 36)}{quotedMsg.text.length > 36 ? '…' : ''}
          </span>
          <button type="button" onClick={() => setQuotedMsg(null)} aria-label="取消引用">×</button>
        </div>
      )}

      {pendingAttachments.length > 0 && (
        <div className="pending-wrap">
          <div className="pending-bar">
            {pendingAttachments.map((att, idx) => (
              <div key={idx} className="pending-chip">
                {att.type === 'image' ? (
                  <img src={resolveApiUrl(att.url)} alt="" onClick={() => onPreviewImage(resolveApiUrl(att.url))} />
                ) : (
                  <span className="pending-file-ico"><IconFile size={14} /></span>
                )}
                <span>{att.name || (att.type === 'image' ? '图片' : '文件')}</span>
                <button
                  type="button"
                  onClick={() => setPendingAttachments((prev) => prev.filter((_, i) => i !== idx))}
                >
                  ×
                </button>
              </div>
            ))}
            <button
              type="button"
              className="pending-add-btn"
              title="继续添加图片或文件"
              onClick={() => setPhotoMenuOpen(true)}
            >
              ＋
            </button>
          </div>
          {pendingAttachments.some((a) => a.type === 'image') && (
            <div className="vision-quick-bar">
              <button type="button" onClick={() => void sendQuickVision('请识别这张图片里的核心内容并给我要点分析。')}>
                🔍 识图分析
              </button>
              <button type="button" onClick={() => void sendQuickVision('请识别图片中的英语单词或短语，给出地道解释、搭配和例句。')}>
                🔤 英文制卡
              </button>
              <button type="button" onClick={() => void sendQuickVision('请分析图中商品的品牌定位、定价策略和目标人群。')}>
                🏷 品牌定价
              </button>
              <button type="button" onClick={() => void sendQuickVision('请准确提取图片中的全部文字并整理排版。')}>
                📝 提取文字
              </button>
            </div>
          )}
          {pendingAttachments.some((a) => a.type === 'file') && (
            <div className="vision-quick-bar file-quick-bar">
              <button type="button" onClick={() => void sendQuickVision('请阅读这份文件，提炼核心观点、关键数据和可执行建议。')}>
                📝 提炼核心要点
              </button>
              <button type="button" onClick={() => void sendQuickVision('请将这份文件的核心信息整理成清晰的 Markdown 对比表格与结论。')}>
                📊 转结构化表格
              </button>
              <button type="button" onClick={() => void sendQuickVision('请深度审查这份文件/代码，指出潜在问题、遗漏与具体改进方案。')}>
                🔍 审查与挑错
              </button>
            </div>
          )}
        </div>
      )}

      {/* Clean minimalist composer with inline mounted Skill pill */}
      <div className="composer-shell clean">
        <button
          type="button"
          className={`icon-btn ghost-ico ${activeSkill ? 'skill-on' : ''}`}
          title="挂载专家 Skill"
          aria-label="专家 Skill"
          onClick={(e) => {
            e.stopPropagation();
            setSkillModalOpen(true);
          }}
        >
          <IconSpark size={18} />
        </button>

        <div className="composer-box">
          {activeSkill && (
            <div className="active-skill-row">
              <span className="active-skill-pill">
                <span>{activeSkill.label}</span>
                <button type="button" onClick={() => setActiveSkill(null)} aria-label="移除 Skill">
                  ×
                </button>
              </span>
            </div>
          )}

          {isVoiceInputMode ? (
            <button
              type="button"
              className={`hold-talk-btn inline ${voice.isRecording ? (voice.isCancelling ? 'cancel' : 'recording') : ''}`}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={() => voice.cancelRecording()}
              onContextMenu={(e) => e.preventDefault()}
            >
              {voice.isRecording
                ? voice.isCancelling
                  ? '松开 取消'
                  : '松开 发送'
                : transcribing
                  ? '识别中…'
                  : '按住 说话'}
            </button>
          ) : (
            <form className="composer-inner-form" onSubmit={handleSubmit}>
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleTextareaKeyDown}
                placeholder={
                  activeSkill
                    ? activeSkill.placeholder
                    : quotedMsg
                      ? `针对 #${quotedMsg.seq} 追问…`
                      : '随手记录，或挂载 Skill 开始…'
                }
                autoComplete="off"
              />
            </form>
          )}
        </div>

        <button
          type="button"
          className={`icon-btn ghost-ico ${isVoiceInputMode ? 'active' : ''}`}
          title={isVoiceInputMode ? '切回键盘' : '按住说话'}
          aria-label={isVoiceInputMode ? '切回键盘' : '按住说话'}
          onClick={() => setIsVoiceInputMode((v) => !v)}
        >
          {isVoiceInputMode ? <IconKeyboard size={18} /> : <IconMic size={18} />}
        </button>

        <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" hidden onChange={handlePickImage} />
        <input ref={galleryInputRef} type="file" accept="image/*" hidden onChange={handlePickImage} />
        <input ref={docInputRef} type="file" accept={DOC_ACCEPT} hidden onChange={handlePickDoc} />
        <div className="photo-btn-wrap" onClick={(e) => e.stopPropagation()}>
          {photoMenuOpen && (
            <div className="photo-menu">
              <button
                type="button"
                onClick={() => {
                  setPhotoMenuOpen(false);
                  if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') {
                    setCameraOpen(true);
                  } else {
                    cameraInputRef.current?.click();
                  }
                }}
              >
                <span className="pm-row"><IconCamera size={16} /><span>现场拍照</span></span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPhotoMenuOpen(false);
                  galleryInputRef.current?.click();
                }}
              >
                <span className="pm-row"><IconImage size={16} /><span>相册选图</span></span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPhotoMenuOpen(false);
                  docInputRef.current?.click();
                }}
              >
                <span className="pm-row"><IconFile size={16} /><span>添加文档</span></span>
                <span className="photo-menu-sub">PDF / Word / Excel / 文本代码</span>
              </button>
            </div>
          )}
          {canSend && !isVoiceInputMode ? (
            <button
              type="button"
              className="send-btn circle-send"
              disabled={sending}
              aria-label="发送"
              onClick={() => void submitCurrent()}
            >
              <IconArrowUp size={17} />
            </button>
          ) : (
            <button
              type="button"
              className={`icon-btn ghost-ico ${photoMenuOpen ? 'active' : ''}`}
              title="拍照、选图或添加文档"
              aria-label="添加图片或文档"
              disabled={uploadingImg}
              onClick={() => setPhotoMenuOpen((v) => !v)}
            >
              {uploadingImg ? '…' : <IconPlus size={20} />}
            </button>
          )}
        </div>
      </div>

      <CameraCaptureModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={(blob) => uploadImageBlob(blob, `camera-${Date.now()}.jpg`)}
        onFallbackNative={() => cameraInputRef.current?.click()}
      />

      {/* Centered Focus Dialog: Expert Skill Picker */}
      {skillModalOpen && (
        <div className="modal-backdrop" onClick={() => { setSkillModalOpen(false); setAddingSkill(false); }}>
          <div className="focus-dialog skill-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <strong>{addingSkill ? '＋ 新建自定义 Skill' : '⚡ 选择专家 Skill（缩略挂载）'}</strong>
              <button
                type="button"
                className="icon-btn sm"
                onClick={() => { setSkillModalOpen(false); setAddingSkill(false); }}
                aria-label="关闭"
              >
                ×
              </button>
            </div>

            {addingSkill ? (
              <div className="tpl-add-form">
                <input
                  className="edit-input"
                  value={newSkillLabel}
                  onChange={(e) => setNewSkillLabel(e.target.value)}
                  placeholder="短标签，如：📝 周报润色"
                  maxLength={14}
                />
                <input
                  className="edit-input"
                  value={newSkillDesc}
                  onChange={(e) => setNewSkillDesc(e.target.value)}
                  placeholder="一句话能力说明（可选）"
                />
                <textarea
                  className="edit-textarea"
                  rows={5}
                  value={newSkillPrompt}
                  onChange={(e) => setNewSkillPrompt(e.target.value)}
                  placeholder="填入深度专家指令（发送时自动注入给 AI，不占聊天框）…"
                />
                <div className="edit-actions">
                  <button type="button" className="primary-btn" onClick={handleAddSkill}>
                    保存 Skill
                  </button>
                  <button type="button" className="secondary-btn" onClick={() => setAddingSkill(false)}>
                    返回
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="skill-hint">
                  点选后以<strong>缩略胶囊</strong>挂在输入框内，你只需输主题，后端自动注入完整专家工作流。
                </div>
                <div className="skill-grid">
                  {allSkills.map((sk) => (
                    <div key={sk.id} className="skill-card-wrap">
                      <button
                        type="button"
                        className={`skill-card ${activeSkill?.id === sk.id ? 'active' : ''}`}
                        onClick={() => mountSkill(sk)}
                      >
                        <div className="sk-title">{sk.label}</div>
                        <div className="sk-desc">{sk.desc}</div>
                      </button>
                      {sk.custom && (
                        <button
                          type="button"
                          className="sk-del"
                          title="删除自定义 Skill"
                          onClick={() => handleDeleteSkill(sk.id)}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <button type="button" className="secondary-btn" onClick={() => setAddingSkill(true)}>
                  ＋ 新建自定义深度 Skill
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Centered Focus Dialog: Segment Quote / Highlight Picker */}
      {segmentMsg && (
        <div className="modal-backdrop" onClick={() => setSegmentMsg(null)}>
          <div className="focus-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <strong>✂ 按段选句引用 / 标重点（#{segmentMsg.seq}）</strong>
              <button type="button" className="icon-btn sm" onClick={() => setSegmentMsg(null)} aria-label="关闭">
                ×
              </button>
            </div>
            <div className="segment-picker">
              {splitSelectableSegments(segmentMsg.content).map((seg, i) => (
                <div key={i} className="segment-row">
                  <div className="segment-text">{seg}</div>
                  <div className="segment-btns">
                    <button
                      type="button"
                      onClick={() => {
                        setQuotedMsg({ seq: segmentMsg.seq, text: seg, isPartial: true });
                        setSegmentMsg(null);
                        onToast('已引用该段');
                        textareaRef.current?.focus();
                      }}
                    >
                      ↩ 引用这段
                    </button>
                    <button
                      type="button"
                      className="star"
                      onClick={() => {
                        void onToggleHighlight(segmentMsg.seq, true, seg).then(() =>
                          onToast('★ 已将该段标为重点')
                        );
                        setSegmentMsg(null);
                      }}
                    >
                      ★ 标为重点
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
