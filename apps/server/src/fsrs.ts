import { createEmptyCard, fsrs, Rating, type Card, type Grade } from 'ts-fsrs';

const scheduler = fsrs();

export const GRADE_LABELS: Record<number, string> = {
  1: '重来',
  2: '困难',
  3: '良好',
  4: '熟练',
};

export function snapToEveningHour(base: Date, reviewHour = 21): Date {
  const hour = Math.max(0, Math.min(23, Math.floor(reviewHour)));
  const d = new Date(base.getTime());
  d.setHours(hour, 0, 0, 0);
  return d;
}

export function initFsrsCard(now = new Date(), reviewHour = 21): {
  fsrsJson: string;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  dueAt: string;
} {
  const card = createEmptyCard(now);
  // Default new cards to tonight's evening review hour (e.g. 21:00)
  const due = snapToEveningHour(now, reviewHour);
  card.due = due;
  return {
    fsrsJson: JSON.stringify(card),
    stability: card.stability,
    difficulty: card.difficulty,
    reps: card.reps,
    lapses: card.lapses,
    dueAt: due.toISOString(),
  };
}

export function gradeFsrsCard(
  fsrsJson: string,
  gradeInput: number,
  now = new Date(),
  reviewHour = 21
): {
  fsrsJson: string;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  dueAt: string;
  gradeLabel: string;
  scheduledDays: number;
} {
  const parsed = JSON.parse(fsrsJson) as Record<string, unknown>;
  const restored: Card = {
    ...(parsed as unknown as Card),
    due: new Date(String(parsed.due)),
    last_review: parsed.last_review ? new Date(String(parsed.last_review)) : undefined,
  };

  let grade: Grade = Rating.Good;
  if (gradeInput === 1) grade = Rating.Again;
  else if (gradeInput === 2) grade = Rating.Hard;
  else if (gradeInput === 3) grade = Rating.Good;
  else if (gradeInput === 4) grade = Rating.Easy;

  const result = scheduler.next(restored, now, grade);
  const next = result.card;

  let due = next.due;
  let scheduledDays = next.scheduled_days;

  // Keep Again (grade 1) immediate for same-session retry; snap Hard/Good/Easy to evening reviewHour
  if (grade !== Rating.Again) {
    const targetDay = new Date(next.due.getTime());
    if (scheduledDays < 1) {
      targetDay.setTime(now.getTime());
      targetDay.setDate(targetDay.getDate() + 1);
      scheduledDays = 1;
    }
    due = snapToEveningHour(targetDay, reviewHour);
    next.due = due;
    next.scheduled_days = scheduledDays;
  }

  return {
    fsrsJson: JSON.stringify(next),
    stability: Number(next.stability.toFixed(2)),
    difficulty: Number(next.difficulty.toFixed(2)),
    reps: next.reps,
    lapses: next.lapses,
    dueAt: due.toISOString(),
    gradeLabel: GRADE_LABELS[grade] || '良好',
    scheduledDays,
  };
}
