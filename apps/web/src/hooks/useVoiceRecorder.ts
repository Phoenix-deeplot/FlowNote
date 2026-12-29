import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceLang, VoiceMode } from '../types';

export type VoiceRecordingResult = {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  liveTranscript: string;
};

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function pickMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/mp4',               // iOS Safari best compatibility
    'audio/webm;codecs=opus',  // Chrome / Edge / Android
    'audio/webm',
    'audio/ogg;codecs=opus',
  ];
  for (const m of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch {
      // ignore
    }
  }
  return '';
}

function getSpeechCtor(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function useVoiceRecorder(opts: {
  voiceMode: VoiceMode;
  voiceLang?: VoiceLang;
  onComplete: (res: VoiceRecordingResult) => void;
  onToast: (msg: string) => void;
}) {
  const [isRecording, setIsRecording] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [durationMs, setDurationMs] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => new Array(14).fill(0.18));
  const [liveTranscript, setLiveTranscript] = useState('');

  const startYRef = useRef(0);
  const startTimeRef = useRef(0);
  const cancelRef = useRef(false);
  const activeRef = useRef(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const mimeRef = useRef('audio/webm');
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const recogRef = useRef<SpeechRecognitionLike | null>(null);
  const transcriptRef = useRef('');

  const cleanupMedia = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (recogRef.current) {
      try {
        recogRef.current.stop();
      } catch {
        // ignore
      }
      recogRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  useEffect(() => cleanupMedia, [cleanupMedia]);

  const startRecording = useCallback(
    async (clientY: number) => {
      if (activeRef.current) return;
      if (!window.isSecureContext) {
        opts.onToast('手机/局域网使用麦克风需要 HTTPS（本机可直接用 http://localhost:3080）。');
        return;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        opts.onToast('当前浏览器不支持录音接口。');
        return;
      }

      activeRef.current = true;
      cancelRef.current = false;
      startYRef.current = clientY;
      transcriptRef.current = '';
      setLiveTranscript('');
      setIsCancelling(false);
      setDurationMs(0);

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        activeRef.current = false;
        opts.onToast('无法访问麦克风，请允许浏览器麦克风权限。');
        return;
      }

      // User already released while waiting for permission prompt
      if (!activeRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      chunksRef.current = [];
      const chosenMime = pickMimeType();
      mimeRef.current = chosenMime || 'audio/webm';

      let recorder: MediaRecorder;
      try {
        // 32kbps speech bitrate: 10s ≈ 40KB, crisp & super fast upload on mobile
        const recOpts: MediaRecorderOptions = { audioBitsPerSecond: 32000 };
        if (chosenMime) recOpts.mimeType = chosenMime;
        recorder = new MediaRecorder(stream, recOpts);
      } catch {
        recorder = new MediaRecorder(stream);
      }
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const finalDuration = Date.now() - startTimeRef.current;
        const finalCancel = cancelRef.current;
        const finalText = transcriptRef.current.trim();
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || mimeRef.current });
        const finalMime = recorder.mimeType || mimeRef.current;

        cleanupMedia();
        setIsRecording(false);
        setIsCancelling(false);
        setDurationMs(0);
        setLiveTranscript('');

        if (finalCancel) {
          opts.onToast('已取消录音');
          return;
        }
        if (finalDuration < 500 || blob.size < 200) {
          opts.onToast('说话时间太短，请按住久一点');
          return;
        }
        opts.onComplete({
          blob,
          mimeType: finalMime,
          durationMs: finalDuration,
          liveTranscript: finalText,
        });
      };

      // Live Web Audio waveform levels
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          analyser.getByteFrequencyData(buf);
          const bars: number[] = [];
          for (let i = 0; i < 14; i++) {
            const v = buf[i % buf.length] / 255;
            bars.push(Math.max(0.14, Math.min(1, v * 1.45)));
          }
          setLevels(bars);
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      } catch {
        // Waveform visualization is optional
      }

      // Live browser SpeechRecognition preview (used in browser/auto mode)
      if (opts.voiceMode !== 'api') {
        const SpeechCtor = getSpeechCtor();
        if (SpeechCtor) {
          try {
            const recog = new SpeechCtor();
            recog.lang = opts.voiceLang === 'en' ? 'en-US' : opts.voiceLang === 'ja' ? 'ja-JP' : 'zh-CN';
            recog.continuous = true;
            recog.interimResults = true;
            recog.onresult = (ev) => {
              let full = '';
              for (let i = 0; i < ev.results.length; i++) {
                full += ev.results[i][0].transcript;
              }
              transcriptRef.current = full;
              setLiveTranscript(full);
            };
            recog.onerror = () => {
              // Silent fallback to backend audio upload
            };
            recog.start();
            recogRef.current = recog;
          } catch {
            // ignore
          }
        }
      }

      startTimeRef.current = Date.now();
      setIsRecording(true);
      recorder.start(120);

      timerRef.current = window.setInterval(() => {
        const elapsed = Date.now() - startTimeRef.current;
        setDurationMs(elapsed);
        if (elapsed >= 60000) {
          cancelRef.current = false;
          activeRef.current = false;
          if (recorderRef.current && recorderRef.current.state !== 'inactive') {
            recorderRef.current.stop();
          }
        }
      }, 100);
    },
    [cleanupMedia, opts]
  );

  const moveRecording = useCallback((clientY: number) => {
    if (!activeRef.current) return;
    const cancel = startYRef.current - clientY > 65;
    cancelRef.current = cancel;
    setIsCancelling(cancel);
  }, []);

  const stopRecording = useCallback(() => {
    if (!activeRef.current) return;
    activeRef.current = false;
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        cleanupMedia();
        setIsRecording(false);
      }
    } else {
      cleanupMedia();
      setIsRecording(false);
    }
  }, [cleanupMedia]);

  const cancelRecording = useCallback(() => {
    cancelRef.current = true;
    stopRecording();
  }, [stopRecording]);

  return {
    isRecording,
    isCancelling,
    durationMs,
    levels,
    liveTranscript,
    startRecording,
    moveRecording,
    stopRecording,
    cancelRecording,
  };
}
