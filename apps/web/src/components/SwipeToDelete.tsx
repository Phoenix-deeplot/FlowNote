import { useEffect, useRef, useState, type ReactNode } from 'react';

const MAX_REVEAL = 84;
const OPEN_THRESHOLD = 38;

function shouldIgnoreSwipeStart(target: EventTarget | null, forMouse: boolean): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('input, textarea, select, [contenteditable="true"]')) return true;
  if (forMouse && target.closest('button, a')) return true;
  const hScroller = target.closest('.md-table-wrap, .md-code-block.scroll') as HTMLElement | null;
  if (hScroller && hScroller.scrollWidth > hScroller.clientWidth + 2) return true;
  return false;
}

export function SwipeToDelete({
  onDelete,
  disabled = false,
  deleteLabel = '删除',
  children,
}: {
  onDelete: () => void | Promise<void>;
  disabled?: boolean;
  deleteLabel?: string;
  children: ReactNode;
}) {
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);

  const contentRef = useRef<HTMLDivElement | null>(null);
  const offsetRef = useRef(0);
  const disabledRef = useRef(disabled);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const startOffsetRef = useRef(0);
  const lockRef = useRef<'none' | 'h' | 'v'>('none');
  const movedRef = useRef(false);

  useEffect(() => {
    disabledRef.current = disabled;
    if (disabled && offsetRef.current !== 0) {
      offsetRef.current = 0;
      setOffsetX(0);
      setDragging(false);
      lockRef.current = 'none';
    }
  }, [disabled]);

  const setOffset = (val: number) => {
    offsetRef.current = val;
    setOffsetX(val);
  };

  const reset = () => {
    setDragging(false);
    setOffset(0);
    lockRef.current = 'none';
  };

  const handleStart = (clientX: number, clientY: number) => {
    if (disabledRef.current) return;
    startXRef.current = clientX;
    startYRef.current = clientY;
    startOffsetRef.current = offsetRef.current;
    lockRef.current = 'none';
    movedRef.current = false;
  };

  const handleMove = (clientX: number, clientY: number, preventDefault?: () => void) => {
    if (disabledRef.current) return;
    const dx = clientX - startXRef.current;
    const dy = clientY - startYRef.current;

    if (lockRef.current === 'none') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.15) {
        lockRef.current = 'h';
        setDragging(true);
        try {
          window.getSelection()?.removeAllRanges();
        } catch {
          // ignore
        }
      } else {
        lockRef.current = 'v';
        return;
      }
    }

    if (lockRef.current !== 'h') return;
    if (preventDefault) preventDefault();
    movedRef.current = true;
    const next = Math.max(-MAX_REVEAL, Math.min(0, startOffsetRef.current + dx));
    setOffset(next);
  };

  const handleEnd = () => {
    if (disabledRef.current) return;
    if (lockRef.current === 'h') {
      setDragging(false);
      setOffset(offsetRef.current <= -OPEN_THRESHOLD ? -MAX_REVEAL : 0);
    }
    lockRef.current = 'none';
  };

  // Native non-passive touch listeners so horizontal swipe reliably wins over scroll/selection on expanded cards
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;

    let activeTouch = false;
    const onTouchStart = (e: TouchEvent) => {
      if (disabledRef.current || e.touches.length !== 1) return;
      if (shouldIgnoreSwipeStart(e.target, false)) {
        activeTouch = false;
        return;
      }
      activeTouch = true;
      const t = e.touches[0];
      handleStart(t.clientX, t.clientY);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!activeTouch || e.touches.length !== 1) return;
      const t = e.touches[0];
      handleMove(t.clientX, t.clientY, () => {
        if (e.cancelable) e.preventDefault();
      });
    };
    const onTouchEnd = () => {
      if (!activeTouch) return;
      activeTouch = false;
      handleEnd();
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, []);

  const handleContentClickCapture = (e: React.MouseEvent) => {
    if (movedRef.current) {
      e.preventDefault();
      e.stopPropagation();
      movedRef.current = false;
      return;
    }
    if (offsetRef.current < -4) {
      e.preventDefault();
      e.stopPropagation();
      setOffset(0);
    }
  };

  const handleDeleteClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    reset();
    void onDelete();
  };

  return (
    <div className="swipe-wrap">
      {!disabled && (
        <div className="swipe-actions" aria-hidden={offsetX >= -4}>
          <button type="button" className="swipe-del-btn" onClick={handleDeleteClick}>
            <span className="swipe-del-inner">
              <span>🗑</span>
              <span>{deleteLabel}</span>
            </span>
          </button>
        </div>
      )}
      <div
        ref={contentRef}
        className={`swipe-content ${dragging ? 'dragging' : ''}`}
        style={{ transform: offsetX ? `translate3d(${offsetX}px, 0, 0)` : undefined }}
        onMouseDown={(e) => {
          if (e.button !== 0 || disabledRef.current) return;
          if (shouldIgnoreSwipeStart(e.target, true)) return;
          handleStart(e.clientX, e.clientY);
          const onMove = (me: MouseEvent) =>
            handleMove(me.clientX, me.clientY, () => me.preventDefault());
          const onUp = () => {
            handleEnd();
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
          };
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', onUp);
        }}
        onClickCapture={handleContentClickCapture}
      >
        {children}
      </div>
    </div>
  );
}
