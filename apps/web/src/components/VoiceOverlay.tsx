export function VoiceOverlay({
  isRecording,
  isCancelling,
  durationMs,
  levels,
  liveTranscript,
}: {
  isRecording: boolean;
  isCancelling: boolean;
  durationMs: number;
  levels: number[];
  liveTranscript: string;
}) {
  if (!isRecording) return null;

  const sec = (durationMs / 1000).toFixed(1);

  return (
    <div className="voice-overlay" role="status" aria-live="polite">
      <div className={`voice-hud ${isCancelling ? 'cancel' : ''}`}>
        <div className="voice-hud-top">
          <span className="voice-dot" />
          <span className="voice-time">{sec}s / 60s</span>
        </div>

        <div className="voice-bars" aria-hidden="true">
          {levels.map((lv, i) => (
            <span
              key={i}
              className="voice-bar"
              style={{ height: `${Math.round(lv * 38)}px` }}
            />
          ))}
        </div>

        {liveTranscript ? (
          <div className="voice-transcript">{liveTranscript}</div>
        ) : (
          <div className="voice-hint-sub">
            {isCancelling ? '松开手指，取消发送' : '松开发送 · 上滑取消'}
          </div>
        )}
      </div>
    </div>
  );
}
