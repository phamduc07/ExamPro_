import React, { useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { getApiErrorMessage } from '../../utils/ptitHelper';

const EMPTY_FORM = {
  subject_id: '',
  content: '',
  option_a: '',
  option_b: '',
  option_c: '',
  option_d: '',
  correct_answer: 'A',
  difficulty: 'MEDIUM',
  explanation: '',
};

export default function QuestionFormModal({
  isOpen = true,
  question = null,
  subjects = [],
  defaultSubjectId = '',
  onClose,
  onSuccess,
}) {
  const isEditing = Boolean(question?.id);
  const [form, setForm] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    if (question) {
      setForm({
        subject_id: String(question.subject_id || defaultSubjectId || subjects[0]?.id || ''),
        content: question.content || '',
        option_a: question.option_a || '',
        option_b: question.option_b || '',
        option_c: question.option_c || '',
        option_d: question.option_d || '',
        correct_answer: String(question.correct_answer || 'A').toUpperCase(),
        difficulty: String(question.difficulty || 'MEDIUM').toUpperCase(),
        explanation: question.explanation || '',
      });
    } else {
      setForm({
        ...EMPTY_FORM,
        subject_id: String(defaultSubjectId || subjects[0]?.id || ''),
      });
    }
    setError('');
    setSubmitting(false);
  }, [isOpen, question, defaultSubjectId, subjects]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !submitting) onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, submitting, onClose]);

  if (isOpen === false) return null;

  const updateField = (field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (error) setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.subject_id) {
      setError('Vui lòng chọn môn học.');
      return;
    }
    if (!form.content.trim()) {
      setError('Nội dung câu hỏi không được để trống.');
      return;
    }
    if (
      !form.option_a.trim() ||
      !form.option_b.trim() ||
      !form.option_c.trim() ||
      !form.option_d.trim()
    ) {
      setError('Vui lòng nhập đầy đủ cả 4 phương án A, B, C, D.');
      return;
    }

    const payload = {
      ...form,
      subject_id: Number(form.subject_id),
      content: form.content.trim(),
      option_a: form.option_a.trim(),
      option_b: form.option_b.trim(),
      option_c: form.option_c.trim(),
      option_d: form.option_d.trim(),
      explanation: form.explanation.trim(),
    };

    setSubmitting(true);
    setError('');
    try {
      const res = isEditing
        ? await axiosClient.put(`/questions/${question.id}`, payload)
        : await axiosClient.post('/questions', payload);
      onSuccess?.(res.data?.question || res.data?.data || res.data);
      onClose?.();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Không thể lưu câu hỏi.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="admin-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="question-form-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose?.();
      }}
    >
      <div className="admin-modal admin-modal--lg">
        <div className="admin-modal__header">
          <div>
            <div className="admin-modal__eyebrow">Ngân hàng câu hỏi PTIT</div>
            <h2 id="question-form-modal-title" className="admin-modal__title">
              {isEditing ? `Chỉnh sửa câu hỏi #${question.id}` : 'Thêm câu hỏi mới'}
            </h2>
          </div>
          <button
            type="button"
            className="admin-modal__close"
            onClick={onClose}
            disabled={submitting}
            aria-label="Đóng hộp thoại"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="admin-modal__body">
            <div className="admin-form-grid">
              <div className="admin-field">
                <label className="admin-field__label" htmlFor="q-subject">
                  Môn học <span className="text-danger">*</span>
                </label>
                <select
                  id="q-subject"
                  className="admin-select"
                  value={form.subject_id}
                  onChange={(e) => updateField('subject_id', e.target.value)}
                  required
                >
                  <option value="">-- Chọn môn học --</option>
                  {subjects.map((subj) => (
                    <option key={subj.id} value={subj.id}>
                      {subj.code} — {subj.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="admin-form-grid">
                <div className="admin-field">
                  <label className="admin-field__label" htmlFor="q-difficulty">
                    Mức độ
                  </label>
                  <select
                    id="q-difficulty"
                    className="admin-select"
                    value={form.difficulty}
                    onChange={(e) => updateField('difficulty', e.target.value)}
                  >
                    <option value="EASY">Dễ</option>
                    <option value="MEDIUM">Trung bình</option>
                    <option value="HARD">Khó</option>
                  </select>
                </div>

                <div className="admin-field">
                  <label className="admin-field__label" htmlFor="q-answer">
                    Đáp án đúng <span className="text-danger">*</span>
                  </label>
                  <select
                    id="q-answer"
                    className="admin-select"
                    value={form.correct_answer}
                    onChange={(e) => updateField('correct_answer', e.target.value)}
                  >
                    <option value="A">Phương án A</option>
                    <option value="B">Phương án B</option>
                    <option value="C">Phương án C</option>
                    <option value="D">Phương án D</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="admin-field">
              <label className="admin-field__label" htmlFor="q-content">
                Nội dung câu hỏi <span className="text-danger">*</span>
              </label>
              <textarea
                id="q-content"
                className="admin-textarea"
                rows={3}
                value={form.content}
                onChange={(e) => updateField('content', e.target.value)}
                placeholder="Nhập nội dung câu hỏi..."
                required
              />
            </div>

            <div className="admin-form-grid">
              {['a', 'b', 'c', 'd'].map((opt) => {
                const upper = opt.toUpperCase();
                return (
                  <div key={opt} className="admin-field">
                    <label className="admin-field__label" htmlFor={`q-opt-${opt}`}>
                      Phương án {upper} <span className="text-danger">*</span>
                    </label>
                    <textarea
                      id={`q-opt-${opt}`}
                      className="admin-textarea"
                      rows={2}
                      value={form[`option_${opt}`]}
                      onChange={(e) => updateField(`option_${opt}`, e.target.value)}
                      placeholder={`Nội dung đáp án ${upper}`}
                      required
                    />
                  </div>
                );
              })}
            </div>

            <div className="admin-field">
              <label className="admin-field__label" htmlFor="q-explanation">
                Giải thích đáp án (tùy chọn)
              </label>
              <textarea
                id="q-explanation"
                className="admin-textarea"
                rows={2}
                value={form.explanation}
                onChange={(e) => updateField('explanation', e.target.value)}
                placeholder="Giải thích lý do đáp án đúng để sinh viên xem lại sau khi nộp bài..."
              />
            </div>

            {error && <div className="admin-alert admin-alert--danger">{error}</div>}
          </div>

          <div className="admin-modal__footer">
            <button
              type="button"
              className="admin-btn admin-btn--secondary"
              onClick={onClose}
              disabled={submitting}
            >
              Hủy
            </button>
            <button type="submit" className="admin-btn admin-btn--primary" disabled={submitting}>
              {submitting ? 'Đang lưu...' : isEditing ? 'Cập nhật câu hỏi' : 'Lưu câu hỏi'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}