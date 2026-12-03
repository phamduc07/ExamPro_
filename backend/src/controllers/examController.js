import * as dbModule from '../config/db.js';
import { AppError, asyncHandler } from '../middlewares/errorMiddleware.js';

const getDb = () => {
  const pool = dbModule.default || dbModule.pool || dbModule.db;
  if (!pool) {
    throw new AppError('Chưa khởi tạo kết nối cơ sở dữ liệu.', 500, 'DB_POOL_MISSING');
  }
  return typeof pool.promise === 'function' ? pool.promise() : pool;
};

const VALID_MAJOR_GROUPS = new Set(['ALL', 'KY_THUAT', 'KINH_TE']);

const isTeacherUser = (user) =>
  Boolean(user && (user.role === 'TEACHER' || user.role === 'ADMIN' || user.is_super_admin));

const toMysqlDatetime = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new AppError(`Giá trị thời gian không hợp lệ: ${value}`, 400, 'INVALID_DATETIME');
  }
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

const writeAdminLog = async (connOrDb, { reqUser, actionType, examTitle, subjectCode = null, details = null }) => {
  await connOrDb.query(
    `INSERT INTO admin_logs (admin_id, admin_name, action_type, exam_title, subject_code, details)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      reqUser?.id || null,
      reqUser?.full_name || reqUser?.email || 'Quản trị viên Hệ thống (PTIT)',
      actionType,
      examTitle,
      subjectCode,
      details,
    ]
  );
};

const emitProctorEvent = (req, eventName, payload) => {
  const io = req.app?.get?.('io');
  if (!io || typeof io.emit !== 'function') return;
  try {
    if (payload?.examId) {
      io.to(`exam:${payload.examId}`).emit(eventName, payload);
    }
    if (payload?.userId) {
      io.to(`user:${payload.userId}`).emit(eventName, payload);
    }
    io.emit(eventName, payload);
  } catch {
    // Non-fatal if socket room format differs
  }
};

/* ==========================================================================
 * SUBJECTS MANAGEMENT
 * ========================================================================== */

/**
 * GET /api/subjects
 */
export const getSubjects = asyncHandler(async (req, res) => {
  const db = getDb();
  const [rows] = await db.query(
    `SELECT
       s.*,
       u.full_name AS created_by_name,
       COUNT(DISTINCT q.id) AS question_count,
       COUNT(DISTINCT e.id) AS exam_count
     FROM subjects s
     LEFT JOIN users u ON u.id = s.created_by
     LEFT JOIN questions q ON q.subject_id = s.id
     LEFT JOIN exams e ON e.subject_id = s.id
     GROUP BY s.id
     ORDER BY s.code ASC, s.id ASC`
  );

  const subjects = rows.map((row) => ({
    ...row,
    question_count: Number(row.question_count || 0),
    exam_count: Number(row.exam_count || 0),
  }));

  return res.json({
    success: true,
    data: subjects,
    subjects,
  });
});

/**
 * POST /api/subjects
 */
export const createSubject = asyncHandler(async (req, res) => {
  const db = getDb();
  const code = String(req.body?.code || '').trim().toUpperCase();
  const name = String(req.body?.name || '').trim();
  const description = req.body?.description ? String(req.body.description).trim() : null;

  if (!code || !name) {
    throw new AppError('Mã môn học và tên môn học không được để trống.', 400, 'VALIDATION_ERROR');
  }

  const [dupRows] = await db.query('SELECT id FROM subjects WHERE code = ? LIMIT 1', [code]);
  if (dupRows.length) {
    throw new AppError(`Mã môn học "${code}" đã tồn tại.`, 409, 'DUPLICATE_SUBJECT_CODE');
  }

  const [result] = await db.query(
    'INSERT INTO subjects (code, name, description, created_by) VALUES (?, ?, ?, ?)',
    [code, name, description, req.user?.id || null]
  );

  const [createdRows] = await db.query('SELECT * FROM subjects WHERE id = ?', [result.insertId]);

  return res.status(201).json({
    success: true,
    message: 'Tạo môn học mới thành công.',
    data: { ...createdRows[0], question_count: 0, exam_count: 0 },
    subject: { ...createdRows[0], question_count: 0, exam_count: 0 },
  });
});

/**
 * PUT /api/subjects/:id
 */
export const updateSubject = asyncHandler(async (req, res) => {
  const db = getDb();
  const subjectId = Number(req.params.id);
  if (!Number.isInteger(subjectId) || subjectId <= 0) {
    throw new AppError('ID môn học không hợp lệ.', 400, 'INVALID_ID');
  }

  const [existingRows] = await db.query('SELECT * FROM subjects WHERE id = ? LIMIT 1', [subjectId]);
  if (!existingRows.length) {
    throw new AppError('Không tìm thấy môn học.', 404, 'SUBJECT_NOT_FOUND');
  }

  const code = String(req.body?.code ?? existingRows[0].code).trim().toUpperCase();
  const name = String(req.body?.name ?? existingRows[0].name).trim();
  const description =
    req.body?.description !== undefined
      ? String(req.body.description || '').trim() || null
      : existingRows[0].description;

  if (!code || !name) {
    throw new AppError('Mã môn học và tên môn học không được để trống.', 400, 'VALIDATION_ERROR');
  }

  const [dupRows] = await db.query('SELECT id FROM subjects WHERE code = ? AND id <> ? LIMIT 1', [
    code,
    subjectId,
  ]);
  if (dupRows.length) {
    throw new AppError(`Mã môn học "${code}" đã được sử dụng.`, 409, 'DUPLICATE_SUBJECT_CODE');
  }

  await db.query('UPDATE subjects SET code = ?, name = ?, description = ? WHERE id = ?', [
    code,
    name,
    description,
    subjectId,
  ]);

  const [updatedRows] = await db.query('SELECT * FROM subjects WHERE id = ?', [subjectId]);

  return res.json({
    success: true,
    message: 'Cập nhật môn học thành công.',
    data: updatedRows[0],
    subject: updatedRows[0],
  });
});

/**
 * DELETE /api/subjects/:id
 */
export const deleteSubject = asyncHandler(async (req, res) => {
  const db = getDb();
  const subjectId = Number(req.params.id);
  if (!Number.isInteger(subjectId) || subjectId <= 0) {
    throw new AppError('ID môn học không hợp lệ.', 400, 'INVALID_ID');
  }

  const [existingRows] = await db.query('SELECT * FROM subjects WHERE id = ? LIMIT 1', [subjectId]);
  if (!existingRows.length) {
    throw new AppError('Không tìm thấy môn học.', 404, 'SUBJECT_NOT_FOUND');
  }

  const [subRows] = await db.query(
    `SELECT COUNT(*) AS cnt
     FROM submissions sub
     INNER JOIN exams e ON e.id = sub.exam_id
     WHERE e.subject_id = ?`,
    [subjectId]
  );
  if (Number(subRows[0]?.cnt || 0) > 0) {
    throw new AppError(
      'Không thể xóa môn học vì đã có bài nộp thi thuộc môn này.',
      409,
      'SUBJECT_HAS_SUBMISSIONS'
    );
  }

  await db.query('DELETE FROM subjects WHERE id = ?', [subjectId]);

  return res.json({
    success: true,
    message: 'Đã xóa môn học.',
    deletedId: subjectId,
  });
});

/* ==========================================================================
 * EXAMS CRUD & PREVIEW
 * ========================================================================== */

const resolveExamQuestionIds = async (conn, subjectId, payload) => {
  const rawQuestionIds = payload.question_ids ?? payload.questionIds;
  if (Array.isArray(rawQuestionIds) && rawQuestionIds.length > 0) {
    const uniqueIds = [
      ...new Set(rawQuestionIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)),
    ];
    if (!uniqueIds.length) {
      throw new AppError('Danh sách câu hỏi được chọn không hợp lệ.', 400, 'INVALID_QUESTION_IDS');
    }

    const [foundRows] = await conn.query(
      'SELECT id, subject_id, difficulty FROM questions WHERE id IN (?)',
      [uniqueIds]
    );
    if (foundRows.length !== uniqueIds.length) {
      throw new AppError('Một số câu hỏi được chọn không tồn tại trong ngân hàng.', 400, 'QUESTION_NOT_FOUND');
    }

    const wrongSubject = foundRows.find((r) => Number(r.subject_id) !== Number(subjectId));
    if (wrongSubject) {
      throw new AppError(
        `Câu hỏi #${wrongSubject.id} không thuộc môn học đã chọn.`,
        400,
        'QUESTION_SUBJECT_MISMATCH'
      );
    }

    const counts = { EASY: 0, MEDIUM: 0, HARD: 0 };
    foundRows.forEach((r) => {
      if (counts[r.difficulty] !== undefined) counts[r.difficulty] += 1;
    });

    return {
      questionIds: uniqueIds,
      easyCount: payload.easy_count !== undefined ? Number(payload.easy_count) : counts.EASY,
      mediumCount: payload.medium_count !== undefined ? Number(payload.medium_count) : counts.MEDIUM,
      hardCount: payload.hard_count !== undefined ? Number(payload.hard_count) : counts.HARD,
    };
  }

  const easyCount = Math.max(0, parseInt(payload.easy_count ?? payload.easyCount ?? 0, 10) || 0);
  const mediumCount = Math.max(0, parseInt(payload.medium_count ?? payload.mediumCount ?? 0, 10) || 0);
  const hardCount = Math.max(0, parseInt(payload.hard_count ?? payload.hardCount ?? 0, 10) || 0);

  if (easyCount + mediumCount + hardCount === 0) {
    throw new AppError(
      'Vui lòng chọn ít nhất 1 câu hỏi hoặc nhập số lượng câu hỏi theo độ khó.',
      400,
      'NO_QUESTIONS_SELECTED'
    );
  }

  const pickedIds = [];
  const levels = [
    { key: 'EASY', label: 'Dễ', count: easyCount },
    { key: 'MEDIUM', label: 'Trung bình', count: mediumCount },
    { key: 'HARD', label: 'Khó', count: hardCount },
  ];

  for (const level of levels) {
    if (level.count <= 0) continue;
    const [picked] = await conn.query(
      'SELECT id FROM questions WHERE subject_id = ? AND difficulty = ? ORDER BY RAND() LIMIT ?',
      [subjectId, level.key, level.count]
    );
    if (picked.length < level.count) {
      throw new AppError(
        `Ngân hàng môn học chỉ còn ${picked.length}/${level.count} câu hỏi mức độ ${level.label}.`,
        400,
        'INSUFFICIENT_QUESTIONS'
      );
    }
    pickedIds.push(...picked.map((r) => Number(r.id)));
  }

  return { questionIds: pickedIds, easyCount, mediumCount, hardCount };
};

