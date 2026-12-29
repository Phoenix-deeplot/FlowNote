import { useState } from 'react';
import type { ReviewCard, TodoItem, VoiceLang, VoiceMode } from '../types';
import { ReviewView } from './ReviewView';
import { TodoView } from './TodoView';

export function TodayView({
  subTab,
  onSubTabChange,
  todos,
  totalReviewCards,
  tonightCards,
  reviewHour,
  isEvening,
  voiceMode,
  voiceLang,
  onChanged,
  onOpenAsset,
  onGoRecord,
  onOpenSettings,
  onToast,
}: {
  subTab: 'todo' | 'review';
  onSubTabChange: (t: 'todo' | 'review') => void;
  todos: TodoItem[];
  totalReviewCards: number;
  tonightCards: ReviewCard[];
  reviewHour: number;
  isEvening: boolean;
  voiceMode: VoiceMode;
  voiceLang: VoiceLang;
  onChanged: () => Promise<void>;
  onOpenAsset: (assetId: string) => void;
  onGoRecord: () => void;
  onOpenSettings: () => void;
  onToast: (msg: string) => void;
}) {
  const [earlyUnlock, setEarlyUnlock] = useState(false);
  const openTodosCount = todos.filter((t) => !t.done).length;
  const hourStr = `${String(reviewHour).padStart(2, '0')}:00`;

  return (
    <div className="today-shell">
      <div className="today-segmented" role="tablist" aria-label="今日分区">
        <button type="button" className={subTab === 'todo' ? 'active' : ''} onClick={() => onSubTabChange('todo')}>
          <span>✅ 待办</span>
          <span className="seg-count">{openTodosCount}</span>
        </button>
        <button
          type="button"
          className={subTab === 'review' ? 'active evening' : ''}
          onClick={() => onSubTabChange('review')}
        >
          <span>🌙 {isEvening ? '晚间复习' : `今晚 ${hourStr}`}</span>
          <span className="seg-count">{tonightCards.length}</span>
        </button>
      </div>

      {subTab === 'todo' ? (
        <TodoView
          todos={todos}
          voiceMode={voiceMode}
          voiceLang={voiceLang}
          onChanged={onChanged}
          onOpenAsset={onOpenAsset}
          onGoStream={onGoRecord}
          onToast={onToast}
        />
      ) : !isEvening && !earlyUnlock && tonightCards.length > 0 ? (
        <div className="panel-scroll">
          <div className="evening-wait-card">
            <div className="evening-icon">🌙</div>
            <h3>默认每晚 {hourStr} 复习</h3>
            <p>
              白天专注记录与推进待办，不打断心流。<br />
              今晚已自动排期 <strong>{tonightCards.length}</strong> 张英语卡片（共 {totalReviewCards} 张）。
            </p>
            <div className="evening-actions">
              <button type="button" className="primary-btn" onClick={() => setEarlyUnlock(true)}>
                提前开始复习
              </button>
              <button type="button" className="secondary-btn" onClick={onOpenSettings}>
                调整复习时间
              </button>
            </div>
          </div>
        </div>
      ) : (
        <ReviewView
          totalCards={totalReviewCards}
          dueCards={tonightCards}
          reviewHour={reviewHour}
          isEvening={isEvening}
          onGraded={onChanged}
          onToast={onToast}
        />
      )}
    </div>
  );
}
