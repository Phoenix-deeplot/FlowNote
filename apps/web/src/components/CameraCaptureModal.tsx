import { useEffect, useRef, useState } from 'react';

export function CameraCaptureModal({
  open,
  onClose,
  onCapture,
  onFallbackNative,
}: {
  open: boolean;
  onClose: () => void;
  onCapture: (blob: Blob) => Promise<void>;
  onFallbackNative: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [error, setError] = useState('');
  const [capturedUrl, setCapturedUrl] = useState('');
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [busy, setBusy] = useState(false);

  const stopStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    if (!open) {
      stopStream();
      if (capturedUrl) URL.revokeObjectURL(capturedUrl);
      setCapturedUrl('');
      setCapturedBlob(null);
      setError('');
      return;
    }

    if (capturedUrl) return;

    let cancelled = false;
    setError('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError('当前浏览器环境不支持实时取景器，请点击下方按钮调用系统原生相机。');
      return;
    }

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: facing, width: { ideal: 1600 }, height: { ideal: 1200 } }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('无法打开摄像头（可能未授权或非 HTTPS）。可改用系统原生相机拍照。');
        }
      });

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [open, facing, capturedUrl]);

  if (!open) return null;

  const handleShoot = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const maxDim = 1600;
    let w = video.videoWidth;
    let h = video.videoHeight;
    if (w > maxDim || h > maxDim) {
      const s = maxDim / Math.max(w, h);
      w = Math.round(w * s);
      h = Math.round(h * s);
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, w, h);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        stopStream();
        setCapturedBlob(blob);
        setCapturedUrl(URL.createObjectURL(blob));
      },
      'image/jpeg',
      0.84
    );
  };

  const handleRetake = () => {
    if (capturedUrl) URL.revokeObjectURL(capturedUrl);
    setCapturedUrl('');
    setCapturedBlob(null);
  };

  const handleUsePhoto = async () => {
    if (!capturedBlob) return;
    setBusy(true);
    try {
      await onCapture(capturedBlob);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="focus-dialog camera-modal" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <strong>📸 拍照识图</strong>
          <button type="button" className="icon-btn sm" onClick={onClose} aria-label="关闭">×</button>
        </div>

        <div className="camera-stage">
          {error ? (
            <div className="camera-error">
              <p>{error}</p>
              <button
                type="button"
                className="primary-btn"
                onClick={() => {
                  onClose();
                  onFallbackNative();
                }}
              >
                📱 调用系统原生相机
              </button>
            </div>
          ) : capturedUrl ? (
            <img src={capturedUrl} alt="拍照预览" />
          ) : (
            <video ref={videoRef} playsInline muted autoPlay />
          )}
        </div>

        {!error && (
          <div className="camera-controls">
            {capturedUrl ? (
              <>
                <button type="button" className="secondary-btn" onClick={handleRetake} disabled={busy}>
                  重拍
                </button>
                <button type="button" className="primary-btn" onClick={() => void handleUsePhoto()} disabled={busy}>
                  {busy ? '上传中…' : '✓ 使用照片'}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => setFacing((f) => (f === 'environment' ? 'user' : 'environment'))}
                >
                  🔄 切换镜头
                </button>
                <button type="button" className="camera-shutter" onClick={handleShoot} aria-label="拍照">
                  <span />
                </button>
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => {
                    onClose();
                    onFallbackNative();
                  }}
                >
                  系统相机
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