const validateAndNormalizeExamPayload = (body = {}, existing = null) => {
  const subjectId = Number(body.subject_id ?? body.subjectId ?? existing?.subject_id);
  const title = String(body.title ?? existing?.title ?? '').trim();
  const description =
    body.description !== undefined
      ? String(body.description || '').trim()
      : existing?.description || '';
  const durationMinutes = Number(
    body.duration_minutes ?? body.durationMinutes ?? existing?.duration_minutes ?? 30
  );
  const passScore = Number(body.pass_score ?? body.passScore ?? existing?.pass_score ?? 5);
  const isPublished =
    body.is_published !== undefined
      ? Number(Boolean(body.is_published))
      : body.isPublished !== undefined
      ? Number(Boolean(body.isPublished))
      : existing
      ? Number(Boolean(existing.is_published))
      : 1;

  const majorGroup = String(
    body.major_group ?? body.majorGroup ?? existing?.major_group ?? 'ALL'
  )
    .trim()
    .toUpperCase();

  const examSession =
    body.exam_session !== undefined || body.examSession !== undefined
      ? String(body.exam_session ?? body.examSession ?? '').trim() || null
      : existing?.exam_session ?? null;
  const examShift =
    body.exam_shift !== undefined || body.examShift !== undefined
      ? String(body.exam_shift ?? body.examShift ?? '').trim() || null
      : existing?.exam_shift ?? null;

  const shuffleQuestions =
    body.shuffle_questions !== undefined || body.shuffleQuestions !== undefined
      ? Number(Boolean(body.shuffle_questions ?? body.shuffleQuestions))
      : existing
      ? Number(Boolean(existing.shuffle_questions))
      : 1;
  const shuffleOptions =
    body.shuffle_options !== undefined || body.shuffleOptions !== undefined
      ? Number(Boolean(body.shuffle_options ?? body.shuffleOptions))
      : existing
      ? Number(Boolean(existing.shuffle_options))
      : 1;
  const antiCheat =
    body.anti_cheat !== undefined || body.antiCheat !== undefined
      ? Number(Boolean(body.anti_cheat ?? body.antiCheat))
      : existing
      ? Number(Boolean(existing.anti_cheat))
      : 0;

  const rawMaxTab =
    body.max_tab_switches !== undefined || body.maxTabSwitches !== undefined
      ? body.max_tab_switches ?? body.maxTabSwitches
      : existing?.max_tab_switches;
  const maxTabSwitches =
    rawMaxTab === null || rawMaxTab === '' || rawMaxTab === undefined
      ? null
      : Math.max(0, parseInt(rawMaxTab, 10));

  const rawMaxAttempts =
    body.max_attempts !== undefined || body.maxAttempts !== undefined
      ? body.max_attempts ?? body.maxAttempts
      : existing?.max_attempts;
  const maxAttempts =
    rawMaxAttempts === null || rawMaxAttempts === '' || rawMaxAttempts === undefined
      ? null
      : Math.max(0, parseInt(rawMaxAttempts, 10));

  const openAt =
    body.open_at !== undefined || body.openAt !== undefined
      ? toMysqlDatetime(body.open_at ?? body.openAt)
      : existing?.open_at
      ? toMysqlDatetime(existing.open_at)
      : null;
  const closeAt =
    body.close_at !== undefined || body.closeAt !== undefined
      ? toMysqlDatetime(body.close_at ?? body.closeAt)
      : existing?.close_at
      ? toMysqlDatetime(existing.close_at)
      : null;

  if (!Number.isInteger(subjectId) || subjectId <= 0) {
    throw new AppError('Vui lòng chọn môn học hợp lệ.', 400, 'INVALID_SUBJECT');
  }
  if (!title) {
    throw new AppError('Tên đề thi không được để trống.', 400, 'INVALID_TITLE');
  }
  if (!Number.isFinite(durationMinutes) || durationMinutes < 1 || durationMinutes > 360) {
    throw new AppError('Thời gian làm bài phải từ 1 đến 360 phút.', 400, 'INVALID_DURATION');
  }
  if (!Number.isFinite(passScore) || passScore < 0 || passScore > 10) {
    throw new AppError('Điểm đạt phải nằm trong khoảng 0 đến 10.', 400, 'INVALID_PASS_SCORE');
  }
  if (!VALID_MAJOR_GROUPS.has(majorGroup)) {
    throw new AppError('Khối ngành áp dụng không hợp lệ.', 400, 'INVALID_MAJOR_GROUP');
  }
  if (openAt && closeAt && new Date(closeAt.replace(' ', 'T')) <= new Date(openAt.replace(' ', 'T'))) {
    throw new AppError('Thời gian đóng đề phải lớn hơn thời gian mở đề.', 400, 'INVALID_TIME_WINDOW');
  }

  return {
    subject_id: subjectId,
    title,
    description,
    duration_minutes: Math.round(durationMinutes),
    pass_score: Number(passScore.toFixed(2)),
    is_published: isPublished,
    major_group: majorGroup,
    exam_session: examSession,
    exam_shift: examShift,
    shuffle_questions: shuffleQuestions,
    shuffle_options: shuffleOptions,
    anti_cheat: antiCheat,
    max_tab_switches: maxTabSwitches,
    max_attempts: maxAttempts,
    open_at: openAt,
    close_at: closeAt,
  };
};

