import React, { useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { formatDateTime, getApiErrorMessage } from '../../utils/ptitHelper';

const PRESET_REOPEN_REASONS = [
  'Thí sinh gặp sự cố rớt mạng hoặc mất kết nối đột ngột',
  'Sự cố kỹ thuật trình duyệt / thiết bị trong phòng thi',
  'Giảng viên duyệt gia hạn thêm thời gian làm bài',
  'Xác minh không có gian lận — gỡ trạng thái đình chỉ',
];

const EXTRA_TIME_OPTIONS = [0, 5, 10, 15, 30];

export default function ReopenAttemptModal({
  isOpen = true,
  examId = null,
  exam = null,
  student = null,
  participant = null,
  attempt = null,
  submission = null,
  onClose,
  onSuccess,
  onConfirm,
}) {
  const target = student || participant || attempt || submission || {};
  const resolvedExamId = examId || exam?.id || target.exam_id || target.examId;
  const resolvedUserId =
    target.user_id || target.userId || target.student_id || target.studentId || target.id;
  const resolvedAttemptId = target.attempt_id || target.attemptId || attempt?.id || null;
  const resolvedSubmissionId = target.submission_id || target.submissionId || submission?.id || null;

  const [mode, setMode] = useState('RESUME');
  const [extraMinutes, setExtraMinutes] = useState(10);
  const [resetViolations, setResetViolations] = useState(true);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setMode('RESUME');
      setExtraMinutes(10);
      setResetViolations(true);
      setReason('');
      setError('');
      setSubmitting(false);
    }
  }, [isOpen, resolvedUserId, resolvedAttemptId]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !submitting) onClose?.();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, submitting, onClose]);

  if (isOpen === false) return null;

  const studentName = target.full_name || target.fullName || target.name || 'Thí sinh';
  const studentCode = target.student_code || target.studentCode || target.email || '—';
  const isSuspended = Boolean(target.is_suspended);

  const handleSubmit = async (e) => {
    e.preventDefault();

    const payload = {
      exam_id: resolvedExamId,
      user_id: resolvedUserId,
      student_id: resolvedUserId,
      attempt_id: resolvedAttemptId,
      submission_id: resolvedSubmissionId,
      mode,
      extra_minutes: mode === 'RESUME' ? Math.max(0, Number(extraMinutes) || 0) : 0,
      reset_violations: resetViolations,
      clear_submission: mode !== 'UNSUSPEND_ONLY',
      reason: reason.trim(),
    };

    setSubmitting(true);
    setError('');
    try {
      if (typeof onConfirm === 'function') {
        await onConfirm(payload);
      } else {
        const endpoint = resolvedExamId
          ? `/exams/${resolvedExamId}/reopen-attempt`
          : `/attempts/${resolvedAttemptId}/reopen`;
        const res = await axiosClient.post(endpoint, payload);
        onSuccess?.(res.data);
      }
      onClose?.();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Không thể mở lại lượt thi cho thí sinh.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="admin-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reopen-attempt-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose?.();
      }}
    >
      <div className="admin-modal admin-modal--md">
        <div className="admin-modal__header admin-modal__header--info">
          <div>
            <div className="admin-modal__eyebrow">Hỗ trợ kỹ thuật &amp; khôi phục lượt thi</div>
            <h2 id="reopen-attempt-modal-title" className="admin-modal__title">
              Mở lại lượt thi cho thí sinh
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
            <div className="proctor-student-card">
              <div className="proctor-student-card__main">
                <strong>{studentName}</strong>
                <span className="ptit-mono">{studentCode}</span>
              </div>
              <div className="proctor-student-card__metrics">
                <span>
                  Trạng thái:{' '}
                  <strong className={isSuspended ? 'text-danger' : 'text-success'}>
                    {isSuspended ? 'Đang bị đình chỉ' : target.status || 'Hoàn thành / Gián đoạn'}
                  </strong>
                </span>
                {target.started_at && (
                  <span>Bắt đầu: {formatDateTime(target.started_at)}</span>
                )}
              </div>
              {isSuspended && target.suspend_reason && (
                <div className="proctor-student-card__reason">
                  Lý do đình chỉ trước đó: {target.suspend_reason}
                </div>
              )}
            </div>

            <div className="admin-field">
              <label className="admin-field__label">Hình thức mở lại</label>
              <div className="reopen-mode-list">
                <label className={`reopen-mode-card ${mode === 'RESUME' ? 'reopen-mode-card--active' : ''}`}>
                  <input
                    type="radio"
                    name="reopenMode"
                    value="RESUME"
                    checked={mode === 'RESUME'}
                    onChange={() => setMode('RESUME')}
                  />
                  <div>
                    <strong>Tiếp tục từ đáp án đã lưu nháp</strong>
                    <small>Phù hợp khi thí sinh bị rớt mạng, văng trình duyệt hoặc cần gia hạn.</small>
                  </div>
                </label>

                <label className={`reopen-mode-card ${mode === 'RESET' ? 'reopen-mode-card--active' : ''}`}>
                  <input
                    type="radio"
                    name="reopenMode"
                    value="RESET"
                    checked={mode === 'RESET'}
                    onChange={() => setMode('RESET')}
                  />
                  <div>
                    <strong>Mở lại lượt thi mới hoàn toàn</strong>
                    <small>Đặt lại đồng hồ làm bài đầy đủ và xóa bài làm dở trước đó.</small>
                  </div>
                </label>

                <label
                  className={`reopen-mode-card ${
                    mode === 'UNSUSPEND_ONLY' ? 'reopen-mode-card--active' : ''
                  }`}
                >
                  <input
                    type="radio"
                    name="reopenMode"
                    value="UNSUSPEND_ONLY"
                    checked={mode === 'UNSUSPEND_ONLY'}
                    onChange={() => setMode('UNSUSPEND_ONLY')}
                  />
                  <div>
                    <strong>Chỉ gỡ cờ đình chỉ trên kết quả</strong>
                    <small>Giữ nguyên bài đã nộp và xóa trạng thái vi phạm.</small>
                  </div>
                </label>
              </div>
            </div>

            {mode === 'RESUME' && (
              <div className="admin-field">
                <label className="admin-field__label">Gia hạn thêm thời gian (phút)</label>
                <div className="extra-time-bar">
                  {EXTRA_TIME_OPTIONS.map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      className={`extra-time-pill ${
                        Number(extraMinutes) === mins ? 'extra-time-pill--active' : ''
                      }`}
                      onClick={() => setExtraMinutes(mins)}
                    >
                      {mins === 0 ? 'Không thêm' : `+${mins} phút`}
                    </button>
                  ))}
                  <input
                    type="number"
                    min={0}
                    max={180}
                    className="admin-input admin-input--compact"
                    value={extraMinutes}
                    onChange={(e) => setExtraMinutes(Math.max(0, Number(e.target.value) || 0))}
                    aria-label="Số phút gia hạn"
                  />
                </div>
              </div>
            )}

            <div className="admin-field">
              <label className="admin-toggle">
                <input
                  type="checkbox"
                  checked={resetViolations}
                  onChange={(e) => setResetViolations(e.target.checked)}
                />
                <span>Đặt lại số lần chuyển tab / rời màn hình về 0</span>
              </label>
            </div>

            <div className="admin-field">
              <label className="admin-field__label">Ghi chú / Lý do mở lại (tùy chọn)</label>
              <div className="reason-chip-list">
                {PRESET_REOPEN_REASONS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`reason-chip ${reason === preset ? 'reason-chip--active' : ''}`}
                    onClick={() => setReason(preset)}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <input
                type="text"
                className="admin-input"
                maxLength={200}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="VD: Thí sinh mất mạng lúc đang làm câu 12..."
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
              Đóng
            </button>
            <button
              type="submit"
              className="admin-btn admin-btn--primary"
              disabled={submitting}
            >
              {submitting ? 'Đang mở lại...' : 'Xác nhận mở lại lượt thi'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}