import * as dbModule from '../config/db.js';
import { AppError, asyncHandler } from '../middlewares/errorMiddleware.js';

const getDb = () => {
  const pool = dbModule.default || dbModule.pool || dbModule.db;
  if (!pool) {
    throw new AppError('Chưa khởi tạo kết nối cơ sở dữ liệu.', 500, 'DB_POOL_MISSING');
  }
  return typeof pool.promise === 'function' ? pool.promise() : pool;
};

const VALID_ANSWERS = new Set(['A', 'B', 'C', 'D']);
const VALID_DIFFICULTIES = new Set(['EASY', 'MEDIUM', 'HARD']);

const normalizeDifficulty = (value) => {
  const upper = String(value || 'MEDIUM').trim().toUpperCase();
  if (upper === 'DE' || upper === 'DỄ') return 'EASY';
  if (upper === 'TB' || upper === 'TRUNG BINH' || upper === 'TRUNG BÌNH') return 'MEDIUM';
  if (upper === 'KHO' || upper === 'KHÓ') return 'HARD';
  return VALID_DIFFICULTIES.has(upper) ? upper : null;
};

const normalizeQuestionPayload = (raw = {}, fallbackSubjectId = null) => {
  const subjectId = Number(raw.subject_id ?? raw.subjectId ?? fallbackSubjectId);
  const content = String(raw.content ?? '').trim();
  const optionA = String(raw.option_a ?? raw.optionA ?? '').trim();
  const optionB = String(raw.option_b ?? raw.optionB ?? '').trim();
  const optionC = String(raw.option_c ?? raw.optionC ?? '').trim();
  const optionD = String(raw.option_d ?? raw.optionD ?? '').trim();
  const correctAnswer = String(raw.correct_answer ?? raw.correctAnswer ?? '')
    .trim()
    .toUpperCase();
  const difficulty = normalizeDifficulty(raw.difficulty ?? 'MEDIUM');
  const explanation = raw.explanation !== undefined && raw.explanation !== null
    ? String(raw.explanation).trim()
    : '';

  const errors = [];
  if (!Number.isInteger(subjectId) || subjectId <= 0) {
    errors.push('Môn học (subject_id) không hợp lệ.');
  }
  if (!content) {
    errors.push('Nội dung câu hỏi không được để trống.');
  }
  if (!optionA || !optionB || !optionC || !optionD) {
    errors.push('Phải có đầy đủ 4 phương án A, B, C, D.');
  }
  if (!VALID_ANSWERS.has(correctAnswer)) {
    errors.push('Đáp án đúng phải là A, B, C hoặc D.');
  }
  if (!difficulty) {
    errors.push('Mức độ câu hỏi phải là EASY, MEDIUM hoặc HARD.');
  }

  return {
    errors,
    data: {
      subject_id: subjectId,
      content,
      option_a: optionA,
      option_b: optionB,
      option_c: optionC,
      option_d: optionD,
      correct_answer: correctAnswer,
      difficulty: difficulty || 'MEDIUM',
      explanation: explanation || null,
    },
  };
};

const ensureSubjectExists = async (conn, subjectId) => {
  const [rows] = await conn.query('SELECT id, code, name FROM subjects WHERE id = ? LIMIT 1', [
    subjectId,
  ]);
  if (!rows.length) {
    throw new AppError(`Không tìm thấy môn học với ID = ${subjectId}.`, 404, 'SUBJECT_NOT_FOUND');
  }
  return rows[0];
};

/**
 * GET /api/questions
 * Supports filtering by subject_id, exam_id, exclude_exam_id, difficulty, search, pagination.
 */