/**
 * GET /api/exams
 */
export const getExams = asyncHandler(async (req, res) => {
  const db = getDb();
  const teacherView = isTeacherUser(req.user);
  const { subject_id, major_group, is_published, search, q, status } = req.query;

  const conditions = [];
  const params = [];

  if (!teacherView) {
    conditions.push('e.is_published = 1');
    if (req.user?.major_group) {
      conditions.push("(e.major_group = 'ALL' OR e.major_group = ?)");
      params.push(req.user.major_group);
    }
  } else {
    if (is_published === '0' || is_published === '1') {
      conditions.push('e.is_published = ?');
      params.push(Number(is_published));
    }
    if (major_group && major_group !== 'ALL_FILTER' && VALID_MAJOR_GROUPS.has(String(major_group).toUpperCase())) {
      conditions.push('e.major_group = ?');
      params.push(String(major_group).toUpperCase());
    }
  }

  if (subject_id) {
    const sid = Number(subject_id);
    if (Number.isInteger(sid) && sid > 0) {
      conditions.push('e.subject_id = ?');
      params.push(sid);
    }
  }

  const keyword = String(search ?? q ?? '').trim();
  if (keyword) {
    const likePattern = `%${keyword}%`;
    conditions.push(
      '(e.title LIKE ? OR e.description LIKE ? OR e.exam_session LIKE ? OR s.code LIKE ? OR s.name LIKE ?)'
    );
    params.push(likePattern, likePattern, likePattern, likePattern, likePattern);
  }

  if (status === 'OPEN') {
    conditions.push('e.is_published = 1 AND (e.open_at IS NULL OR e.open_at <= NOW()) AND (e.close_at IS NULL OR e.close_at >= NOW())');
  } else if (status === 'UPCOMING') {
    conditions.push('e.is_published = 1 AND e.open_at IS NOT NULL AND e.open_at > NOW()');
  } else if (status === 'CLOSED') {
    conditions.push('e.close_at IS NOT NULL AND e.close_at < NOW()');
  } else if (status === 'DRAFT' && teacherView) {
    conditions.push('e.is_published = 0');
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const [rows] = await db.query(
    `SELECT
       e.*,
       s.code AS subject_code,
       s.name AS subject_name,
       u.full_name AS created_by_name,
       (SELECT COUNT(*) FROM exam_questions eq WHERE eq.exam_id = e.id) AS question_count,
       (SELECT COUNT(*) FROM submissions sub WHERE sub.exam_id = e.id) AS submission_count,
       (SELECT COUNT(*) FROM exam_attempts ea WHERE ea.exam_id = e.id AND ea.status = 'IN_PROGRESS') AS in_progress_count,
       (SELECT COUNT(*) FROM exam_attempts ea WHERE ea.exam_id = e.id AND ea.is_suspended = 1) AS suspended_count
     FROM exams e
     INNER JOIN subjects s ON s.id = e.subject_id
     LEFT JOIN users u ON u.id = e.created_by
     ${whereClause}
     ORDER BY e.id DESC`,
    params
  );

  let mySubmissionMap = new Map();
  let myAttemptMap = new Map();

  if (!teacherView && req.user?.id && rows.length > 0) {
    const examIds = rows.map((r) => r.id);
    const [subRows] = await db.query(
      `SELECT exam_id, COUNT(*) AS attempts_used, MAX(score) AS best_score, MAX(is_suspended) AS has_suspended
       FROM submissions
       WHERE student_id = ? AND exam_id IN (?)
       GROUP BY exam_id`,
      [req.user.id, examIds]
    );
    subRows.forEach((s) => mySubmissionMap.set(Number(s.exam_id), s));

    const [attRows] = await db.query(
      `SELECT exam_id, status, is_suspended, suspend_reason, started_at, tab_switch_count
       FROM exam_attempts
       WHERE user_id = ? AND exam_id IN (?)`,
      [req.user.id, examIds]
    );
    attRows.forEach((a) => myAttemptMap.set(Number(a.exam_id), a));
  }

  const exams = rows.map((row) => {
    const base = {
      ...row,
      pass_score: Number(row.pass_score),
      question_count: Number(row.question_count || 0),
      submission_count: Number(row.submission_count || 0),
      in_progress_count: Number(row.in_progress_count || 0),
      suspended_count: Number(row.suspended_count || 0),
    };

    if (!teacherView) {
      const subInfo = mySubmissionMap.get(Number(row.id));
      const attInfo = myAttemptMap.get(Number(row.id));
      base.attempts_used = Number(subInfo?.attempts_used || 0);
      base.best_score = subInfo?.best_score !== null && subInfo?.best_score !== undefined ? Number(subInfo.best_score) : null;
      base.active_attempt = attInfo || null;
    }

    return base;
  });

  return res.json({
    success: true,
    data: exams,
    exams,
  });
});

/**
 * GET /api/exams/:id
 * Returns exam detail & questions (teachers receive answers/explanations for ExamPreviewModal;
 * students receive safe metadata without correct_answer).
 */
export const getExamById = asyncHandler(async (req, res) => {
  const db = getDb();
  const examId = Number(req.params.id);
  if (!Number.isInteger(examId) || examId <= 0) {
    throw new AppError('ID đề thi không hợp lệ.', 400, 'INVALID_ID');
  }

  const teacherView = isTeacherUser(req.user);

  const [examRows] = await db.query(
    `SELECT
       e.*,
       s.code AS subject_code,
       s.name AS subject_name,
       u.full_name AS created_by_name
     FROM exams e
     INNER JOIN subjects s ON s.id = e.subject_id
     LEFT JOIN users u ON u.id = e.created_by
     WHERE e.id = ?
     LIMIT 1`,
    [examId]
  );

  if (!examRows.length) {
    throw new AppError('Không tìm thấy đề thi.', 404, 'EXAM_NOT_FOUND');
  }

  const exam = examRows[0];

  if (!teacherView) {
    if (!exam.is_published) {
      throw new AppError('Đề thi hiện chưa được mở công khai.', 403, 'EXAM_NOT_PUBLISHED');
    }
    if (exam.major_group !== 'ALL' && req.user?.major_group && exam.major_group !== req.user.major_group) {
      throw new AppError('Đề thi này không thuộc khối ngành của bạn.', 403, 'MAJOR_GROUP_MISMATCH');
    }
  }

  const questionColumns = teacherView
    ? `q.id, q.subject_id, q.content, q.option_a, q.option_b, q.option_c, q.option_d,
       q.correct_answer, q.difficulty, q.explanation, eq.order_index`
    : `q.id, q.subject_id, q.content, q.option_a, q.option_b, q.option_c, q.option_d,
       q.difficulty, eq.order_index`;

  const [questions] = await db.query(
    `SELECT ${questionColumns}
     FROM exam_questions eq
     INNER JOIN questions q ON q.id = eq.question_id
     WHERE eq.exam_id = ?
     ORDER BY eq.order_index ASC, eq.id ASC`,
    [examId]
  );

  const [statsRows] = await db.query(
    `SELECT
       COUNT(*) AS submission_count,
       ROUND(AVG(score), 2) AS avg_score,
       COALESCE(SUM(CASE WHEN score >= ? AND is_suspended = 0 THEN 1 ELSE 0 END), 0) AS pass_count
     FROM submissions
     WHERE exam_id = ?`,
    [Number(exam.pass_score || 5), examId]
  );

  const payload = {
    ...exam,
    pass_score: Number(exam.pass_score),
    question_count: questions.length,
    submission_count: Number(statsRows[0]?.submission_count || 0),
    avg_score: statsRows[0]?.avg_score !== null ? Number(statsRows[0].avg_score) : null,
    pass_count: Number(statsRows[0]?.pass_count || 0),
    questions: teacherView ? questions : [],
    question_ids: teacherView ? questions.map((q) => q.id) : [],
  };

  return res.json({
    success: true,
    data: payload,
    exam: payload,
    questions: teacherView ? questions : [],
  });
});

/**
 * POST /api/exams
 */
export const createExam = asyncHandler(async (req, res) => {
  const db = getDb();
  const normalized = validateAndNormalizeExamPayload(req.body);

  const [subjectRows] = await db.query('SELECT id, code, name FROM subjects WHERE id = ? LIMIT 1', [
    normalized.subject_id,
  ]);
  if (!subjectRows.length) {
    throw new AppError('Không tìm thấy môn học.', 404, 'SUBJECT_NOT_FOUND');
  }
  const subject = subjectRows[0];

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const { questionIds, easyCount, mediumCount, hardCount } = await resolveExamQuestionIds(
      conn,
      normalized.subject_id,
      req.body
    );

    const [insertRes] = await conn.query(
      `INSERT INTO exams
         (subject_id, title, description, duration_minutes, pass_score, is_published,
          major_group, exam_session, exam_shift, shuffle_questions, shuffle_options,
          easy_count, medium_count, hard_count, anti_cheat, max_tab_switches, max_attempts,
          open_at, close_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        normalized.subject_id,
        normalized.title,
        normalized.description,
        normalized.duration_minutes,
        normalized.pass_score,
        normalized.is_published,
        normalized.major_group,
        normalized.exam_session,
        normalized.exam_shift,
        normalized.shuffle_questions,
        normalized.shuffle_options,
        easyCount,
        mediumCount,
        hardCount,
        normalized.anti_cheat,
        normalized.max_tab_switches,
        normalized.max_attempts,
        normalized.open_at,
        normalized.close_at,
        req.user?.id || null,
      ]
    );

    const examId = insertRes.insertId;
    const eqValues = questionIds.map((qid, idx) => [examId, qid, idx + 1]);
    await conn.query('INSERT INTO exam_questions (exam_id, question_id, order_index) VALUES ?', [
      eqValues,
    ]);

    await writeAdminLog(conn, {
      reqUser: req.user,
      actionType: 'CREATE_EXAM',
      examTitle: normalized.title,
      subjectCode: subject.code,
      details: `Thêm đề mới gồm ${questionIds.length} câu hỏi (${normalized.duration_minutes} phút)`,
    });

    await conn.commit();

    return res.status(201).json({
      success: true,
      message: 'Tạo đề thi mới thành công.',
      data: {
        id: examId,
        ...normalized,
        subject_code: subject.code,
        subject_name: subject.name,
        question_count: questionIds.length,
        question_ids: questionIds,
      },
    });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
});

/**
 * PUT /api/exams/:id
 * Blocks modification if submissions already exist.
 */
export const updateExam = asyncHandler(async (req, res) => {
  const db = getDb();
  const examId = Number(req.params.id);
  if (!Number.isInteger(examId) || examId <= 0) {
    throw new AppError('ID đề thi không hợp lệ.', 400, 'INVALID_ID');
  }

  const [existingRows] = await db.query(
    `SELECT e.*, s.code AS subject_code
     FROM exams e
     INNER JOIN subjects s ON s.id = e.subject_id
     WHERE e.id = ?
     LIMIT 1`,
    [examId]
  );
  if (!existingRows.length) {
    throw new AppError('Không tìm thấy đề thi.', 404, 'EXAM_NOT_FOUND');
  }
  const existing = existingRows[0];

  const [subRows] = await db.query('SELECT COUNT(*) AS cnt FROM submissions WHERE exam_id = ?', [
    examId,
  ]);
  if (Number(subRows[0]?.cnt || 0) > 0) {
    throw new AppError(
      'Đề thi đã có bài nộp nên không được phép chỉnh sửa nội dung. Vui lòng tạo đề mới hoặc dùng chức năng mở lại đề.',
      409,
      'EXAM_HAS_SUBMISSIONS'
    );
  }

  const normalized = validateAndNormalizeExamPayload(req.body, existing);

  const [subjectRows] = await db.query('SELECT id, code, name FROM subjects WHERE id = ? LIMIT 1', [
    normalized.subject_id,
  ]);
  if (!subjectRows.length) {
    throw new AppError('Không tìm thấy môn học.', 404, 'SUBJECT_NOT_FOUND');
  }
  const subject = subjectRows[0];

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const hasQuestionUpdate =
      Array.isArray(req.body?.question_ids) ||
      Array.isArray(req.body?.questionIds) ||
      req.body?.easy_count !== undefined ||
      req.body?.medium_count !== undefined ||
      req.body?.hard_count !== undefined;

    let questionCount = 0;
    let easyCount = existing.easy_count || 0;
    let mediumCount = existing.medium_count || 0;
    let hardCount = existing.hard_count || 0;

    if (hasQuestionUpdate) {
      const resolved = await resolveExamQuestionIds(conn, normalized.subject_id, req.body);
      questionCount = resolved.questionIds.length;
      easyCount = resolved.easyCount;
      mediumCount = resolved.mediumCount;
      hardCount = resolved.hardCount;

      await conn.query('DELETE FROM exam_questions WHERE exam_id = ?', [examId]);
      const eqValues = resolved.questionIds.map((qid, idx) => [examId, qid, idx + 1]);
      await conn.query('INSERT INTO exam_questions (exam_id, question_id, order_index) VALUES ?', [
        eqValues,
      ]);
    } else {
      const [cntRows] = await conn.query(
        'SELECT COUNT(*) AS cnt FROM exam_questions WHERE exam_id = ?',
        [examId]
      );
      questionCount = Number(cntRows[0]?.cnt || 0);
    }

    await conn.query(
      `UPDATE exams
       SET subject_id = ?, title = ?, description = ?, duration_minutes = ?, pass_score = ?,
           is_published = ?, major_group = ?, exam_session = ?, exam_shift = ?,
           shuffle_questions = ?, shuffle_options = ?, easy_count = ?, medium_count = ?, hard_count = ?,
           anti_cheat = ?, max_tab_switches = ?, max_attempts = ?, open_at = ?, close_at = ?
       WHERE id = ?`,
      [
        normalized.subject_id,
        normalized.title,
        normalized.description,
        normalized.duration_minutes,
        normalized.pass_score,
        normalized.is_published,
        normalized.major_group,
        normalized.exam_session,
        normalized.exam_shift,
        normalized.shuffle_questions,
        normalized.shuffle_options,
        easyCount,
        mediumCount,
        hardCount,
        normalized.anti_cheat,
        normalized.max_tab_switches,
        normalized.max_attempts,
        normalized.open_at,
        normalized.close_at,
        examId,
      ]
    );

    await writeAdminLog(conn, {
      reqUser: req.user,
      actionType: 'UPDATE_EXAM',
      examTitle: normalized.title,
      subjectCode: subject.code,
      details: `Cập nhật đề thi (${questionCount} câu hỏi, ${normalized.duration_minutes} phút)`,
    });

    await conn.commit();

    return res.json({
      success: true,
      message: 'Cập nhật đề thi thành công.',
      data: {
        id: examId,
        ...normalized,
        subject_code: subject.code,
        subject_name: subject.name,
        question_count: questionCount,
      },
    });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
});

/**
 * DELETE /api/exams/:id
 */
export const deleteExam = asyncHandler(async (req, res) => {
  const db = getDb();
  const examId = Number(req.params.id);
  if (!Number.isInteger(examId) || examId <= 0) {
    throw new AppError('ID đề thi không hợp lệ.', 400, 'INVALID_ID');
  }

  const [examRows] = await db.query(
    `SELECT e.id, e.title, s.code AS subject_code
     FROM exams e
     INNER JOIN subjects s ON s.id = e.subject_id
     WHERE e.id = ?
     LIMIT 1`,
    [examId]
  );
  if (!examRows.length) {
    throw new AppError('Không tìm thấy đề thi cần xóa.', 404, 'EXAM_NOT_FOUND');
  }
  const exam = examRows[0];

  const [subRows] = await db.query('SELECT COUNT(*) AS cnt FROM submissions WHERE exam_id = ?', [
    examId,
  ]);
  if (Number(subRows[0]?.cnt || 0) > 0) {
    throw new AppError(
      'Đề thi đã có bài nộp nên không được phép xóa.',
      409,
      'EXAM_HAS_SUBMISSIONS'
    );
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('DELETE FROM exams WHERE id = ?', [examId]);
    await writeAdminLog(conn, {
      reqUser: req.user,
      actionType: 'DELETE_EXAM',
      examTitle: exam.title,
      subjectCode: exam.subject_code,
      details: `Xóa đề thi #${examId}`,
    });
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  return res.json({
    success: true,
    message: 'Đã xóa đề thi.',
    deletedId: examId,
  });
});

