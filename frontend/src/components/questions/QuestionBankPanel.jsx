import React, { useCallback, useEffect, useState } from 'react';
import axiosClient from '../../api/axiosClient';
import { getApiErrorMessage, getDifficultyMeta } from '../../utils/ptitHelper';
import QuestionFormModal from './QuestionFormModal';
import QuestionBulkImportModal from './QuestionBulkImportModal';

export default function QuestionBankPanel({ subjects: propSubjects = null }) {
  const [subjects, setSubjects] = useState(propSubjects || []);
  const [questions, setQuestions] = useState([]);
  const [stats, setStats] = useState({ total: 0, easy: 0, medium: 0, hard: 0 });
  const [pagination, setPagination] = useState({ total: 0, page: 1, limit: 15, totalPages: 1 });

  const [subjectFilter, setSubjectFilter] = useState('');
  const [difficultyFilter, setDifficultyFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState({ type: '', message: '' });

  const [formOpen, setFormOpen] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState(null);
  const [importOpen, setImportOpen] = useState(false);

  useEffect(() => {
    if (Array.isArray(propSubjects) && propSubjects.length > 0) {
      setSubjects(propSubjects);
      return;
    }
    const fetchSubjects = async () => {
      try {
        const res = await axiosClient.get('/subjects');
        setSubjects(res.data?.subjects || res.data?.data || []);
      } catch {
        // Non-fatal; filter dropdown stays empty
      }
    };
    fetchSubjects();
  }, [propSubjects]);

  const fetchQuestions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axiosClient.get('/questions', {
        params: {
          subject_id: subjectFilter || undefined,
          difficulty: difficultyFilter !== 'ALL' ? difficultyFilter : undefined,
          search: searchTerm.trim() || undefined,
          page,
          limit: 15,
        },
      });
      setQuestions(res.data?.questions || res.data?.data || []);
      if (res.data?.stats) setStats(res.data.stats);
      if (res.data?.pagination) setPagination(res.data.pagination);
    } catch (err) {
      setFeedback({
        type: 'danger',
        message: getApiErrorMessage(err, 'Không thể tải danh sách câu hỏi.'),
      });
    } finally {
      setLoading(false);
    }
  }, [subjectFilter, difficultyFilter, searchTerm, page]);

  useEffect(() => {
    fetchQuestions();
  }, [fetchQuestions]);

  const handleDelete = async (q) => {
    if (q.is_locked) {
      setFeedback({
        type: 'warning',
        message: 'Câu hỏi đang thuộc đề thi nên không được phép xóa.',
      });
      return;
    }
    if (!window.confirm(`Bạn chắc chắn muốn xóa câu hỏi #${q.id}?`)) return;

    try {
      await axiosClient.delete(`/questions/${q.id}`);
      setFeedback({ type: 'success', message: `Đã xóa câu hỏi #${q.id}.` });
      fetchQuestions();
    } catch (err) {
      setFeedback({
        type: 'danger',
        message: getApiErrorMessage(err, 'Không thể xóa câu hỏi.'),
      });
    }
  };

  return (
    <section className="admin-card">
      <div className="admin-card__header">
        <div>
          <h3 className="admin-card__title">Ngân hàng câu hỏi trắc nghiệm</h3>
        </div>
        <div className="admin-toolbar__actions">
          <button
            type="button"
            className="admin-btn admin-btn--secondary"
            onClick={() => setImportOpen(true)}
          >
            Bóc tách &amp; Import hàng loạt
          </button>
          <button
            type="button"
            className="admin-btn admin-btn--primary"
            onClick={() => {
              setEditingQuestion(null);
              setFormOpen(true);
            }}
          >
            + Thêm câu hỏi
          </button>
        </div>
      </div>

      <div className="admin-card__body">
        <div className="admin-toolbar">
          <div className="admin-toolbar__filters">
            <select
              className="admin-select admin-select--auto"
              value={subjectFilter}
              onChange={(e) => {
                setSubjectFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Lọc theo môn học"
            >
              <option value="">Tất cả môn học</option>
              {subjects.map((subj) => (
                <option key={subj.id} value={subj.id}>
                  {subj.code} — {subj.name}
                </option>
              ))}
            </select>

            <select
              className="admin-select admin-select--auto"
              value={difficultyFilter}
              onChange={(e) => {
                setDifficultyFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Lọc theo mức độ"
            >
              <option value="ALL">Tất cả mức độ</option>
              <option value="EASY">Dễ</option>
              <option value="MEDIUM">Trung bình</option>
              <option value="HARD">Khó</option>
            </select>

            <input
              type="search"
              className="admin-input admin-search-input"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPage(1);
              }}
              placeholder="Tìm theo nội dung câu hỏi, đáp án, mã môn..."
            />
          </div>
        </div>

        <div className="qb-stats-strip">
          <span className="ptit-chip">Tổng số: {stats.total}</span>
          <span className="ptit-chip ptit-chip--easy">Dễ: {stats.easy}</span>
          <span className="ptit-chip ptit-chip--medium">Trung bình: {stats.medium}</span>
          <span className="ptit-chip ptit-chip--hard">Khó: {stats.hard}</span>
        </div>

        {feedback.message && (
          <div className={`admin-alert admin-alert--${feedback.type || 'info'}`}>
            {feedback.message}
          </div>
        )}

        {loading ? (
          <div className="admin-state-box">
            <span className="admin-spinner" />
            <span>Đang tải ngân hàng câu hỏi...</span>
          </div>
        ) : questions.length === 0 ? (
          <div className="admin-empty-box">
            Không tìm thấy câu hỏi nào phù hợp với bộ lọc hiện tại.
          </div>
        ) : (
          <div className="qb-list">
            {questions.map((q) => {
              const diffMeta = getDifficultyMeta(q.difficulty);
              const locked = Boolean(q.is_locked || Number(q.used_in_exams_count) > 0);

              return (
                <article key={q.id} className="qb-card">
                  <div className="qb-card__header">
                    <div className="qb-card__badges">
                      <span className="ptit-chip ptit-mono">#{q.id}</span>
                      <span className="ptit-chip ptit-chip--info">
                        {q.subject_code} — {q.subject_name}
                      </span>
                      <span className={diffMeta.badgeClass}>{diffMeta.label}</span>
                      {locked && (
                        <span
                          className="ptit-badge ptit-badge--locked"
                          title="Câu hỏi đang thuộc đề thi nên không thể sửa/xóa"
                        >
                          Đang thuộc {q.used_in_exams_count} đề thi
                        </span>
                      )}
                    </div>

                    <div className="qb-card__actions">
                      <button
                        type="button"
                        className="admin-btn admin-btn--secondary admin-btn--sm"
                        disabled={locked}
                        title={locked ? 'Không thể sửa câu hỏi đang thuộc đề thi' : 'Chỉnh sửa'}
                        onClick={() => {
                          setEditingQuestion(q);
                          setFormOpen(true);
                        }}
                      >
                        Sửa
                      </button>
                      <button
                        type="button"
                        className="admin-btn admin-btn--danger admin-btn--sm"
                        disabled={locked}
                        title={locked ? 'Không thể xóa câu hỏi đang thuộc đề thi' : 'Xóa câu hỏi'}
                        onClick={() => handleDelete(q)}
                      >
                        Xóa
                      </button>
                    </div>
                  </div>

                  <p className="qb-card__content">{q.content}</p>

                  <div className="qb-options-grid">
                    {['A', 'B', 'C', 'D'].map((optKey) => {
                      const isCorrect = String(q.correct_answer).toUpperCase() === optKey;
                      return (
                        <div
                          key={optKey}
                          className={`qb-option-item ${
                            isCorrect ? 'qb-option-item--correct' : ''
                          }`}
                        >
                          <strong>{optKey}.</strong> {q[`option_${optKey.toLowerCase()}`]}
                        </div>
                      );
                    })}
                  </div>

                  {q.explanation && (
                    <div className="preview-question-card__explain">
                      <strong>Giải thích:</strong> {q.explanation}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}

        {pagination.totalPages > 1 && (
          <div className="qb-pagination">
            <span>
              Trang {pagination.page} / {pagination.totalPages} ({pagination.total} câu)
            </span>
            <div className="admin-toolbar__actions">
              <button
                type="button"
                className="admin-btn admin-btn--secondary admin-btn--sm"
                disabled={pagination.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Trang trước
              </button>
              <button
                type="button"
                className="admin-btn admin-btn--secondary admin-btn--sm"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Trang sau
              </button>
            </div>
          </div>
        )}
      </div>

      <QuestionFormModal
        isOpen={formOpen}
        question={editingQuestion}
        subjects={subjects}
        defaultSubjectId={subjectFilter}
        onClose={() => setFormOpen(false)}
        onSuccess={() => {
          setFeedback({
            type: 'success',
            message: editingQuestion ? 'Đã cập nhật câu hỏi.' : 'Đã thêm câu hỏi mới.',
          });
          fetchQuestions();
        }}
      />

      <QuestionBulkImportModal
        isOpen={importOpen}
        subjects={subjects}
        defaultSubjectId={subjectFilter}
        onClose={() => setImportOpen(false)}
        onSuccess={(resData) => {
          setFeedback({
            type: 'success',
            message: resData?.message || 'Import câu hỏi thành công.',
          });
          fetchQuestions();
        }}
      />
    </section>
  );
}