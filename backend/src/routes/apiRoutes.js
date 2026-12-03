import express from 'express';
import * as dbModule from '../config/db.js';
import * as authController from '../controllers/authController.js';
import * as userController from '../controllers/userController.js';
import * as submissionController from '../controllers/submissionController.js';
import * as chatController from '../controllers/chatController.js';
import * as authMiddlewareMod from '../middlewares/authMiddleware.js';
import * as csrfMiddlewareMod from '../middlewares/csrfMiddleware.js';
import {
  getSubjects,
  createSubject,
  updateSubject,
  deleteSubject,
  getExams,
  getExamById,
  createExam,
  updateExam,
  deleteExam,
  reopenExam,
  getExamMonitor,
  suspendAttempt,
  reopenAttempt,
  getAdminLogs,
} from '../controllers/examController.js';
import {
  getQuestions,
  getQuestionById,
  createQuestion,
  bulkImportQuestions,
  updateQuestion,
  deleteQuestion,
  bulkDeleteQuestions,
} from '../controllers/questionController.js';
import { AppError, asyncHandler } from '../middlewares/errorMiddleware.js';

const router = express.Router();

/**
 * Safely resolves an Express handler exported by another teammate's module.
 */
const resolveController = (mod, candidateNames, label) => {
  const source = mod?.default && typeof mod.default === 'object' ? { ...mod.default, ...mod } : mod;
  for (const name of candidateNames) {
    if (typeof source?.[name] === 'function') {
      return source[name];
    }
  }
  if (candidateNames.length === 1 && typeof mod?.default === 'function') {
    return mod.default;
  }
  return (req, res, next) =>
    next(new AppError(`Chức năng "${label}" chưa được tích hợp trên hệ thống.`, 501, 'HANDLER_NOT_IMPLEMENTED'));
};

/**
 * Fail-closed resolver for security middlewares (auth & CSRF).
 */
const resolveSecurityMiddleware = (mod, candidateNames, label) => {
  const source = mod?.default && typeof mod.default === 'object' ? { ...mod.default, ...mod } : mod;
  for (const name of candidateNames) {
    if (typeof source?.[name] === 'function') {
      return source[name];
    }
  }
  if (typeof mod?.default === 'function') {
    return mod.default;
  }
  return (req, res, next) =>
    next(new AppError(`Middleware bảo mật "${label}" chưa sẵn sàng.`, 500, 'SECURITY_MIDDLEWARE_MISSING'));
};

const authenticate = resolveSecurityMiddleware(
  authMiddlewareMod,
  ['authenticate', 'authenticateToken', 'verifyToken', 'protect', 'requireAuth', 'authMiddleware'],
  'authMiddleware'
);

const csrfProtect = resolveSecurityMiddleware(
  csrfMiddlewareMod,
  ['csrfProtection', 'verifyCsrf', 'verifyCsrfToken', 'csrfMiddleware', 'protectCsrf'],
  'csrfMiddleware'
);

const requireTeacherOrAdmin = (() => {
  const source =
    authMiddlewareMod?.default && typeof authMiddlewareMod.default === 'object'
      ? { ...authMiddlewareMod.default, ...authMiddlewareMod }
      : authMiddlewareMod;

  const factoryCandidates = ['requireRole', 'authorize', 'authorizeRoles', 'allowRoles', 'hasRole'];
  for (const name of factoryCandidates) {
    if (typeof source?.[name] === 'function') {
      return source[name]('TEACHER', 'ADMIN');
    }
  }

  const directCandidates = ['requireTeacher', 'requireAdmin', 'isTeacherOrAdmin', 'isAdmin'];
  for (const name of directCandidates) {
    if (typeof source?.[name] === 'function') {
      return source[name];
    }
  }

  // Fallback role check grounded on req.user populated by authenticate middleware
  return (req, res, next) => {
    const role = String(req.user?.role || '').toUpperCase();
    if (role === 'TEACHER' || role === 'ADMIN' || req.user?.is_super_admin) {
      return next();
    }
    return next(
      new AppError('Bạn không có quyền truy cập chức năng dành cho giảng viên/quản trị.', 403, 'FORBIDDEN')
    );
  };
})();

