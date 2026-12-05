import React, { useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { formatSeconds, getApiErrorMessage } from '../../utils/ptitHelper';

const PRESET_SUSPEND_REASONS = [
  'Chuyển tab / rời khỏi màn hình thi vượt quá số lần cho phép',
  'Phát hiện sử dụng tài liệu hoặc thiết bị hỗ trợ trái phép',
  'Mở công cụ kiểm tra trình duyệt (DevTools) trong lúc làm bài',
  'Vi phạm nội quy phòng thi trực tuyến PTIT',
];

export default function SuspendExamModal({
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

  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setReason(target.suspend_reason || '');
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
  const tabSwitches = Number(target.tab_switch_count ?? target.tabSwitchCount ?? 0);
  const unfocusedSecs = Number(target.unfocused_seconds ?? target.unfocusedSeconds ?? 0);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setError('Vui lòng nhập hoặc chọn lý do đình chỉ bài thi.');
      return;
    }
    if (trimmedReason.length > 255) {
      setError('Lý do đình chỉ tối đa 255 ký tự.');
      return;
    }

    const payload = {
      exam_id: resolvedExamId,
      user_id: resolvedUserId,
      student_id: resolvedUserId,
      attempt_id: resolvedAttemptId,
      submission_id: resolvedSubmissionId,
      reason: trimmedReason,
    };

    setSubmitting(true);
    setError('');
    try {
      if (typeof onConfirm === 'function') {
        await onConfirm(payload);
      } else {
        const endpoint = resolvedExamId
          ? `/exams/${resolvedExamId}/suspend`
          : `/attempts/${resolvedAttemptId}/suspend`;
        const res = await axiosClient.post(endpoint, payload);
        onSuccess?.(res.data);
      }
      onClose?.();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Không thể đình chỉ bài thi của thí sinh.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="admin-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="suspend-exam-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose?.();
      }}
    >
      <div className="admin-modal admin-modal--md">
        <div className="admin-modal__header admin-modal__header--danger">
          <div>
            <div className="admin-modal__eyebrow">Xử lý vi phạm quy chế thi</div>
            <h2 id="suspend-exam-modal-title" className="admin-modal__title">
              Đình chỉ bài thi thí sinh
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
            <div className="proctor-student-card proctor-student-card--danger">
              <div className="proctor-student-card__main">
                <strong>{studentName}</strong>
                <span className="ptit-mono">{studentCode}</span>
              </div>
              <div className="proctor-student-card__metrics">
                <span>Chuyển tab: <strong>{tabSwitches} lần</strong></span>
                <span>Rời màn hình: <strong>{formatSeconds(unfocusedSecs)}</strong></span>
              </div>
            </div>

            {exam?.title && (
              <p className="admin-modal__context">
                Đề thi: <strong>{exam.title}</strong>
              </p>
            )}

            <div className="admin-field">
              <label className="admin-field__label">Chọn nhanh lý do phổ biến</label>
              <div className="reason-chip-list">
                {PRESET_SUSPEND_REASONS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`reason-chip ${reason === preset ? 'reason-chip--active' : ''}`}
                    onClick={() => {
                      setReason(preset);
                      setError('');
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="admin-field">
              <label htmlFor="suspend-reason-input" className="admin-field__label">
                Lý do đình chỉ <span className="text-danger">*</span>
              </label>
              <textarea
                id="suspend-reason-input"
                className="admin-textarea"
                rows={3}
                maxLength={255}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  if (error) setError('');
                }}
                placeholder="Nhập cụ thể hành vi vi phạm để lưu vào biên bản và hiển thị cho thí sinh..."
                required
              />
              <div className="admin-field__hint">{reason.length}/255 ký tự</div>
            </div>

            <div className="admin-alert admin-alert--warning">
              Thao tác này sẽ khóa quyền làm bài/nộp bài của thí sinh ngay lập tức và ghi nhận vào nhật ký giám sát.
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
              Hủy bỏ
            </button>
            <button
              type="submit"
              className="admin-btn admin-btn--danger"
              disabled={submitting}
            >
              {submitting ? 'Đang xử lý...' : 'Xác nhận đình chỉ'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}