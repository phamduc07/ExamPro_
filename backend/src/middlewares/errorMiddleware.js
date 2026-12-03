/**
 * Centralized Error Handling & Async Wrapper Middleware for PTIT ExamPro
 */

export class AppError extends Error {
  constructor(message, statusCode = 500, code = null, details = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.status = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

/**
 * Wrap async Express route handlers so rejected promises automatically pass to next(err).
 */
export const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

/**
 * 404 Not Found middleware for unmatched API routes.
 */
export const notFound = (req, res, next) => {
  next(
    new AppError(
      `Không tìm thấy đường dẫn API: ${req.method} ${req.originalUrl}`,
      404,
      'ROUTE_NOT_FOUND'
    )
  );
};

export const notFoundHandler = notFound;

const mapKnownError = (err) => {
  if (err instanceof AppError) {
    return {
      statusCode: err.statusCode || 500,
      message: err.message,
      code: err.code || 'APP_ERROR',
      details: err.details || null,
    };
  }

  // Malformed JSON body
  if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400 && 'body' in err)) {
    return {
      statusCode: 400,
      message: 'Dữ liệu JSON gửi lên không hợp lệ.',
      code: 'INVALID_JSON',
      details: null,
    };
  }

  // CSRF Token errors
  if (err?.code === 'EBADCSRFTOKEN') {
    return {
      statusCode: 403,
      message: 'Phiên làm việc hoặc mã xác thực CSRF không hợp lệ. Vui lòng tải lại trang.',
      code: 'INVALID_CSRF_TOKEN',
      details: null,
    };
  }

  // JWT errors
  if (err?.name === 'JsonWebTokenError') {
    return {
      statusCode: 401,
      message: 'Token xác thực không hợp lệ.',
      code: 'INVALID_TOKEN',
      details: null,
    };
  }

  if (err?.name === 'TokenExpiredError') {
    return {
      statusCode: 401,
      message: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
      code: 'TOKEN_EXPIRED',
      details: null,
    };
  }

  // MySQL / TiDB error codes
  switch (err?.code) {
    case 'ER_DUP_ENTRY':
      return {
        statusCode: 409,
        message: 'Dữ liệu đã tồn tại trong hệ thống (trùng khóa duy nhất).',
        code: 'DUPLICATE_ENTRY',
        details: null,
      };
    case 'ER_NO_REFERENCED_ROW':
    case 'ER_NO_REFERENCED_ROW_2':
      return {
        statusCode: 400,
        message: 'Dữ liệu tham chiếu không tồn tại hoặc đã bị xóa.',
        code: 'FOREIGN_KEY_NOT_FOUND',
        details: null,
      };
    case 'ER_ROW_IS_REFERENCED':
    case 'ER_ROW_IS_REFERENCED_2':
      return {
        statusCode: 409,
        message: 'Dữ liệu đang được sử dụng ở mục khác nên không thể xóa.',
        code: 'RESOURCE_IN_USE',
        details: null,
      };
    case 'ER_DATA_TOO_LONG':
      return {
        statusCode: 400,
        message: 'Dữ liệu nhập vào vượt quá độ dài cho phép.',
        code: 'DATA_TOO_LONG',
        details: null,
      };
    case 'ER_TRUNCATED_WRONG_VALUE':
    case 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD':
    case 'ER_BAD_FIELD_ERROR':
      return {
        statusCode: 400,
        message: 'Định dạng dữ liệu không hợp lệ.',
        code: 'INVALID_DATA_FORMAT',
        details: null,
      };
    case 'ECONNREFUSED':
    case 'PROTOCOL_CONNECTION_LOST':
    case 'ETIMEDOUT':
      return {
        statusCode: 503,
        message: 'Không thể kết nối tới cơ sở dữ liệu. Vui lòng thử lại sau.',
        code: 'DB_UNAVAILABLE',
        details: null,
      };
    default:
      break;
  }

  const statusCode = Number(err?.statusCode || err?.status) || 500;
  return {
    statusCode,
    message:
      statusCode >= 500 && process.env.NODE_ENV === 'production'
        ? 'Đã xảy ra lỗi hệ thống nội bộ. Vui lòng thử lại sau.'
        : err?.message || 'Đã xảy ra lỗi hệ thống nội bộ.',
    code: err?.code || (statusCode >= 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_ERROR'),
    details: err?.details || null,
  };
};

/**
 * Global Express error-handling middleware (must declare 4 parameters: err, req, res, next).
 */
export const errorHandler = (err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  const normalized = mapKnownError(err);

  if (normalized.statusCode >= 500) {
    console.error(`[ERROR] ${req.method} ${req.originalUrl}:`, err);
  }

  const payload = {
    success: false,
    message: normalized.message,
    code: normalized.code,
  };

  if (normalized.details) {
    payload.details = normalized.details;
  }

  if (process.env.NODE_ENV === 'development' && err?.stack) {
    payload.stack = err.stack;
  }

  return res.status(normalized.statusCode).json(payload);
};

export const errorMiddleware = errorHandler;
export default errorHandler;