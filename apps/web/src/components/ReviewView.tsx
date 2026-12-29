import { useState } from 'react';
import { gradeReview, speakEnglish } from '../api';
import type { ReviewCard } from '../types';

export function ReviewView({
  totalCards,
  dueCards,
  reviewHour = 21,
  isEvening = false,
  onGraded,
  onToast,
}: {
  totalCards: number;
  dueCards: ReviewCard[];
  reviewHour?: number;
  isEvening?: boolean;
  onGraded: () => Promise<void>;
  onToast: (msg: string) => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const [grading, setGrading] = useState(false);

  const current = dueCards[0];
  const hourStr = `${String(reviewHour).padStart(2, '0')}:00`;

  const handleGrade = async (grade: number) => {
    if (!current || grading) return;
    setGrading(true);
    try {
      const res = await gradeReview(current.assetId, grade);
      setRevealed(false);
      onToast(`已评「${res.gradeLabel}」：下次排期 ${Math.max(0, res.scheduledDays)} 天后 ${hourStr}（稳定性 ${res.stability}d）`);
      await onGraded();
    } catch (err) {
      onToast(`评分失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setGrading(false);
    }
  };

  if (!current) {
    return (
      <div className="panel-scroll">
        <div className="review-empty">
          <div className="empty-logo">🎉</div>
          <h3>今晚待复习已清空</h3>
          <p>
            卡片库共有 <strong>{totalCards}</strong> 张英语卡（默认每晚 <strong>{hourStr}</strong> 排期）。回到「记录」问一句英语表达，后台会自动制卡。
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="panel-scroll">
      <div className="review-card">
        <div className="review-top">
          <span className="tier-tag l1">
            {isEvening ? '🌙 晚间复习' : '提前复习'} · 剩余 {dueCards.length} 张
          </span>
          <span className="asset-path">稳定性 {current.stability.toFixed(1)}d</span>
        </div>

        <div className="review-front">{current.front}</div>

        {revealed ? (
          <>
            <div className="review-back">
              <div className="review-answer">{current.back}</div>
              {current.collocations && (
                <div className="review-colloc">搭配：{current.collocations}</div>
              )}
              <div className="review-speak-row">
                <button type="button" className="speak-btn" onClick={() => speakEnglish(current.back, 'en-US')}>
                  🔊 美音朗读
                </button>
                <button type="button" className="speak-btn" onClick={() => speakEnglish(current.back, 'en-GB')}>
                  🔊 英音朗读
                </button>
              </div>
            </div>
            <div className="review-tip">根据回忆流畅度自评（由 FSRS 算法计算下次复习时间）</div>
            <div className="rate-row">
              <button type="button" className="rate-btn r1" disabled={grading} onClick={() => void handleGrade(1)}>
                重来
              </button>
              <button type="button" className="rate-btn r2" disabled={grading} onClick={() => void handleGrade(2)}>
                困难
              </button>
              <button type="button" className="rate-btn r3" disabled={grading} onClick={() => void handleGrade(3)}>
                良好
              </button>
              <button type="button" className="rate-btn r4" disabled={grading} onClick={() => void handleGrade(4)}>
                熟练
              </button>
            </div>
          </>
        ) : (
          <button type="button" className="primary-btn" onClick={() => setRevealed(true)}>
            显示参考表达与搭配
          </button>
        )}
      </div>
    </div>
  );
}