const requireSuperAdmin = (() => {
  const source =
    authMiddlewareMod?.default && typeof authMiddlewareMod.default === 'object'
      ? { ...authMiddlewareMod.default, ...authMiddlewareMod }
      : authMiddlewareMod;
  if (typeof source?.requireSuperAdmin === 'function') {
    return source.requireSuperAdmin;
  }
  return (req, res, next) => {
    if (req.user?.is_super_admin) {
      return next();
    }
    return next(
      new AppError('Chỉ Super Admin mới có quyền thực hiện thao tác này.', 403, 'SUPER_ADMIN_REQUIRED')
    );
  };
})();

/* ==========================================================================
 * 1. SYSTEM HEALTH CHECK
 * ========================================================================== */
router.get(
  '/health',
  asyncHandler(async (req, res) => {
    const pool = dbModule.default || dbModule.pool || dbModule.db;
    const db = typeof pool?.promise === 'function' ? pool.promise() : pool;
    let dbStatus = 'disconnected';
    if (db) {
      await db.query('SELECT 1');
      dbStatus = 'connected';
    }
    res.json({
      success: true,
      status: 'OK',
      service: 'PTIT ExamPro API',
      database: dbStatus,
      timestamp: new Date().toISOString(),
    });
  })
);

/* ==========================================================================
 * 2. AUTHENTICATION ROUTES (TV2)
 * ========================================================================== */
const authSendOtp = resolveController(authController, ['sendOtp', 'sendRegisterOtp', 'requestRegisterOtp'], 'sendOtp');
const authVerifyOtp = resolveController(authController, ['verifyOtp', 'verifyRegisterOtp'], 'verifyOtp');
const authRegister = resolveController(authController, ['register', 'registerStudent'], 'register');
const authLogin = resolveController(authController, ['login'], 'login');
const authVerifyLoginOtp = resolveController(authController, ['verifyLoginOtp', 'verifyAdminOtp'], 'verifyLoginOtp');
const authResendLoginOtp = resolveController(authController, ['resendLoginOtp'], 'resendLoginOtp');
const authLogout = resolveController(authController, ['logout'], 'logout');
const authGetMe = resolveController(authController, ['getMe', 'me', 'getCurrentUser'], 'getMe');
const authForgotPassword = resolveController(authController, ['forgotPassword', 'sendResetOtp'], 'forgotPassword');
const authResetPassword = resolveController(authController, ['resetPassword'], 'resetPassword');
const authChangePassword = resolveController(authController, ['changePassword'], 'changePassword');
const issueCsrfToken = resolveController(
  { ...csrfMiddlewareMod, ...authController },
  ['getCsrfToken', 'issueCsrfToken', 'csrfTokenHandler'],
  'getCsrfToken'
);

router.get('/auth/csrf-token', issueCsrfToken);
router.post('/auth/send-otp', authSendOtp);
router.post('/auth/register/send-otp', authSendOtp);
router.post('/auth/verify-otp', authVerifyOtp);
router.post('/auth/register', authRegister);
router.post('/auth/login', authLogin);
router.post('/auth/verify-login-otp', authVerifyLoginOtp);
router.post('/auth/login/verify-otp', authVerifyLoginOtp);
router.post('/auth/resend-login-otp', authResendLoginOtp);
router.post('/auth/forgot-password', authForgotPassword);
router.post('/auth/reset-password', authResetPassword);
router.get('/auth/me', authenticate, authGetMe);
router.post('/auth/logout', authenticate, csrfProtect, authLogout);
router.post('/auth/change-password', authenticate, csrfProtect, authChangePassword);

/* ==========================================================================
 * 3. USER & ADMIN ACCOUNT MANAGEMENT ROUTES (TV2) + ADMIN LOGS (TV3)
 * ========================================================================== */
