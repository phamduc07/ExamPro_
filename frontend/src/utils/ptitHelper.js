/**
 * Shared formatting, validation & domain utilities for PTIT ExamPro
 */

export const MAJOR_GROUPS = {
  ALL: 'Tất cả khối ngành',
  KY_THUAT: 'Khối Kỹ thuật',
  KINH_TE: 'Khối Kinh tế',
};

export const DIFFICULTY_LEVELS = {
  EASY: {
    key: 'EASY',
    label: 'Dễ',
    badgeClass: 'ptit-badge ptit-badge--easy',
  },
  MEDIUM: {
    key: 'MEDIUM',
    label: 'Trung bình',
    badgeClass: 'ptit-badge ptit-badge--medium',
  },
  HARD: {
    key: 'HARD',
    label: 'Khó',
    badgeClass: 'ptit-badge ptit-badge--hard',
  },
};

export const ADMIN_ACTION_LABELS = {
  CREATE_EXAM: 'Tạo đề thi',
  UPDATE_EXAM: 'Cập nhật đề thi',
  DELETE_EXAM: 'Xóa đề thi',
  REOPEN_EXAM: 'Mở lại đề thi',
  SUSPEND_SUBMISSION: 'Đình chỉ bài thi',
  UNSUSPEND_SUBMISSION: 'Mở lại lượt thi / Gỡ đình chỉ',
  CREATE_ADMIN: 'Cấp quyền Admin',
};

export const getMajorGroupLabel = (majorGroup) => {
  const key = String(majorGroup || 'ALL').toUpperCase();
  return MAJOR_GROUPS[key] || MAJOR_GROUPS.ALL;
};

export const getDifficultyMeta = (difficulty) => {
  const key = String(difficulty || 'MEDIUM').toUpperCase();
  return DIFFICULTY_LEVELS[key] || DIFFICULTY_LEVELS.MEDIUM;
};

export const getRoleLabel = (role, isSuperAdmin = false) => {
  if (isSuperAdmin) return 'Super Admin';
  const normalized = String(role || '').toUpperCase();
  if (normalized === 'TEACHER') return 'Giảng viên';
  if (normalized === 'ADMIN') return 'Quản trị viên';
  return 'Sinh viên';
};

export const getAdminActionLabel = (actionType) => {
  const key = String(actionType || '').toUpperCase();
  return ADMIN_ACTION_LABELS[key] || actionType || 'Thao tác hệ thống';
};

export const isTeacherOrAdmin = (user) => {
  if (!user) return false;
  const role = String(user.role || '').toUpperCase();
  return role === 'TEACHER' || role === 'ADMIN' || Boolean(user.is_super_admin);
};

export const normalizeStudentCode = (code) => String(code || '').trim().toUpperCase();

export const isValidPtitStudentCode = (code) => {
  const normalized = normalizeStudentCode(code);
  return /^[BN]\d{2}[A-Z]{2,5}\d{3,4}$/.test(normalized);
};

const parseSafeDate = (value) => {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const str = String(value).trim();
  if (!str) return null;
  // Normalize MySQL "YYYY-MM-DD HH:mm:ss" format cleanly
  const normalized = /^\d{4}-\d{2}-\d{2}\s\d{2}:\d{2}/.test(str)
    ? str.replace(' ', 'T')
    : str;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

export const formatDateTime = (value, includeSeconds = false) => {
  const date = parseSafeDate(value);
  if (!date) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  const d = `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
  const t = includeSeconds
    ? `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    : `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return `${d} ${t}`;
};

export const toDateTimeLocalValue = (value) => {
  const date = parseSafeDate(value);
  if (!date) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
};

export const formatDuration = (minutes) => {
  const mins = Number(minutes);
  if (!Number.isFinite(mins) || mins <= 0) return '0 phút';
  if (mins < 60) return `${mins} phút`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hours} giờ ${rem} phút` : `${hours} giờ`;
};

export const formatSeconds = (totalSeconds) => {
  const secs = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  const rem = secs % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${pad(hours)}:${pad(mins)}:${pad(rem)}`;
  }
  return `${pad(mins)}:${pad(rem)}`;
};

export const formatScore = (score, digits = 2) => {
  if (score === null || score === undefined || score === '') return '—';
  const num = Number(score);
  if (!Number.isFinite(num)) return '—';
  return num.toFixed(digits);
};

export const getExamStatus = (exam, nowInput = new Date()) => {
  if (!exam) {
    return { code: 'DRAFT', label: 'Bản nháp', badgeClass: 'ptit-badge ptit-badge--draft' };
  }
  if (!Number(exam.is_published)) {
    return { code: 'DRAFT', label: 'Chưa xuất bản', badgeClass: 'ptit-badge ptit-badge--draft' };
  }
  const now = parseSafeDate(nowInput) || new Date();
  const openAt = parseSafeDate(exam.open_at);
  const closeAt = parseSafeDate(exam.close_at);

  if (openAt && now < openAt) {
    return { code: 'UPCOMING', label: 'Sắp mở', badgeClass: 'ptit-badge ptit-badge--upcoming' };
  }
  if (closeAt && now > closeAt) {
    return { code: 'CLOSED', label: 'Đã đóng', badgeClass: 'ptit-badge ptit-badge--closed' };
  }
  return { code: 'OPEN', label: 'Đang mở', badgeClass: 'ptit-badge ptit-badge--open' };
};

export const getApiErrorMessage = (
  error,
  fallbackMessage = 'Có lỗi xảy ra khi kết nối máy chủ. Vui lòng thử lại.'
) => {
  if (!error) return fallbackMessage;
  const serverMsg = error?.response?.data?.message || error?.response?.data?.error;
  if (typeof serverMsg === 'string' && serverMsg.trim()) {
    return serverMsg.trim();
  }
  if (typeof error?.message === 'string' && error.message.trim() && !error.message.startsWith('Request failed')) {
    return error.message.trim();
  }
  return fallbackMessage;
};

export const truncateText = (text, maxLength = 120) => {
  const clean = String(text || '').trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
};

export const shuffleArray = (items = []) => {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};