/**
 * PATCH /api/exams/:id/reopen
 * Reopens a closed or unpublished exam (allowed even when submissions exist).
 */
export const reopenExam = asyncHandler(async (req, res) => {
  const db = getDb();
  const examId = Number(req.params.id);
  if (!Number.isInteger(examId) || examId <= 0) {
    throw new AppError('ID đề thi không hợp lệ.', 400, 'INVALID_ID');
  }

  const [examRows] = await db.query(
    `SELECT e.*, s.code AS subject_code
     FROM exams e
     INNER JOIN subjects s ON s.id = e.subject_id
     WHERE e.id = ?
     LIMIT 1`,
    [examId]
  );
  if (!examRows.length) {
    throw new AppError('Không tìm thấy đề thi.', 404, 'EXAM_NOT_FOUND');
  }
  const exam = examRows[0];

  const newCloseAt = toMysqlDatetime(req.body?.close_at ?? req.body?.closeAt ?? null);
  const newOpenAt =
    req.body?.open_at !== undefined || req.body?.openAt !== undefined
      ? toMysqlDatetime(req.body?.open_at ?? req.body?.openAt)
      : null;

  if (newCloseAt && new Date(newCloseAt.replace(' ', 'T')) <= new Date()) {
    throw new AppError('Thời gian đóng đề mới phải lớn hơn thời điểm hiện tại.', 400, 'INVALID_CLOSE_AT');
  }

  await db.query(
    `UPDATE exams
     SET is_published = 1,
         open_at = ?,
         close_at = ?
     WHERE id = ?`,
    [newOpenAt, newCloseAt, examId]
  );

  await writeAdminLog(db, {
    reqUser: req.user,
    actionType: 'REOPEN_EXAM',
    examTitle: exam.title,
    subjectCode: exam.subject_code,
    details: newCloseAt
      ? `Mở lại đề thi (đóng lúc ${newCloseAt})`
      : 'Mở lại đề thi đã đóng (mở tự do)',
  });

  const [updatedRows] = await db.query('SELECT * FROM exams WHERE id = ?', [examId]);

  return res.json({
    success: true,
    message: 'Đã mở lại đề thi thành công.',
    data: updatedRows[0],
  });
});

