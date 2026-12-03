import React, { useEffect, useMemo, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { getApiErrorMessage, getDifficultyMeta } from '../../utils/ptitHelper';
import { parseQuestionsFromText, SAMPLE_QUESTION_TEMPLATE } from '../../utils/questionParser';

export default function QuestionBulkImportModal({
  isOpen = true,
  subjects = [],
  defaultSubjectId = '',
  onClose,
  onSuccess,
}) {
  const [subjectId, setSubjectId] = useState(String(defaultSubjectId || subjects[0]?.id || ''));
  const [rawText, setRawText] = useState('');
  const [skipInvalid, setSkipInvalid] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setSubjectId(String(defaultSubjectId || subjects[0]?.id || ''));
      setError('');
      setSubmitting(false);
    }
  }, [isOpen, defaultSubjectId, subjects]);

  const parsed = useMemo(() => parseQuestionsFromText(rawText), [rawText]);

  if (isOpen === false) return null;

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      setRawText(content);
      setError('');
    } catch {
      setError('Không thể đọc nội dung tệp văn bản đã chọn.');
    }
    e.target.value = '';
  };

  const handleImport = async () => {
    if (!subjectId) {
      setError('Vui lòng chọn môn học trước khi import.');
      return;
    }
    if (parsed.summary.total === 0) {
      setError('Vui lòng dán hoặc tải lên danh sách câu hỏi cần bóc tách.');
      return;
    }
    if (parsed.summary.valid === 0) {
      setError('Không có câu hỏi hợp lệ nào để lưu vào hệ thống.');
      return;
    }
    if (parsed.summary.invalid > 0 && !skipInvalid) {
      setError(
        `Có ${parsed.summary.invalid} câu hỏi chưa đạt chuẩn. Hãy chỉnh sửa lại văn bản hoặc bật tùy chọn "Bỏ qua câu lỗi".`
      );
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const res = await axiosClient.post('/questions/import', {
        subject_id: Number(subjectId),
        questions: parsed.validQuestions,
        skip_invalid: skipInvalid,
      });
      onSuccess?.(res.data);
      setRawText('');
      onClose?.();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Import câu hỏi thất bại.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="admin-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-import-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose?.();
      }}
    >
      <div className="admin-modal admin-modal--xl">
        <div className="admin-modal__header">
          <div>
            <div className="admin-modal__eyebrow">Bóc tách câu hỏi tự động (Question Parser)</div>
            <h2 id="bulk-import-modal-title" className="admin-modal__title">
              Nhập nhanh câu hỏi từ văn bản / tệp .txt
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

        <div className="admin-modal__body">
          <div className="admin-toolbar">
            <div className="admin-toolbar__filters">
              <select
                className="admin-select admin-select--auto"
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                aria-label="Chọn môn học import"
              >
                <option value="">-- Chọn môn học --</option>
                {subjects.map((subj) => (
                  <option key={subj.id} value={subj.id}>
                    {subj.code} — {subj.name}
                  </option>
                ))}
              </select>

              <label className="admin-btn admin-btn--secondary admin-btn--sm">
                Tải tệp (.txt / .md)
                <input
                  type="file"
                  accept=".txt,.md,.csv"
                  hidden
                  onChange={handleFileUpload}
                />
              </label>

              <button
                type="button"
                className="admin-btn admin-btn--ghost admin-btn--sm"
                onClick={() => {
                  setRawText(SAMPLE_QUESTION_TEMPLATE);
                  setError('');
                }}
              >
                Chèn mẫu chuẩn
              </button>
            </div>

            <div className="qb-stats-strip" style={{ marginBottom: 0 }}>
              <span className="ptit-chip">Tổng: {parsed.summary.total}</span>
              <span className="ptit-chip ptit-chip--easy">Hợp lệ: {parsed.summary.valid}</span>
              {parsed.summary.invalid > 0 && (
                <span className="ptit-chip ptit-chip--hard">Lỗi: {parsed.summary.invalid}</span>
              )}
            </div>
          </div>

          <div className="qb-import-split">
            <div className="admin-field" style={{ marginBottom: 0 }}>
              <label className="admin-field__label" htmlFor="bulk-raw-textarea">
                Văn bản thô (hỗ trợ Câu 1:, A/B/C/D, *A., Đáp án:, Giải thích:, [Dễ]/[Khó])
              </label>
              <textarea
                id="bulk-raw-textarea"
                className="admin-textarea qb-code-textarea"
                value={rawText}
                onChange={(e) => {
                  setRawText(e.target.value);
                  if (error) setError('');
                }}
                placeholder="Dán danh sách câu hỏi trắc nghiệm vào đây..."
              />
            </div>

            <div>
              <div className="admin-field__label" style={{ marginBottom: 6 }}>
                Xem trước kết quả bóc tách ({parsed.summary.total} câu)
              </div>
              {parsed.questions.length === 0 ? (
                <div className="admin-empty-box" style={{ border: '1px dashed #cbd5e1', borderRadius: 8 }}>
                  Kết quả phân tích câu hỏi sẽ hiển thị trực tiếp tại đây.
                </div>
              ) : (
                <div className="qb-preview-list">
                  {parsed.questions.map((q, idx) => {
                    const diffMeta = getDifficultyMeta(q.difficulty);
                    return (
                      <div
                        key={idx}
                        className={`qb-preview-item ${q.isValid ? '' : 'qb-preview-item--invalid'}`}
                      >
                        <div className="qb-card__header" style={{ marginBottom: 6 }}>
                          <div className="qb-card__badges">
                            <strong>Câu {idx + 1}</strong>
                            <span className={diffMeta.badgeClass}>{diffMeta.label}</span>
                            {q.correct_answer && (
                              <span className="ptit-chip ptit-chip--easy">
                                Đáp án: {q.correct_answer}
                              </span>
                            )}
                          </div>
                        </div>
                        <div style={{ marginBottom: 6, fontWeight: 600 }}>{q.content || '(Trống)'}</div>
                        <div style={{ fontSize: '0.8rem', color: '#475569' }}>
                          <div>A. {q.option_a || '—'}</div>
                          <div>B. {q.option_b || '—'}</div>
                          <div>C. {q.option_c || '—'}</div>
                          <div>D. {q.option_d || '—'}</div>
                        </div>
                        {!q.isValid && (
                          <div className="text-danger" style={{ marginTop: 6, fontSize: '0.78rem' }}>
                            Lỗi: {q.errors.join(' · ')}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {parsed.summary.invalid > 0 && (
            <div style={{ marginTop: 12 }}>
              <label className="admin-toggle">
                <input
                  type="checkbox"
                  checked={skipInvalid}
                  onChange={(e) => setSkipInvalid(e.target.checked)}
                />
                <span>Bỏ qua {parsed.summary.invalid} câu bị lỗi và chỉ lưu {parsed.summary.valid} câu hợp lệ</span>
              </label>
            </div>
          )}

          {error && (
            <div className="admin-alert admin-alert--danger" style={{ marginTop: 12 }}>
              {error}
            </div>
          )}
        </div>

        <div className="admin-modal__footer">
          <button
            type="button"
            className="admin-btn admin-btn--secondary"
            onClick={onClose}
            disabled={submitting}
          >
            Đóng
          </button>
          <button
            type="button"
            className="admin-btn admin-btn--primary"
            onClick={handleImport}
            disabled={submitting || parsed.summary.valid === 0}
          >
            {submitting
              ? 'Đang import...'
              : `Import ${parsed.summary.valid} câu hỏi vào ngân hàng`}
          </button>
        </div>
      </div>
    </div>
  );
}