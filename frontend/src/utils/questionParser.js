/**
 * Automatic raw text -> structured multiple-choice question parser for PTIT ExamPro
 * Supports Vietnamese & English question templates, multi-line content, inline options,
 * starred/bracketed answers (*A.), per-question answer lines, and trailing answer keys.
 */

export const SAMPLE_QUESTION_TEMPLATE = `Câu 1: Trong React Router v6, component nào được dùng để hiển thị route con bên trong Layout? [Dễ]
A. <Switch />
B. <Outlet />
C. <RouterView />
D. <ChildRoute />
Đáp án: B
Giải thích: <Outlet /> đóng vai trò placeholder để render các route con tương ứng với URL hiện tại.

Câu 2: Mệnh đề nào trong SQL dùng để lọc kết quả sau khi đã gom nhóm bằng GROUP BY? [Trung bình]
A. WHERE
B. ORDER BY
C. HAVING
D. LIMIT
Đáp án: C
Giải thích: WHERE lọc bản ghi trước khi nhóm, còn HAVING lọc trên nhóm sau khi tổng hợp.

Câu 3: Middleware xử lý lỗi tập trung trong Express.js cần khai báo đủ bao nhiêu tham số? [Khó]
A. 2 tham số (req, res)
B. 3 tham số (req, res, next)
C. 4 tham số (err, req, res, next)
D. 1 tham số (err)
Đáp án: C
Giải thích: Express nhận diện error middleware thông qua đúng 4 tham số (err, req, res, next).`;

const DIFFICULTY_TAGS = [
  { regex: /\[(?:dễ|de|easy)\]|\((?:dễ|de|easy)\)/i, value: 'EASY' },
  { regex: /\[(?:trung bình|trung binh|tb|medium)\]|\((?:trung bình|trung binh|tb|medium)\)/i, value: 'MEDIUM' },
  { regex: /\[(?:khó|kho|hard)\]|\((?:khó|kho|hard)\)/i, value: 'HARD' },
];

export const normalizeDifficultyText = (raw) => {
  const str = String(raw || '').trim().toLowerCase();
  if (!str) return 'MEDIUM';
  if (/^(dễ|de|easy|e|1)$/.test(str)) return 'EASY';
  if (/^(trung\s*bình|trung\s*binh|tb|vừa|vua|medium|m|2)$/.test(str)) return 'MEDIUM';
  if (/^(khó|kho|hard|h|3)$/.test(str)) return 'HARD';
  return 'MEDIUM';
};

const extractDifficultyTag = (text) => {
  let cleaned = String(text || '');
  let found = null;
  for (const tag of DIFFICULTY_TAGS) {
    if (tag.regex.test(cleaned)) {
      found = tag.value;
      cleaned = cleaned.replace(tag.regex, '').trim();
    }
  }
  return { cleaned, difficulty: found };
};

const QUESTION_PREFIX_RE = /^(?:câu(?:\s+hỏi)?|cau(?:\s+hoi)?|bài|bai|question|q)\s*(\d+)\s*(?:[:.)\-]|$)\s*(.*)$/i;
const NUMERIC_PREFIX_RE = /^(\d{1,3})\s*[.)]\s+(.+)$/;
const OPTION_LINE_RE = /^(\*?\s*(?:\[\s*[xX*]\s*\]\s*)?)?(?:\(([A-Da-d])\)|([A-Da-d])\s*\*?\s*[.):])\s*(.*)$/;
const ANSWER_LINE_RE = /^(?:đáp\s*án(?:\s*đúng)?|dap\s*an(?:\s*dung)?|answer|ans|đ\.?a|key)\s*[:.\-=]?\s*([A-Da-d])\b/i;
const ANSWER_KEY_HEADER_RE = /^(?:bảng\s*)?(?:đáp\s*án|dap\s*an|answer\s*key|key)\s*[:\-]?\s*$/i;
const DIFFICULTY_LINE_RE = /^(?:mức\s*độ|muc\s*do|độ\s*khó|do\s*kho|difficulty|level)\s*[:.\-]\s*(.+)$/i;
const EXPLANATION_LINE_RE = /^(?:giải\s*thích|giai\s*thich|hướng\s*dẫn|huong\s*dan|explanation|note)\s*[:.\-]\s*(.*)$/i;

/**
 * Splits a single line containing multiple options like:
 * "A. Option 1   B. Option 2   C. Option 3   D. Option 4"
 */