/* ==========================================================================
 * PROCTORING: MONITOR, SUSPEND EXAM, REOPEN ATTEMPT & ADMIN LOGS
 * ========================================================================== */

const resolveTargetContext = async (conn, req) => {
  const paramExamId = Number(req.params.id || req.params.examId || req.body?.exam_id || req.body?.examId);
  const paramUserId = Number(
    req.params.userId || req.body?.user_id || req.body?.userId || req.body?.student_id || req.body?.studentId
  );
  const paramAttemptId = Number(req.params.attemptId || req.body?.attempt_id || req.body?.attemptId);
  const paramSubmissionId = Number(
    req.params.submissionId || req.body?.submission_id || req.body?.submissionId
  );

  let examId = Number.isInteger(paramExamId) && paramExamId > 0 ? paramExamId : null;
  let userId = Number.isInteger(paramUserId) && paramUserId > 0 ? paramUserId : null;
  let attemptId = Number.isInteger(paramAttemptId) && paramAttemptId > 0 ? paramAttemptId : null;
  let submissionId =
    Number.isInteger(paramSubmissionId) && paramSubmissionId > 0 ? paramSubmissionId : null;

  if (attemptId && (!examId || !userId)) {
    const [attRows] = await conn.query('SELECT id, exam_id, user_id FROM exam_attempts WHERE id = ? LIMIT 1', [
      attemptId,
    ]);
    if (!attRows.length) {
      throw new AppError('Không tìm thấy lượt làm bài tương ứng.', 404, 'ATTEMPT_NOT_FOUND');
    }
    examId = examId || Number(attRows[0].exam_id);
    userId = userId || Number(attRows[0].user_id);
  }

  if (submissionId && (!examId || !userId)) {
    const [subRows] = await conn.query(
      'SELECT id, exam_id, student_id FROM submissions WHERE id = ? LIMIT 1',
      [submissionId]
    );
    if (!subRows.length) {
      throw new AppError('Không tìm thấy bài nộp tương ứng.', 404, 'SUBMISSION_NOT_FOUND');
    }
    examId = examId || Number(subRows[0].exam_id);
    userId = userId || Number(subRows[0].student_id);
  }

  if (!examId || !userId) {
    throw new AppError(
      'Thiếu thông tin đề thi (examId) hoặc thí sinh (userId / attemptId).',
      400,
      'MISSING_TARGET_IDENTITY'
    );
  }

  const [examRows] = await conn.query(
    `SELECT e.*, s.code AS subject_code, s.name AS subject_name
     FROM exams e
     INNER JOIN subjects s ON s.id = e.subject_id
     WHERE e.id = ?
     LIMIT 1`,
    [examId]
  );
  if (!examRows.length) {
    throw new AppError('Không tìm thấy đề thi.', 404, 'EXAM_NOT_FOUND');
  }

  const [userRows] = await conn.query(
    'SELECT id, full_name, email, student_code, role FROM users WHERE id = ? LIMIT 1',
    [userId]
  );
  if (!userRows.length) {
    throw new AppError('Không tìm thấy tài khoản thí sinh.', 404, 'STUDENT_NOT_FOUND');
  }

  return {
    exam: examRows[0],
    student: userRows[0],
    examId,
    userId,
    attemptId,
    submissionId,
  };
};