export const getQuestions = asyncHandler(async (req, res) => {
  const db = getDb();
  const {
    subject_id,
    exam_id,
    exclude_exam_id,
    difficulty,
    search,
    q,
    page = '1',
    limit = '20',
    all = 'false',
  } = req.query;

  const conditions = [];
  const params = [];

  if (subject_id) {
    const sid = Number(subject_id);
    if (!Number.isInteger(sid) || sid <= 0) {
      throw new AppError('subject_id không hợp lệ.', 400, 'INVALID_PARAM');
    }
    conditions.push('q.subject_id = ?');
    params.push(sid);
  }

  if (exam_id) {
    const eid = Number(exam_id);
    if (!Number.isInteger(eid) || eid <= 0) {
      throw new AppError('exam_id không hợp lệ.', 400, 'INVALID_PARAM');
    }
    conditions.push('EXISTS (SELECT 1 FROM exam_questions eq_f WHERE eq_f.question_id = q.id AND eq_f.exam_id = ?)');
    params.push(eid);
  }

  if (exclude_exam_id) {
    const eeid = Number(exclude_exam_id);
    if (!Number.isInteger(eeid) || eeid <= 0) {
      throw new AppError('exclude_exam_id không hợp lệ.', 400, 'INVALID_PARAM');
    }
    conditions.push('NOT EXISTS (SELECT 1 FROM exam_questions eq_ex WHERE eq_ex.question_id = q.id AND eq_ex.exam_id = ?)');
    params.push(eeid);
  }

  if (difficulty && difficulty !== 'ALL') {
    const diff = normalizeDifficulty(difficulty);
    if (!diff) {
      throw new AppError('Mức độ lọc không hợp lệ.', 400, 'INVALID_DIFFICULTY');
    }
    conditions.push('q.difficulty = ?');
    params.push(diff);
  }

  const keyword = String(search ?? q ?? '').trim();
  if (keyword) {
    const likePattern = `%${keyword}%`;
    conditions.push(
      '(q.content LIKE ? OR q.option_a LIKE ? OR q.option_b LIKE ? OR q.option_c LIKE ? OR q.option_d LIKE ? OR q.explanation LIKE ? OR s.code LIKE ? OR s.name LIKE ?)'
    );
    params.push(
      likePattern,
      likePattern,
      likePattern,
      likePattern,
      likePattern,
      likePattern,
      likePattern,
      likePattern
    );
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const [statsRows] = await db.query(
    `SELECT
       COUNT(*) AS total,
       COALESCE(SUM(CASE WHEN q.difficulty = 'EASY' THEN 1 ELSE 0 END), 0) AS easy,
       COALESCE(SUM(CASE WHEN q.difficulty = 'MEDIUM' THEN 1 ELSE 0 END), 0) AS medium,
       COALESCE(SUM(CASE WHEN q.difficulty = 'HARD' THEN 1 ELSE 0 END), 0) AS hard
     FROM questions q
     INNER JOIN subjects s ON s.id = q.subject_id
     ${whereClause}`,
    params
  );

  const total = Number(statsRows[0]?.total || 0);
  const fetchAll = String(all).toLowerCase() === 'true' || limit === 'all';
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = fetchAll ? Math.max(total, 1) : Math.min(200, Math.max(1, parseInt(limit, 10) || 20));
  const offset = fetchAll ? 0 : (pageNum - 1) * limitNum;

  const [rows] = await db.query(
    `SELECT
       q.id,
       q.subject_id,
       s.code AS subject_code,
       s.name AS subject_name,
       q.content,
       q.option_a,
       q.option_b,
       q.option_c,
       q.option_d,
       q.correct_answer,
       q.difficulty,
       q.explanation,
       q.created_by,
       u.full_name AS created_by_name,
       q.created_at,
       COUNT(DISTINCT eq.exam_id) AS used_in_exams_count
     FROM questions q
     INNER JOIN subjects s ON s.id = q.subject_id
     LEFT JOIN users u ON u.id = q.created_by
     LEFT JOIN exam_questions eq ON eq.question_id = q.id
     ${whereClause}
     GROUP BY q.id
     ORDER BY q.id DESC
     LIMIT ? OFFSET ?`,
    [...params, limitNum, offset]
  );

  const questions = rows.map((row) => ({
    ...row,
    used_in_exams_count: Number(row.used_in_exams_count || 0),
    is_locked: Number(row.used_in_exams_count || 0) > 0,
  }));

  return res.json({
    success: true,
    data: questions,
    questions,
    pagination: {
      total,
      page: fetchAll ? 1 : pageNum,
      limit: limitNum,
      totalPages: fetchAll ? 1 : Math.max(1, Math.ceil(total / limitNum)),
    },
    stats: {
      total,
      easy: Number(statsRows[0]?.easy || 0),
      medium: Number(statsRows[0]?.medium || 0),
      hard: Number(statsRows[0]?.hard || 0),
    },
  });
});

/**
 * GET /api/questions/:id
 */
export const getQuestionById = asyncHandler(async (req, res) => {
  const db = getDb();
  const questionId = Number(req.params.id);
  if (!Number.isInteger(questionId) || questionId <= 0) {
    throw new AppError('ID câu hỏi không hợp lệ.', 400, 'INVALID_ID');
  }

  const [rows] = await db.query(
    `SELECT
       q.*,
       s.code AS subject_code,
       s.name AS subject_name,
       u.full_name AS created_by_name
     FROM questions q
     INNER JOIN subjects s ON s.id = q.subject_id
     LEFT JOIN users u ON u.id = q.created_by
     WHERE q.id = ?
     LIMIT 1`,
    [questionId]
  );

  if (!rows.length) {
    throw new AppError('Không tìm thấy câu hỏi.', 404, 'QUESTION_NOT_FOUND');
  }

  const [usedExams] = await db.query(
    `SELECT e.id, e.title, e.is_published, eq.order_index
     FROM exam_questions eq
     INNER JOIN exams e ON e.id = eq.exam_id
     WHERE eq.question_id = ?
     ORDER BY e.id DESC`,
    [questionId]
  );

  const question = {
    ...rows[0],
    used_in_exams_count: usedExams.length,
    is_locked: usedExams.length > 0,
    exams: usedExams,
  };

  return res.json({
    success: true,
    data: question,
    question,
  });
});

/**
 * POST /api/questions
 */
export const createQuestion = asyncHandler(async (req, res) => {
  const db = getDb();
  const { errors, data } = normalizeQuestionPayload(req.body);
  if (errors.length) {
    throw new AppError(errors[0], 400, 'VALIDATION_ERROR', errors);
  }

  await ensureSubjectExists(db, data.subject_id);

  const [result] = await db.query(
    `INSERT INTO questions
       (subject_id, content, option_a, option_b, option_c, option_d, correct_answer, difficulty, explanation, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.subject_id,
      data.content,
      data.option_a,
      data.option_b,
      data.option_c,
      data.option_d,
      data.correct_answer,
      data.difficulty,
      data.explanation,
      req.user?.id || null,
    ]
  );

  const [createdRows] = await db.query(
    `SELECT q.*, s.code AS subject_code, s.name AS subject_name
     FROM questions q
     INNER JOIN subjects s ON s.id = q.subject_id
     WHERE q.id = ?`,
    [result.insertId]
  );

  const created = { ...createdRows[0], used_in_exams_count: 0, is_locked: false };

  return res.status(201).json({
    success: true,
    message: 'Thêm câu hỏi mới thành công.',
    data: created,
    question: created,
  });
});

/**
 * POST /api/questions/import (and /api/questions/bulk)
 * Bulk inserts parsed questions into the question bank (and optionally links to an exam).
 */
export const bulkImportQuestions = asyncHandler(async (req, res) => {
  const db = getDb();
  const {
    subject_id,
    subjectId,
    exam_id,
    examId,
    questions: rawQuestions,
    skip_invalid = false,
    skipInvalid = false,
  } = req.body || {};

  const resolvedSubjectId = Number(subject_id ?? subjectId);
  if (!Number.isInteger(resolvedSubjectId) || resolvedSubjectId <= 0) {
    throw new AppError('Vui lòng chọn môn học hợp lệ để import câu hỏi.', 400, 'INVALID_SUBJECT');
  }

  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    throw new AppError('Danh sách câu hỏi import không được để trống.', 400, 'EMPTY_IMPORT_LIST');
  }

  if (rawQuestions.length > 500) {
    throw new AppError('Mỗi lần chỉ có thể import tối đa 500 câu hỏi.', 400, 'IMPORT_LIMIT_EXCEEDED');
  }

  await ensureSubjectExists(db, resolvedSubjectId);

  const validItems = [];
  const invalidItems = [];

  rawQuestions.forEach((item, idx) => {
    const { errors, data } = normalizeQuestionPayload(item, resolvedSubjectId);
    if (errors.length) {
      invalidItems.push({ index: idx + 1, errors });
    } else {
      validItems.push(data);
    }
  });

  const allowSkip = Boolean(skip_invalid || skipInvalid);
  if (invalidItems.length > 0 && !allowSkip) {
    throw new AppError(
      `Có ${invalidItems.length} câu hỏi chưa đúng định dạng (ví dụ câu #${invalidItems[0].index}: ${invalidItems[0].errors[0]}).`,
      400,
      'BULK_VALIDATION_ERROR',
      invalidItems
    );
  }

  if (validItems.length === 0) {
    throw new AppError('Không có câu hỏi hợp lệ nào để lưu.', 400, 'NO_VALID_QUESTIONS', invalidItems);
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const targetExamId = Number(exam_id ?? examId);
    let maxOrderIndex = 0;

    if (Number.isInteger(targetExamId) && targetExamId > 0) {
      const [examRows] = await conn.query('SELECT id FROM exams WHERE id = ? LIMIT 1', [targetExamId]);
      if (!examRows.length) {
        throw new AppError('Không tìm thấy đề thi được chọn để gắn câu hỏi.', 404, 'EXAM_NOT_FOUND');
      }
      const [subCountRows] = await conn.query(
        'SELECT COUNT(*) AS cnt FROM submissions WHERE exam_id = ?',
        [targetExamId]
      );
      if (Number(subCountRows[0]?.cnt || 0) > 0) {
        throw new AppError(
          'Đề thi đã có bài nộp nên không thể thêm câu hỏi trực tiếp vào đề.',
          409,
          'EXAM_HAS_SUBMISSIONS'
        );
      }
      const [orderRows] = await conn.query(
        'SELECT COALESCE(MAX(order_index), 0) AS max_order FROM exam_questions WHERE exam_id = ?',
        [targetExamId]
      );
      maxOrderIndex = Number(orderRows[0]?.max_order || 0);
    }

    const userId = req.user?.id || null;
    const insertedIds = [];
    for (const q of validItems) {
      const [insertRes] = await conn.query(
        `INSERT INTO questions
           (subject_id, content, option_a, option_b, option_c, option_d, correct_answer, difficulty, explanation, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          q.subject_id,
          q.content,
          q.option_a,
          q.option_b,
          q.option_c,
          q.option_d,
          q.correct_answer,
          q.difficulty,
          q.explanation,
          userId,
        ]
      );
      insertedIds.push(Number(insertRes.insertId));
    }

    if (Number.isInteger(targetExamId) && targetExamId > 0) {
      const eqValues = insertedIds.map((qid, idx) => [targetExamId, qid, maxOrderIndex + idx + 1]);
      await conn.query(
        'INSERT INTO exam_questions (exam_id, question_id, order_index) VALUES ?',
        [eqValues]
      );
    }

    await conn.commit();

    const [insertedRows] = await db.query(
      `SELECT q.*, s.code AS subject_code, s.name AS subject_name
       FROM questions q
       INNER JOIN subjects s ON s.id = q.subject_id
       WHERE q.id IN (?)
       ORDER BY q.id ASC`,
      [insertedIds]
    );

    return res.status(201).json({
      success: true,
      message: `Đã import thành công ${insertedIds.length} câu hỏi vào ngân hàng.`,
      importedCount: insertedIds.length,
      skippedCount: invalidItems.length,
      invalidItems,
      insertedIds,
      data: insertedRows,
      questions: insertedRows,
    });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
});

export const importQuestions = bulkImportQuestions;

/**
 * PUT /api/questions/:id
 * Blocks updates if the question is currently attached to any exam.
 */
export const updateQuestion = asyncHandler(async (req, res) => {
  const db = getDb();
  const questionId = Number(req.params.id);
  if (!Number.isInteger(questionId) || questionId <= 0) {
    throw new AppError('ID câu hỏi không hợp lệ.', 400, 'INVALID_ID');
  }

  const [existingRows] = await db.query('SELECT * FROM questions WHERE id = ? LIMIT 1', [questionId]);
  if (!existingRows.length) {
    throw new AppError('Không tìm thấy câu hỏi cần cập nhật.', 404, 'QUESTION_NOT_FOUND');
  }

  const [usedRows] = await db.query(
    'SELECT COUNT(*) AS cnt FROM exam_questions WHERE question_id = ?',
    [questionId]
  );
  if (Number(usedRows[0]?.cnt || 0) > 0) {
    throw new AppError(
      'Câu hỏi đang thuộc đề thi nên không được phép sửa. Vui lòng tạo câu hỏi mới.',
      409,
      'QUESTION_IN_USE'
    );
  }

  const merged = { ...existingRows[0], ...req.body };
  const { errors, data } = normalizeQuestionPayload(merged);
  if (errors.length) {
    throw new AppError(errors[0], 400, 'VALIDATION_ERROR', errors);
  }

  await ensureSubjectExists(db, data.subject_id);

  await db.query(
    `UPDATE questions
     SET subject_id = ?, content = ?, option_a = ?, option_b = ?, option_c = ?, option_d = ?,
         correct_answer = ?, difficulty = ?, explanation = ?
     WHERE id = ?`,
    [
      data.subject_id,
      data.content,
      data.option_a,
      data.option_b,
      data.option_c,
      data.option_d,
      data.correct_answer,
      data.difficulty,
      data.explanation,
      questionId,
    ]
  );

  const [updatedRows] = await db.query(
    `SELECT q.*, s.code AS subject_code, s.name AS subject_name
     FROM questions q
     INNER JOIN subjects s ON s.id = q.subject_id
     WHERE q.id = ?`,
    [questionId]
  );

  const updated = { ...updatedRows[0], used_in_exams_count: 0, is_locked: false };

  return res.json({
    success: true,
    message: 'Cập nhật câu hỏi thành công.',
    data: updated,
    question: updated,
  });
});

/**
 * DELETE /api/questions/:id
 * Blocks deletion if the question is attached to any exam.
 */
export const deleteQuestion = asyncHandler(async (req, res) => {
  const db = getDb();
  const questionId = Number(req.params.id);
  if (!Number.isInteger(questionId) || questionId <= 0) {
    throw new AppError('ID câu hỏi không hợp lệ.', 400, 'INVALID_ID');
  }

  const [existingRows] = await db.query('SELECT id FROM questions WHERE id = ? LIMIT 1', [questionId]);
  if (!existingRows.length) {
    throw new AppError('Không tìm thấy câu hỏi cần xóa.', 404, 'QUESTION_NOT_FOUND');
  }

  const [usedRows] = await db.query(
    'SELECT COUNT(*) AS cnt FROM exam_questions WHERE question_id = ?',
    [questionId]
  );
  if (Number(usedRows[0]?.cnt || 0) > 0) {
    throw new AppError(
      'Câu hỏi đang thuộc đề thi nên không được phép xóa.',
      409,
      'QUESTION_IN_USE'
    );
  }

  await db.query('DELETE FROM questions WHERE id = ?', [questionId]);

  return res.json({
    success: true,
    message: 'Đã xóa câu hỏi khỏi ngân hàng.',
    deletedId: questionId,
  });
});

/**
 * POST /api/questions/bulk-delete
 */
export const bulkDeleteQuestions = asyncHandler(async (req, res) => {
  const db = getDb();
  const rawIds = req.body?.ids ?? req.body?.question_ids ?? [];
  const ids = [...new Set(rawIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];

  if (!ids.length) {
    throw new AppError('Vui lòng chọn ít nhất một câu hỏi để xóa.', 400, 'EMPTY_IDS');
  }

  const [lockedRows] = await db.query(
    'SELECT DISTINCT question_id FROM exam_questions WHERE question_id IN (?)',
    [ids]
  );
  const lockedSet = new Set(lockedRows.map((r) => Number(r.question_id)));
  const deletableIds = ids.filter((id) => !lockedSet.has(id));

  if (deletableIds.length > 0) {
    await db.query('DELETE FROM questions WHERE id IN (?)', [deletableIds]);
  }

  return res.json({
    success: true,
    message:
      lockedSet.size > 0
        ? `Đã xóa ${deletableIds.length} câu hỏi. Có ${lockedSet.size} câu đang thuộc đề thi được giữ lại.`
        : `Đã xóa thành công ${deletableIds.length} câu hỏi.`,
    deletedIds: deletableIds,
    skippedLockedIds: [...lockedSet],
  });
});