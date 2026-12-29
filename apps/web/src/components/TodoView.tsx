import { useState } from 'react';
import { createTodo, deleteTodo, toggleTodo, transcribeVoice, updateTodo } from '../api';
import { useVoiceRecorder } from '../hooks/useVoiceRecorder';
import type { TodoItem, VoiceLang, VoiceMode } from '../types';
import { IconKeyboard, IconMic } from './Icons';
import { SwipeToDelete } from './SwipeToDelete';
import { VoiceOverlay } from './VoiceOverlay';

export function TodoView({
  todos,
  voiceMode,
  voiceLang,
  onChanged,
  onOpenAsset,
  onGoStream,
  onToast,
}: {
  todos: TodoItem[];
  voiceMode: VoiceMode;
  voiceLang: VoiceLang;
  onChanged: () => Promise<void>;
  onOpenAsset: (assetId: string) => void;
  onGoStream: () => void;
  onToast: (msg: string) => void;
}) {
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);
  const [isVoiceMode, setIsVoiceMode] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [editTitle, setEditTitle] = useState('');

  const saveEdit = async (id: string) => {
    const clean = editTitle.trim();
    if (!clean) return;
    try {
      await updateTodo(id, { title: clean });
      setEditingId('');
      setEditTitle('');
      onToast('已更新待办');
      await onChanged();
    } catch (err) {
      onToast(`更新失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteTodo(id);
      onToast('已删除待办');
      await onChanged();
    } catch (err) {
      onToast(`删除失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const addManual = async (title: string) => {
    const clean = title.trim();
    if (!clean) return;
    setAdding(true);
    try {
      await createTodo({ title: clean, sourceKind: 'user', kind: 'task' });
      setText('');
      onToast('已添加待办（👤 自己记）');
      await onChanged();
    } finally {
      setAdding(false);
    }
  };

  const voice = useVoiceRecorder({
    voiceMode,
    voiceLang,
    onToast,
    onComplete: async (res) => {
      try {
        const tr = await transcribeVoice(res.blob, res.mimeType, res.durationMs);
        const content = (tr.text || res.liveTranscript || '').trim();
        if (content) {
          await addManual(content);
        } else {
          onToast('未识别出文字，请手动输入或配置语音 API');
        }
      } catch (err) {
        onToast(`语音识别失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });

  const pending = todos.filter((t) => !t.done);
  const completed = todos.filter((t) => t.done);

  const handleToggle = async (item: TodoItem) => {
    if (item.kind === 'decision' && !item.done) {
      onGoStream();
      return;
    }
    await toggleTodo(item.id, !item.done);
    await onChanged();
  };

  const sourceLabel = (s: string) => {
    if (s === 'user') return { txt: '👤 自己记', cls: 'src-user' };
    if (s === 'pc') return { txt: '🖥 电脑回流', cls: 'src-pc' };
    return { txt: '✨ AI 提炼', cls: 'src-ai' };
  };

  return (
    <div className="todo-shell">
      <VoiceOverlay
        isRecording={voice.isRecording}
        isCancelling={voice.isCancelling}
        durationMs={voice.durationMs}
        levels={voice.levels}
        liveTranscript={voice.liveTranscript}
      />

      <div className="panel-scroll todo-scroll">
        <div className="todo-section-title">
          待处理（{pending.length}）<span className="swipe-hint">← 左滑条目可删除</span>
        </div>

        {pending.length === 0 ? (
          <div className="empty-inline">暂无待办。在底部直接打字或按住 🎤 单手速记。</div>
        ) : (
          <div className="todo-list">
            {pending.map((t) => {
              const src = sourceLabel(t.sourceKind);
              const isEditing = editingId === t.id;
              return (
                <SwipeToDelete key={t.id} disabled={isEditing} onDelete={() => handleDelete(t.id)}>
                  <div className={`todo-row ${t.kind === 'decision' ? 'decision' : ''}`}>
                    <input type="checkbox" checked={t.done} onChange={() => void handleToggle(t)} />
                    <div className="todo-main">
                      {isEditing ? (
                        <div className="todo-edit-row">
                          <input
                            className="edit-input"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void saveEdit(t.id);
                              if (e.key === 'Escape') {
                                setEditingId('');
                                setEditTitle('');
                              }
                            }}
                            autoFocus
                          />
                          <button type="button" className="send-btn sm" onClick={() => void saveEdit(t.id)}>
                            保存
                          </button>
                          <button type="button" className="act-btn" onClick={() => setEditingId('')}>
                            取消
                          </button>
                        </div>
                      ) : (
                        <div className="todo-title-row">
                          <span className={`src-tag ${src.cls}`}>{src.txt}</span>
                          <span className="todo-title">{t.title}</span>
                        </div>
                      )}
                      {!isEditing && (
                        <div className="todo-actions">
                          {t.kind === 'decision' && (
                            <button type="button" className="link-btn violet" onClick={onGoStream}>
                              去记录流拍板 →
                            </button>
                          )}
                          {t.assetId && (
                            <button type="button" className="link-btn" onClick={() => onOpenAsset(t.assetId!)}>
                              查看卡片
                            </button>
                          )}
                          <button
                            type="button"
                            className="link-btn"
                            onClick={() => {
                              setEditingId(t.id);
                              setEditTitle(t.title);
                            }}
                          >
                            编辑
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </SwipeToDelete>
              );
            })}
          </div>
        )}

        {completed.length > 0 && (
          <>
            <div className="todo-section-title" style={{ marginTop: 18 }}>已完成（{completed.length}）</div>
            <div className="todo-list">
              {completed.map((t) => {
                const src = sourceLabel(t.sourceKind);
                return (
                  <SwipeToDelete key={t.id} onDelete={() => handleDelete(t.id)}>
                    <div className="todo-row done">
                      <input type="checkbox" checked={t.done} onChange={() => void handleToggle(t)} />
                      <div className="todo-main">
                        <div className="todo-title-row">
                          <span className={`src-tag ${src.cls}`}>{src.txt}</span>
                          <span className="todo-title">{t.title}</span>
                        </div>
                      </div>
                    </div>
                  </SwipeToDelete>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Bottom one-handed composer bar for Todos */}
      <div className="todo-bottom-bar">
        <button
          type="button"
          className={`icon-btn ghost-ico ${isVoiceMode ? 'active' : ''}`}
          title={isVoiceMode ? '切换键盘输入' : '切换按住说话'}
          onClick={() => setIsVoiceMode((v) => !v)}
        >
          {isVoiceMode ? <IconKeyboard size={19} /> : <IconMic size={19} />}
        </button>

        {isVoiceMode ? (
          <button
            type="button"
            className={`hold-talk-btn ${voice.isRecording ? (voice.isCancelling ? 'cancel' : 'recording') : ''}`}
            onPointerDown={(e) => {
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              void voice.startRecording(e.clientY);
            }}
            onPointerMove={(e) => {
              if (!voice.isRecording) return;
              voice.moveRecording(e.clientY);
            }}
            onPointerUp={(e) => {
              e.preventDefault();
              voice.stopRecording();
            }}
            onPointerCancel={() => voice.cancelRecording()}
            onContextMenu={(e) => e.preventDefault()}
          >
            {voice.isRecording
              ? voice.isCancelling
                ? '松开 取消添加'
                : '松开 添加待办'
              : '按住 说话速记待办'}
          </button>
        ) : (
          <form
            className="todo-bottom-form"
            onSubmit={(e) => {
              e.preventDefault();
              void addManual(text);
            }}
          >
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="记一条待办或灵感…"
              autoComplete="off"
            />
            <button type="submit" className="send-btn" disabled={adding || !text.trim()}>
              添加
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