/**
 * GET /api/exams/:id/monitor (and /api/exams/:id/attempts)
 */
export const getExamMonitor = asyncHandler(async (req, res) => {
  const db = getDb();
  const examId = Number(req.params.id);
  if (!Number.isInteger(examId) || examId <= 0) {
    throw new AppError('ID đề thi không hợp lệ.', 400, 'INVALID_ID');
  }

  const [examRows] = await db.query(
    `SELECT e.*, s.code AS subject_code, s.name AS subject_name
     FROM exams e
     INNER JOIN subjects s ON s.id = e.subject_id
     WHERE e.id = ?
     LIMIT 1`,
    [examId]
  );
  if (!examRows.length) {
    throw new AppError('Không tìm thấy đề thi.', 404, 'EXAM_NOT_FOUND');
  }

  const [attempts] = await db.query(
    `SELECT
       ea.*,
       u.full_name,
       u.email,
       u.student_code,
       u.major_group
     FROM exam_attempts ea
     INNER JOIN users u ON u.id = ea.user_id
     WHERE ea.exam_id = ?
     ORDER BY ea.is_suspended DESC, ea.tab_switch_count DESC, ea.started_at DESC`,
    [examId]
  );

  const [submissions] = await db.query(
    `SELECT
       sub.id,
       sub.exam_id,
       sub.student_id,
       sub.score,
       sub.correct_count,
       sub.total_questions,
       sub.time_spent_seconds,
       sub.started_at,
       sub.tab_switch_count,
       sub.unfocused_seconds,
       sub.is_suspended,
       sub.suspend_reason,
       sub.submitted_at,
       u.full_name,
       u.email,
       u.student_code
     FROM submissions sub
     INNER JOIN users u ON u.id = sub.student_id
     WHERE sub.exam_id = ?
     ORDER BY sub.submitted_at DESC`,
    [examId]
  );

  const [violations] = await db.query(
    `SELECT
       ev.*,
       u.full_name,
       u.student_code
     FROM exam_violation_logs ev
     INNER JOIN users u ON u.id = ev.user_id
     WHERE ev.exam_id = ?
     ORDER BY ev.created_at DESC
     LIMIT 200`,
    [examId]
  );

  return res.json({
    success: true,
    exam: examRows[0],
    attempts,
    submissions,
    violations,
  });
});