const userGetAll = resolveController(userController, ['getUsers', 'listUsers', 'getAllUsers'], 'getUsers');
const userGetProfile = resolveController(userController, ['getProfile', 'getMe'], 'getProfile');
const userUpdateProfile = resolveController(userController, ['updateProfile'], 'updateProfile');
const userCreateAdmin = resolveController(userController, ['createAdmin', 'createTeacher'], 'createAdmin');
const userApproveAdmin = resolveController(
  userController,
  ['approveFirstLogin', 'approveAdmin', 'approvePendingLogin'],
  'approveFirstLogin'
);
const userToggleLock = resolveController(
  userController,
  ['toggleUserLock', 'toggleLock', 'unlockUser', 'updateUserStatus'],
  'toggleUserLock'
);

router.get('/users/profile', authenticate, userGetProfile);
router.put('/users/profile', authenticate, csrfProtect, userUpdateProfile);
router.get('/users', authenticate, requireTeacherOrAdmin, userGetAll);
router.post('/users/admins', authenticate, requireTeacherOrAdmin, requireSuperAdmin, csrfProtect, userCreateAdmin);
router.patch('/users/:id/approve', authenticate, requireTeacherOrAdmin, requireSuperAdmin, csrfProtect, userApproveAdmin);
router.post('/users/:id/approve-first-login', authenticate, requireTeacherOrAdmin, requireSuperAdmin, csrfProtect, userApproveAdmin);
router.patch('/users/:id/lock', authenticate, requireTeacherOrAdmin, csrfProtect, userToggleLock);

router.get('/admin/logs', authenticate, requireTeacherOrAdmin, getAdminLogs);

/* ==========================================================================
 * 4. SUBJECT MANAGEMENT ROUTES (TV3)
 * ========================================================================== */
router.get('/subjects', authenticate, getSubjects);
router.post('/subjects', authenticate, requireTeacherOrAdmin, csrfProtect, createSubject);
router.put('/subjects/:id', authenticate, requireTeacherOrAdmin, csrfProtect, updateSubject);
router.delete('/subjects/:id', authenticate, requireTeacherOrAdmin, csrfProtect, deleteSubject);

/* ==========================================================================
 * 5. QUESTION BANK ROUTES (TV3)
 * ========================================================================== */
router.get('/questions', authenticate, requireTeacherOrAdmin, getQuestions);
router.get('/questions/:id', authenticate, requireTeacherOrAdmin, getQuestionById);
router.post('/questions', authenticate, requireTeacherOrAdmin, csrfProtect, createQuestion);
router.post('/questions/import', authenticate, requireTeacherOrAdmin, csrfProtect, bulkImportQuestions);
router.post('/questions/bulk', authenticate, requireTeacherOrAdmin, csrfProtect, bulkImportQuestions);
router.post('/questions/bulk-delete', authenticate, requireTeacherOrAdmin, csrfProtect, bulkDeleteQuestions);
router.put('/questions/:id', authenticate, requireTeacherOrAdmin, csrfProtect, updateQuestion);
router.delete('/questions/:id', authenticate, requireTeacherOrAdmin, csrfProtect, deleteQuestion);

/* ==========================================================================
 * 6. EXAM MANAGEMENT, PREVIEW, SUSPEND & REOPEN ATTEMPT ROUTES (TV3 + TV1)
 * ========================================================================== */
const subStartExam = resolveController(submissionController, ['startExam', 'beginExam', 'enterExam'], 'startExam');
const subSaveDraft = resolveController(submissionController, ['saveDraft', 'saveDraftAnswers', 'autosaveDraft'], 'saveDraft');
const subSubmitExam = resolveController(submissionController, ['submitExam', 'createSubmission'], 'submitExam');
const subReportViolation = resolveController(
  submissionController,
  ['reportViolation', 'logViolation', 'recordViolation'],
  'reportViolation'
);
const subGetExamSubmissions = resolveController(
  submissionController,
  ['getExamSubmissions', 'getSubmissionsByExam'],
  'getExamSubmissions'
);
const subGetMySubmissions = resolveController(
  submissionController,
  ['getMySubmissions', 'getMyHistory', 'getStudentSubmissions'],
  'getMySubmissions'
);
const subGetSubmissionById = resolveController(
  submissionController,
  ['getSubmissionById', 'getSubmissionDetail'],
  'getSubmissionById'
);
const subReviewViolation = resolveController(
  submissionController,
  ['reviewViolation', 'updateViolationStatus'],
  'reviewViolation'
);