const expandInlineOptions = (line) => {
  const trimmed = line.trim();
  if (!OPTION_LINE_RE.test(trimmed)) {
    return [line];
  }
  const matches = [...trimmed.matchAll(/(?:^|\s{1,})(?=(?:\*?\s*(?:\[\s*[xX*]\s*\]\s*)?)?(?:\([A-Da-d]\)|[A-Da-d]\s*\*?\s*[.):])\s+)/g)];
  if (matches.length <= 1) {
    return [line];
  }

  const parts = [];
  for (let i = 0; i < matches.length; i += 1) {
    const start = matches[i].index;
    const end = i + 1 < matches.length ? matches[i + 1].index : trimmed.length;
    const slice = trimmed.slice(start, end).trim();
    if (slice) parts.push(slice);
  }
  return parts.length ? parts : [line];
};

const parseTrailingAnswerKey = (lines) => {
  const keyMap = new Map();
  let keyStartIndex = -1;

  for (let i = 0; i < lines.length; i += 1) {
    if (ANSWER_KEY_HEADER_RE.test(lines[i].trim())) {
      const remaining = lines.slice(i + 1).join(' ');
      if (/\b\d{1,3}\s*[:.)\-]\s*[A-Da-d]\b/.test(remaining)) {
        keyStartIndex = i;
        break;
      }
    }
  }

  if (keyStartIndex === -1) {
    return { bodyLines: lines, keyMap };
  }

  const keyText = lines.slice(keyStartIndex + 1).join(' ');
  const pairRegex = /(?:câu\s*)?(\d{1,3})\s*[:.)\-]\s*([A-Da-d])\b/gi;
  let match;
  while ((match = pairRegex.exec(keyText)) !== null) {
    keyMap.set(Number(match[1]), match[2].toUpperCase());
  }

  return {
    bodyLines: lines.slice(0, keyStartIndex),
    keyMap,
  };
};

export const validateQuestionItem = (q) => {
  const errors = [];
  if (!String(q?.content || '').trim()) {
    errors.push('Thiếu nội dung câu hỏi');
  }
  if (!String(q?.option_a || '').trim()) errors.push('Thiếu phương án A');
  if (!String(q?.option_b || '').trim()) errors.push('Thiếu phương án B');
  if (!String(q?.option_c || '').trim()) errors.push('Thiếu phương án C');
  if (!String(q?.option_d || '').trim()) errors.push('Thiếu phương án D');
  if (!['A', 'B', 'C', 'D'].includes(String(q?.correct_answer || '').toUpperCase())) {
    errors.push('Thiếu hoặc sai định dạng đáp án đúng (A/B/C/D)');
  }
  return {
    isValid: errors.length === 0,
    errors,
  };
};

/**
 * Parses raw text into an array of structured question objects.
 * Returns `{ questions, validQuestions, invalidQuestions, summary }`.
 */