/**
 * POST /api/exams/:id/suspend (and PATCH /api/exams/:id/attempts/:userId/suspend)
 * Suspends a student's active attempt and/or submission with an explicit reason.
 */
export const suspendAttempt = asyncHandler(async (req, res) => {
  const db = getDb();
  const reason = String(req.body?.reason ?? req.body?.suspend_reason ?? '').trim();
  if (!reason) {
    throw new AppError('Vui lòng nhập lý do đình chỉ bài thi.', 400, 'SUSPEND_REASON_REQUIRED');
  }
  if (reason.length > 255) {
    throw new AppError('Lý do đình chỉ không được vượt quá 255 ký tự.', 400, 'REASON_TOO_LONG');
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const { exam, student, examId, userId, submissionId } = await resolveTargetContext(conn, req);

    const [attemptRows] = await conn.query(
      'SELECT * FROM exam_attempts WHERE exam_id = ? AND user_id = ? LIMIT 1',
      [examId, userId]
    );

    if (attemptRows.length) {
      await conn.query(
        `UPDATE exam_attempts
         SET is_suspended = 1,
             suspend_reason = ?,
             last_violation_at = NOW(),
             last_violation_reason = ?
         WHERE exam_id = ? AND user_id = ?`,
        [reason, reason, examId, userId]
      );
    } else {
      await conn.query(
        `INSERT INTO exam_attempts
           (exam_id, user_id, status, is_suspended, suspend_reason, last_violation_at, last_violation_reason)
         VALUES (?, ?, 'IN_PROGRESS', 1, ?, NOW(), ?)`,
        [examId, userId, reason, reason]
      );
    }

    if (submissionId) {
      await conn.query(
        'UPDATE submissions SET is_suspended = 1, suspend_reason = ? WHERE id = ? AND exam_id = ?',
        [reason, submissionId, examId]
      );
    } else {
      await conn.query(
        `UPDATE submissions
         SET is_suspended = 1, suspend_reason = ?
         WHERE exam_id = ? AND student_id = ?
         ORDER BY id DESC
         LIMIT 1`,
        [reason, examId, userId]
      );
    }

    const studentTag = student.student_code || student.email;
    await writeAdminLog(conn, {
      reqUser: req.user,
      actionType: 'SUSPEND_SUBMISSION',
      examTitle: exam.title,
      subjectCode: exam.subject_code,
      details: `Đình chỉ bài thi của SV ${student.full_name} (${studentTag}) — Lý do: ${reason}`,
    });

    await conn.commit();

    const [updatedAttempts] = await db.query(
      'SELECT * FROM exam_attempts WHERE exam_id = ? AND user_id = ? LIMIT 1',
      [examId, userId]
    );

    const socketPayload = {
      examId,
      userId,
      studentName: student.full_name,
      studentCode: student.student_code,
      isSuspended: true,
      reason,
      suspendedBy: req.user?.full_name || 'Giảng viên',
      timestamp: new Date().toISOString(),
    };
    emitProctorEvent(req, 'exam:suspended', socketPayload);
    emitProctorEvent(req, 'proctor:suspended', socketPayload);

    return res.json({
      success: true,
      message: `Đã đình chỉ bài thi của sinh viên ${student.full_name}.`,
      data: {
        examId,
        userId,
        is_suspended: 1,
        suspend_reason: reason,
        attempt: updatedAttempts[0] || null,
      },
    });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
});

/**
 * POST /api/exams/:id/reopen-attempt (and PATCH /api/exams/:id/attempts/:userId/reopen)
 * Reopens a suspended, dropped, or completed attempt for a student.
 */
export const reopenAttempt = asyncHandler(async (req, res) => {
  const db = getDb();
  const mode = String(req.body?.mode || 'RESUME').trim().toUpperCase();
  if (!['RESUME', 'RESET', 'UNSUSPEND_ONLY'].includes(mode)) {
    throw new AppError('Chế độ mở lại lượt thi không hợp lệ (RESUME | RESET | UNSUSPEND_ONLY).', 400, 'INVALID_MODE');
  }

  const extraMinutes = Math.min(
    180,
    Math.max(0, parseInt(req.body?.extra_minutes ?? req.body?.extraMinutes ?? 0, 10) || 0)
  );
  const resetViolations =
    req.body?.reset_violations !== undefined
      ? Boolean(req.body.reset_violations)
      : req.body?.resetViolations !== undefined
      ? Boolean(req.body.resetViolations)
      : true;
  const clearSubmission =
    req.body?.clear_submission !== undefined
      ? Boolean(req.body.clear_submission)
      : req.body?.clearSubmission !== undefined
      ? Boolean(req.body.clearSubmission)
      : mode !== 'UNSUSPEND_ONLY';
  const reason = String(req.body?.reason ?? '').trim();

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const { exam, student, examId, userId, submissionId } = await resolveTargetContext(conn, req);

    const [attemptRows] = await conn.query(
      `SELECT *, TIMESTAMPDIFF(SECOND, started_at, NOW()) AS elapsed_seconds
       FROM exam_attempts
       WHERE exam_id = ? AND user_id = ?
       LIMIT 1`,
      [examId, userId]
    );

    if (mode !== 'UNSUSPEND_ONLY') {
      if (attemptRows.length) {
        const currentAttempt = attemptRows[0];
        let newStartedAtSql = 'started_at';
        const extraParams = [];
        const durationMins = Number(exam.duration_minutes || 30);

        if (mode === 'RESET') {
          newStartedAtSql = 'NOW()';
        } else if (extraMinutes > 0) {
          newStartedAtSql = 'LEAST(NOW(), DATE_ADD(started_at, INTERVAL ? MINUTE))';
          extraParams.push(extraMinutes);
        } else if (currentAttempt.started_at) {
          const elapsedSecs = Number(currentAttempt.elapsed_seconds || 0);
          if (elapsedSecs >= durationMins * 60) {
            // If time already expired during disconnection/suspension, ensure up to 15 minutes remain
            const fallbackGrant = Math.min(durationMins, 15);
            const elapsedToSet = Math.max(0, durationMins - fallbackGrant);
            newStartedAtSql = 'DATE_SUB(NOW(), INTERVAL ? MINUTE)';
            extraParams.push(elapsedToSet);
          }
        }

        const violationClause = resetViolations
          ? ', tab_switch_count = 0, unfocused_seconds = 0, is_unfocused = 0, last_violation_at = NULL, last_violation_reason = NULL'
          : '';
        const draftClause = mode === 'RESET' ? ', draft_answers_json = NULL, attempt_blueprint_json = NULL' : '';

        await conn.query(
          `UPDATE exam_attempts
           SET status = 'IN_PROGRESS',
               is_suspended = 0,
               suspend_reason = NULL,
               started_at = ${newStartedAtSql}
               ${violationClause}
               ${draftClause}
           WHERE id = ?`,
          [...extraParams, currentAttempt.id]
        );
      } else {
        await conn.query(
          `INSERT INTO exam_attempts (exam_id, user_id, started_at, status, is_suspended)
           VALUES (?, ?, NOW(), 'IN_PROGRESS', 0)`,
          [examId, userId]
        );
      }
    } else if (attemptRows.length) {
      await conn.query(
        `UPDATE exam_attempts
         SET is_suspended = 0,
             suspend_reason = NULL
             ${resetViolations ? ', tab_switch_count = 0, unfocused_seconds = 0, is_unfocused = 0' : ''}
         WHERE id = ?`,
        [attemptRows[0].id]
      );
    }

    let clearedSubmissions = 0;
    if (clearSubmission && mode !== 'UNSUSPEND_ONLY') {
      if (submissionId) {
        const [delRes] = await conn.query(
          'DELETE FROM submissions WHERE id = ? AND exam_id = ? AND student_id = ?',
          [submissionId, examId, userId]
        );
        clearedSubmissions = delRes.affectedRows || 0;
      } else {
        const [delRes] = await conn.query(
          `DELETE FROM submissions
           WHERE exam_id = ? AND student_id = ? AND is_suspended = 1`,
          [examId, userId]
        );
        clearedSubmissions = delRes.affectedRows || 0;
      }
    } else {
      if (submissionId) {
        await conn.query(
          'UPDATE submissions SET is_suspended = 0, suspend_reason = NULL WHERE id = ? AND exam_id = ?',
          [submissionId, examId]
        );
      } else {
        await conn.query(
          'UPDATE submissions SET is_suspended = 0, suspend_reason = NULL WHERE exam_id = ? AND student_id = ? AND is_suspended = 1',
          [examId, userId]
        );
      }
    }

    if (resetViolations) {
      await conn.query(
        `UPDATE exam_violation_logs
         SET status = 'DISMISSED',
             reviewed_by = ?,
             reviewed_by_name = ?,
             reviewed_at = NOW()
         WHERE exam_id = ? AND user_id = ? AND status = 'PENDING'`,
        [
          req.user?.id || null,
          req.user?.full_name || 'Quản trị viên Hệ thống (PTIT)',
          examId,
          userId,
        ]
      );
    }

    const studentTag = student.student_code || student.email;
    const detailSuffix = [
      extraMinutes > 0 ? `+${extraMinutes} phút` : null,
      mode === 'RESET' ? 'làm lại từ đầu' : null,
      reason || null,
    ]
      .filter(Boolean)
      .join(' | ');

    await writeAdminLog(conn, {
      reqUser: req.user,
      actionType: 'UNSUSPEND_SUBMISSION',
      examTitle: exam.title,
      subjectCode: exam.subject_code,
      details: `Gỡ vi phạm & mở lại lượt thi cho SV ${student.full_name} (${studentTag})${
        detailSuffix ? ` (${detailSuffix})` : ''
      }`,
    });

    await conn.commit();

    const [updatedAttempts] = await db.query(
      'SELECT * FROM exam_attempts WHERE exam_id = ? AND user_id = ? LIMIT 1',
      [examId, userId]
    );

    const socketPayload = {
      examId,
      userId,
      mode,
      extraMinutes,
      isSuspended: false,
      reopenedBy: req.user?.full_name || 'Giảng viên',
      timestamp: new Date().toISOString(),
    };
    emitProctorEvent(req, 'exam:reopened', socketPayload);
    emitProctorEvent(req, 'attempt:reopened', socketPayload);

    return res.json({
      success: true,
      message: `Đã mở lại lượt thi cho sinh viên ${student.full_name}.`,
      data: {
        examId,
        userId,
        mode,
        extraMinutes,
        clearedSubmissions,
        attempt: updatedAttempts[0] || null,
      },
    });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
});

/**
 * GET /api/admin/logs (and /api/exams/logs)
 */
export const getAdminLogs = asyncHandler(async (req, res) => {
  const db = getDb();
  const { action_type, subject_code, search, limit = '100' } = req.query;

  const conditions = [];
  const params = [];

  if (action_type) {
    conditions.push('action_type = ?');
    params.push(String(action_type).trim().toUpperCase());
  }
  if (subject_code) {
    conditions.push('subject_code = ?');
    params.push(String(subject_code).trim().toUpperCase());
  }
  if (search) {
    const pattern = `%${String(search).trim()}%`;
    conditions.push('(admin_name LIKE ? OR exam_title LIKE ? OR details LIKE ? OR subject_code LIKE ?)');
    params.push(pattern, pattern, pattern, pattern);
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const limitNum = Math.min(300, Math.max(1, parseInt(limit, 10) || 100));

  const [logs] = await db.query(
    `SELECT * FROM admin_logs ${whereClause} ORDER BY created_at DESC, id DESC LIMIT ?`,
    [...params, limitNum]
  );

  return res.json({
    success: true,
    data: logs,
    logs,
  });
});