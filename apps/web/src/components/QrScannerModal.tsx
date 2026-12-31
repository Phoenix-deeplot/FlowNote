import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';

type BarcodeDetectorLike = {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
};

export function QrScannerModal({
  open,
  onClose,
  onDetected,
}: {
  open: boolean;
  onClose: () => void;
  onDetected: (raw: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const handledRef = useRef(false);
  const [error, setError] = useState('');
  const [camReady, setCamReady] = useState(false);

  useEffect(() => {
    if (!open) return;
    handledRef.current = false;
    setError('');
    setCamReady(false);

    let active = true;
    let stream: MediaStream | null = null;
    let rafId = 0;
    let detector: BarcodeDetectorLike | null = null;

    try {
      const BD = (window as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike })
        .BarcodeDetector;
      if (BD) detector = new BD({ formats: ['qr_code'] });
    } catch {
      detector = null;
    }

    const stopAll = () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) {
        for (const t of stream.getTracks()) t.stop();
        stream = null;
      }
    };

    const emitResult = (val: string) => {
      if (handledRef.current || !val.trim()) return;
      handledRef.current = true;
      stopAll();
      onDetected(val.trim());
    };

    const scanLoop = async () => {
      if (!active || handledRef.current) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState >= 2 && video.videoWidth > 0) {
        if (detector) {
          try {
            const found = await detector.detect(video);
            if (found[0]?.rawValue) {
              emitResult(found[0].rawValue);
              return;
            }
          } catch {
            detector = null;
          }
        }
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          const w = Math.min(video.videoWidth, 640);
          const h = Math.round((video.videoHeight / video.videoWidth) * w);
          if (canvas.width !== w) canvas.width = w;
          if (canvas.height !== h) canvas.height = h;
          ctx.drawImage(video, 0, 0, w, h);
          const img = ctx.getImageData(0, 0, w, h);
          const code = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
          if (code?.data) {
            emitResult(code.data);
            return;
          }
        }
      }
      if (active) rafId = requestAnimationFrame(() => void scanLoop());
    };

    if (!navigator.mediaDevices?.getUserMedia) {
      setError('当前环境不支持实时调用相机，请点击下方「从相册选二维码图片」。');
    } else {
      navigator.mediaDevices
        .getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
        .then((s) => {
          if (!active) {
            for (const t of s.getTracks()) t.stop();
            return;
          }
          stream = s;
          if (videoRef.current) {
            videoRef.current.srcObject = s;
            void videoRef.current.play().catch(() => {});
          }
          setCamReady(true);
          rafId = requestAnimationFrame(() => void scanLoop());
        })
        .catch(() => {
          if (active) {
            setError('无法打开摄像头（可能未授权），你可以直接点下方「从相册选二维码图片」。');
          }
        });
    }

    return stopAll;
  }, [open, onDetected]);

  if (!open) return null;

  const handlePickImage = (file: File | undefined) => {
    if (!file) return;
    setError('');
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const canvas = canvasRef.current;
      if (!canvas) return;
      const maxDim = 1024;
      let w = img.width;
      let h = img.height;
      if (w > maxDim || h > maxDim) {
        const scale = maxDim / Math.max(w, h);
        w = Math.round(w * scale);
        h = Math.round(h * scale);
      }
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h);
      const code = jsQR(data.data, w, h, { inversionAttempts: 'attemptBoth' });
      if (code?.data) {
        onDetected(code.data.trim());
      } else {
        setError('未在图片中识别到有效二维码，请换一张清晰截图重试。');
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setError('读取图片失败，请重试。');
    };
    img.src = url;
  };

  return (
    <div className="modal-backdrop" onClick={onClose} style={{ zIndex: 120 }}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 380 }}>
        <div className="modal-head">
          <h3>📷 扫码连接服务器</h3>
          <button type="button" className="icon-btn sm" onClick={onClose} aria-label="关闭">×</button>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div
            style={{
              position: 'relative',
              width: '100%',
              aspectRatio: '1 / 1',
              borderRadius: 14,
              overflow: 'hidden',
              background: '#18181b',
              display: 'grid',
              placeItems: 'center',
            }}
          >
            <video
              ref={videoRef}
              playsInline
              muted
              style={{ width: '100%', height: '100%', objectFit: 'cover', display: camReady ? 'block' : 'none' }}
            />
            {!camReady && (
              <span style={{ color: '#e4e4e7', fontSize: 12.5, padding: 16, textAlign: 'center' }}>
                {error || '正在请求摄像头权限…'}
              </span>
            )}
            {camReady && (
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  width: '62%',
                  height: '62%',
                  border: '2px solid rgba(45, 212, 191, 0.9)',
                  borderRadius: 14,
                  boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.35)',
                  pointerEvents: 'none',
                }}
              />
            )}
          </div>
          <canvas ref={canvasRef} style={{ display: 'none' }} />
          {error && camReady && (
            <div style={{ fontSize: 12.5, color: '#be123c' }}>{error}</div>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={(e) => {
              handlePickImage(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="secondary-btn" style={{ flex: 1 }} onClick={() => fileRef.current?.click()}>
              🖼️ 从相册选二维码图片
            </button>
            <button type="button" className="btn-ghost" onClick={onClose}>
              取消
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