router.get('/exams', authenticate, getExams);
router.get('/exams/logs', authenticate, requireTeacherOrAdmin, getAdminLogs);
router.get('/exams/:id', authenticate, getExamById);
router.post('/exams', authenticate, requireTeacherOrAdmin, csrfProtect, createExam);
router.put('/exams/:id', authenticate, requireTeacherOrAdmin, csrfProtect, updateExam);
router.delete('/exams/:id', authenticate, requireTeacherOrAdmin, csrfProtect, deleteExam);
router.patch('/exams/:id/reopen', authenticate, requireTeacherOrAdmin, csrfProtect, reopenExam);
router.post('/exams/:id/reopen', authenticate, requireTeacherOrAdmin, csrfProtect, reopenExam);

// Proctoring & Attempt control (TV3)
router.get('/exams/:id/monitor', authenticate, requireTeacherOrAdmin, getExamMonitor);
router.get('/exams/:id/attempts', authenticate, requireTeacherOrAdmin, getExamMonitor);
router.post('/exams/:id/suspend', authenticate, requireTeacherOrAdmin, csrfProtect, suspendAttempt);
router.patch('/exams/:id/attempts/:userId/suspend', authenticate, requireTeacherOrAdmin, csrfProtect, suspendAttempt);
router.post('/exams/:id/reopen-attempt', authenticate, requireTeacherOrAdmin, csrfProtect, reopenAttempt);
router.patch('/exams/:id/attempts/:userId/reopen', authenticate, requireTeacherOrAdmin, csrfProtect, reopenAttempt);

router.post('/attempts/:attemptId/suspend', authenticate, requireTeacherOrAdmin, csrfProtect, suspendAttempt);
router.post('/attempts/:attemptId/reopen', authenticate, requireTeacherOrAdmin, csrfProtect, reopenAttempt);

// Student Exam Taking & Submission routes (TV1)
router.post('/exams/:id/start', authenticate, csrfProtect, subStartExam);
router.put('/exams/:id/draft', authenticate, csrfProtect, subSaveDraft);
router.post('/exams/:id/draft', authenticate, csrfProtect, subSaveDraft);
router.post('/exams/:id/submit', authenticate, csrfProtect, subSubmitExam);
router.post('/exams/:id/violations', authenticate, csrfProtect, subReportViolation);
router.get('/exams/:id/submissions', authenticate, requireTeacherOrAdmin, subGetExamSubmissions);

router.get('/submissions/my', authenticate, subGetMySubmissions);
router.get('/submissions/history', authenticate, subGetMySubmissions);
router.get('/submissions/:id', authenticate, subGetSubmissionById);
router.patch('/submissions/:id/suspend', authenticate, requireTeacherOrAdmin, csrfProtect, suspendAttempt);
router.post('/submissions/:id/suspend', authenticate, requireTeacherOrAdmin, csrfProtect, suspendAttempt);
router.patch('/submissions/:id/reopen', authenticate, requireTeacherOrAdmin, csrfProtect, reopenAttempt);
router.post('/submissions/:id/reopen', authenticate, requireTeacherOrAdmin, csrfProtect, reopenAttempt);
router.patch('/violations/:id/review', authenticate, requireTeacherOrAdmin, csrfProtect, subReviewViolation);

/* ==========================================================================
 * 7. AI LEARNING CHATBOT ROUTE (TV4)
 * ========================================================================== */
const chatAsk = resolveController(chatController, ['askChatbot', 'chat', 'sendMessage', 'handleChat'], 'chatController');
router.post('/chat', authenticate, csrfProtect, chatAsk);
router.post('/chat/ask', authenticate, csrfProtect, chatAsk);

export default router;