export const parseQuestionsFromText = (rawText) => {
  const normalizedText = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();

  if (!normalizedText) {
    return {
      questions: [],
      validQuestions: [],
      invalidQuestions: [],
      summary: { total: 0, valid: 0, invalid: 0 },
    };
  }

  const rawLines = normalizedText.split('\n');
  const { bodyLines, keyMap } = parseTrailingAnswerKey(rawLines);

  const questions = [];
  let current = null;
  let activeField = null; // 'content' | 'option_a' | 'option_b' | 'option_c' | 'option_d' | 'explanation'
  let sawBlankLine = false;

  const finalizeCurrent = () => {
    if (!current) return;
    if (!current.correct_answer && keyMap.has(current.index)) {
      current.correct_answer = keyMap.get(current.index);
    }

    const { cleaned, difficulty } = extractDifficultyTag(current.content);
    current.content = cleaned.trim();
    if (difficulty && !current._explicitDifficulty) {
      current.difficulty = difficulty;
    }

    current.option_a = current.option_a.trim();
    current.option_b = current.option_b.trim();
    current.option_c = current.option_c.trim();
    current.option_d = current.option_d.trim();
    current.explanation = current.explanation.trim();

    const validation = validateQuestionItem(current);
    const { _explicitDifficulty, ...cleanQuestion } = current;
    questions.push({
      ...cleanQuestion,
      isValid: validation.isValid,
      errors: validation.errors,
    });

    current = null;
    activeField = null;
  };

  const startNewQuestion = (explicitNum, initialContent) => {
    finalizeCurrent();
    const index = explicitNum || questions.length + 1;
    current = {
      index,
      content: String(initialContent || '').trim(),
      option_a: '',
      option_b: '',
      option_c: '',
      option_d: '',
      correct_answer: '',
      difficulty: 'MEDIUM',
      explanation: '',
      _explicitDifficulty: false,
    };
    activeField = 'content';
  };

  const expandedLines = [];
  for (const line of bodyLines) {
    expandedLines.push(...expandInlineOptions(line));
  }

  for (const rawLine of expandedLines) {
    const trimmed = rawLine.trim();

    if (!trimmed) {
      sawBlankLine = true;
      continue;
    }

    // 1. Explicit "Câu X:" / "Question X:" header
    const qMatch = trimmed.match(QUESTION_PREFIX_RE);
    if (qMatch) {
      startNewQuestion(Number(qMatch[1]), qMatch[2]);
      sawBlankLine = false;
      continue;
    }

    // 2. Numeric prefix "1." or "1)" when starting or after options/blank line
    const numMatch = trimmed.match(NUMERIC_PREFIX_RE);
    if (
      numMatch &&
      (!current ||
        (sawBlankLine && (current.option_a || current.option_b)) ||
        Boolean(current.option_d) ||
        Boolean(current.correct_answer))
    ) {
      startNewQuestion(Number(numMatch[1]), numMatch[2]);
      sawBlankLine = false;
      continue;
    }

    // If text starts directly without a question prefix, initialize first question
    if (!current) {
      startNewQuestion(1, '');
    }

    // 3. Answer line ("Đáp án: B")
    const ansMatch = trimmed.match(ANSWER_LINE_RE);
    if (ansMatch) {
      current.correct_answer = ansMatch[1].toUpperCase();
      activeField = null;
      sawBlankLine = false;
      continue;
    }

    // 4. Difficulty line ("Mức độ: Khó")
    const diffMatch = trimmed.match(DIFFICULTY_LINE_RE);
    if (diffMatch) {
      current.difficulty = normalizeDifficultyText(diffMatch[1]);
      current._explicitDifficulty = true;
      activeField = null;
      sawBlankLine = false;
      continue;
    }

    // 5. Explanation line ("Giải thích: ...")
    const expMatch = trimmed.match(EXPLANATION_LINE_RE);
    if (expMatch) {
      current.explanation = expMatch[1].trim();
      activeField = 'explanation';
      sawBlankLine = false;
      continue;
    }

    // 6. Option line ("A. ...", "*B. ...", "(C) ...")
    const optMatch = trimmed.match(OPTION_LINE_RE);
    if (optMatch) {
      const prefixFlag = optMatch[1] || '';
      const letter = (optMatch[2] || optMatch[3] || '').toUpperCase();
      let optText = (optMatch[4] || '').trim();
      const hasStarMarker =
        prefixFlag.includes('*') ||
        /^[A-Da-d]\s*\*/.test(trimmed) ||
        /^\[x\]/i.test(prefixFlag.trim());

      if (!hasStarMarker && /^\*\s+/.test(optText)) {
        optText = optText.replace(/^\*\s+/, '').trim();
        current.correct_answer = letter;
      } else if (hasStarMarker) {
        current.correct_answer = letter;
      }

      const field = `option_${letter.toLowerCase()}`;
      current[field] = optText;
      activeField = field;
      sawBlankLine = false;
      continue;
    }

    // 7. Continuation line for active field (supports multi-line code snippets & stems)
    if (activeField) {
      current[activeField] = current[activeField]
        ? `${current[activeField]}\n${trimmed}`
        : trimmed;
    } else if (!current.option_a) {
      current.content = current.content ? `${current.content}\n${trimmed}` : trimmed;
      activeField = 'content';
    }
    sawBlankLine = false;
  }

  finalizeCurrent();

  const validQuestions = questions.filter((q) => q.isValid);
  const invalidQuestions = questions.filter((q) => !q.isValid);

  return {
    questions,
    validQuestions,
    invalidQuestions,
    summary: {
      total: questions.length,
      valid: validQuestions.length,
      invalid: invalidQuestions.length,
    },
  };
};

export const formatQuestionsToText = (questions = []) =>
  questions
    .map((q, idx) => {
      const diffMap = { EASY: 'Dễ', MEDIUM: 'Trung bình', HARD: 'Khó' };
      const lines = [
        `Câu ${idx + 1}: ${q.content} [${diffMap[q.difficulty] || 'Trung bình'}]`,
        `A. ${q.option_a}`,
        `B. ${q.option_b}`,
        `C. ${q.option_c}`,
        `D. ${q.option_d}`,
        `Đáp án: ${q.correct_answer}`,
      ];
      if (q.explanation) {
        lines.push(`Giải thích: ${q.explanation}`);
      }
      return lines.join('\n');
    })
    .join('\n\n');