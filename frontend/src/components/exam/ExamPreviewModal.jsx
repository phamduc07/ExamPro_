import React, { useEffect, useMemo, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import {
  formatDateTime,
  formatDuration,
  formatScore,
  getApiErrorMessage,
  getDifficultyMeta,
  getExamStatus,
  getMajorGroupLabel,
  shuffleArray,
} from '../../utils/ptitHelper';

const OPTION_KEYS = ['A', 'B', 'C', 'D'];

export default function ExamPreviewModal({
  isOpen = true,
  examId = null,
  exam: initialExam = null,
  questions: initialQuestions = null,
  onClose,
  onEdit,
}) {
  const [exam, setExam] = useState(initialExam);
  const [questions, setQuestions] = useState(initialQuestions || []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showAnswers, setShowAnswers] = useState(true);
  const [simulateShuffle, setSimulateShuffle] = useState(false);
  const [shuffleSeed, setShuffleSeed] = useState(0);

  useEffect(() => {
    setExam(initialExam);
    if (Array.isArray(initialQuestions)) {
      setQuestions(initialQuestions);
    }
  }, [initialExam, initialQuestions]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const targetId = examId || initialExam?.id;
    if (!targetId || (Array.isArray(initialQuestions) && initialQuestions.length > 0)) {
      return undefined;
    }

    let cancelled = false;
    const fetchExamDetail = async () => {
      setLoading(true);
      setError('');
      try {
        const res = await axiosClient.get(`/exams/${targetId}`);
        if (cancelled) return;
        const payload = res.data?.exam || res.data?.data || res.data;
        setExam(payload);
        setQuestions(payload?.questions || res.data?.questions || []);
      } catch (err) {
        if (!cancelled) {
          setError(getApiErrorMessage(err, 'Không thể tải chi tiết đề thi để xem trước.'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchExamDetail();
    return () => {
      cancelled = true;
    };
  }, [isOpen, examId, initialExam?.id, initialQuestions]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const renderedQuestions = useMemo(() => {
    void shuffleSeed;
    let list = questions.map((q) => ({
      ...q,
      _options: [
        { key: 'A', text: q.option_a },
        { key: 'B', text: q.option_b },
        { key: 'C', text: q.option_c },
        { key: 'D', text: q.option_d },
      ],
    }));

    if (simulateShuffle) {
      if (exam?.shuffle_questions) {
        list = shuffleArray(list);
      }
      if (exam?.shuffle_options) {
        list = list.map((q) => {
          const shuffledOpts = shuffleArray(q._options);
          return {
            ...q,
            _options: shuffledOpts.map((opt, idx) => ({
              ...opt,
              displayKey: OPTION_KEYS[idx],
            })),
          };
        });
      }
    }

    return list;
  }, [questions, simulateShuffle, shuffleSeed, exam?.shuffle_questions, exam?.shuffle_options]);

  const difficultyStats = useMemo(() => {
    const counts = { EASY: 0, MEDIUM: 0, HARD: 0 };
    questions.forEach((q) => {
      const key = String(q.difficulty || 'MEDIUM').toUpperCase();
      if (counts[key] !== undefined) counts[key] += 1;
    });
    return counts;
  }, [questions]);

  if (isOpen === false) return null;

  const statusInfo = getExamStatus(exam);

  return (
    <div
      className="admin-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="exam-preview-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="admin-modal admin-modal--xl">
        <div className="admin-modal__header">
          <div>
            <div className="admin-modal__eyebrow">Xem trước cấu trúc đề thi</div>
            <h2 id="exam-preview-modal-title" className="admin-modal__title">
              {exam?.title || 'Đang tải thông tin đề thi...'}
            </h2>
          </div>
          <button
            type="button"
            className="admin-modal__close"
            onClick={onClose}
            aria-label="Đóng hộp thoại"
          >
            ✕
          </button>
        </div>

        <div className="admin-modal__body">
          {loading && (
            <div className="admin-state-box">
              <span className="admin-spinner" />
              <span>Đang tải nội dung đề thi...</span>
            </div>
          )}

          {!loading && error && (
            <div className="admin-alert admin-alert--danger">{error}</div>
          )}

          {!loading && !error && exam && (
            <>
              <div className="exam-preview-meta">
                <div className="exam-preview-meta__grid">
                  <div className="exam-preview-meta__item">
                    <span className="exam-preview-meta__label">Môn học</span>
                    <strong>
                      {exam.subject_code ? `${exam.subject_code} — ` : ''}
                      {exam.subject_name || 'Chưa xác định'}
                    </strong>
                  </div>
                  <div className="exam-preview-meta__item">
                    <span className="exam-preview-meta__label">Trạng thái</span>
                    <span className={statusInfo.badgeClass}>{statusInfo.label}</span>
                  </div>
                  <div className="exam-preview-meta__item">
                    <span className="exam-preview-meta__label">Thời lượng / Điểm đạt</span>
                    <strong>
                      {formatDuration(exam.duration_minutes)} · Đạt ≥ {formatScore(exam.pass_score)}
                    </strong>
                  </div>
                  <div className="exam-preview-meta__item">
                    <span className="exam-preview-meta__label">Khối ngành áp dụng</span>
                    <strong>{getMajorGroupLabel(exam.major_group)}</strong>
                  </div>
                  {(exam.exam_session || exam.exam_shift) && (
                    <div className="exam-preview-meta__item">
                      <span className="exam-preview-meta__label">Kỳ thi / Ca thi</span>
                      <strong>
                        {[exam.exam_session, exam.exam_shift].filter(Boolean).join(' — ')}
                      </strong>
                    </div>
                  )}
                  <div className="exam-preview-meta__item">
                    <span className="exam-preview-meta__label">Khung giờ mở — đóng</span>
                    <strong>
                      {exam.open_at || exam.close_at
                        ? `${formatDateTime(exam.open_at)} → ${formatDateTime(exam.close_at)}`
                        : 'Mở tự do'}
                    </strong>
                  </div>
                </div>

                <div className="exam-preview-flags">
                  <span className="ptit-chip">Tổng: {questions.length} câu</span>
                  <span className="ptit-chip ptit-chip--easy">Dễ: {difficultyStats.EASY}</span>
                  <span className="ptit-chip ptit-chip--medium">TB: {difficultyStats.MEDIUM}</span>
                  <span className="ptit-chip ptit-chip--hard">Khó: {difficultyStats.HARD}</span>
                  {Boolean(exam.shuffle_questions) && (
                    <span className="ptit-chip ptit-chip--info">Trộn câu hỏi</span>
                  )}
                  {Boolean(exam.shuffle_options) && (
                    <span className="ptit-chip ptit-chip--info">Trộn đáp án</span>
                  )}
                  {Boolean(exam.anti_cheat) && (
                    <span className="ptit-chip ptit-chip--warn">
                      Chống gian lận (tối đa {exam.max_tab_switches ?? '∞'} lần chuyển tab)
                    </span>
                  )}
                </div>

                {exam.description && (
                  <p className="exam-preview-desc">{exam.description}</p>
                )}
              </div>

              <div className="exam-preview-toolbar">
                <label className="admin-toggle">
                  <input
                    type="checkbox"
                    checked={showAnswers}
                    onChange={(e) => setShowAnswers(e.target.checked)}
                  />
                  <span>Hiển thị đáp án đúng &amp; giải thích</span>
                </label>

                {(Boolean(exam.shuffle_questions) || Boolean(exam.shuffle_options)) && (
                  <div className="exam-preview-toolbar__actions">
                    <label className="admin-toggle">
                      <input
                        type="checkbox"
                        checked={simulateShuffle}
                        onChange={(e) => setSimulateShuffle(e.target.checked)}
                      />
                      <span>Mô phỏng trộn đề thí sinh</span>
                    </label>
                    {simulateShuffle && (
                      <button
                        type="button"
                        className="admin-btn admin-btn--ghost admin-btn--sm"
                        onClick={() => setShuffleSeed((s) => s + 1)}
                      >
                        Trộn lại
                      </button>
                    )}
                  </div>
                )}
              </div>

              {renderedQuestions.length === 0 ? (
                <div className="admin-empty-box">
                  Đề thi này chưa có câu hỏi nào.
                </div>
              ) : (
                <div className="exam-preview-questions">
                  {renderedQuestions.map((q, index) => {
                    const diffMeta = getDifficultyMeta(q.difficulty);
                    return (
                      <article key={q.id || index} className="preview-question-card">
                        <div className="preview-question-card__head">
                          <span className="preview-question-card__num">Câu {index + 1}</span>
                          <span className={diffMeta.badgeClass}>{diffMeta.label}</span>
                        </div>

                        <div className="preview-question-card__content">{q.content}</div>

                        <div className="preview-question-card__options">
                          {q._options.map((opt, optIdx) => {
                            const displayLabel = opt.displayKey || opt.key;
                            const isCorrect =
                              showAnswers &&
                              String(q.correct_answer || '').toUpperCase() === opt.key;
                            return (
                              <div
                                key={`${opt.key}-${optIdx}`}
                                className={`preview-option ${
                                  isCorrect ? 'preview-option--correct' : ''
                                }`}
                              >
                                <span className="preview-option__letter">{displayLabel}.</span>
                                <span className="preview-option__text">{opt.text}</span>
                                {isCorrect && (
                                  <span className="preview-option__tag">Đáp án đúng</span>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {showAnswers && q.explanation && (
                          <div className="preview-question-card__explain">
                            <strong>Giải thích:</strong> {q.explanation}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        <div className="admin-modal__footer">
          {typeof onEdit === 'function' && exam && !Number(exam.submission_count) && (
            <button
              type="button"
              className="admin-btn admin-btn--secondary"
              onClick={() => onEdit(exam)}
            >
              Chỉnh sửa đề thi
            </button>
          )}
          <button type="button" className="admin-btn admin-btn--primary" onClick={onClose}>
            Đóng xem trước
          </button>
        </div>
      </div>
    </div>
  );
}