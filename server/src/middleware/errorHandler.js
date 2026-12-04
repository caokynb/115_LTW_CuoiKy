const AppError = require('../utils/AppError');

const notFound = (req, res, next) => {
  next(new AppError(`Không tìm thấy tài nguyên: ${req.method} ${req.originalUrl}`, 404));
};

const handleCastErrorDB = (err) => {
  const message = `Giá trị không hợp lệ cho trường ${err.path}: ${err.value}`;
  return new AppError(message, 400);
};

const handleDuplicateFieldsDB = (err) => {
  const field = Object.keys(err.keyValue || {})[0] || 'dữ liệu';
  const value = err.keyValue ? err.keyValue[field] : '';
  const message = `Trường '${field}' đã tồn tại giá trị '${value}'. Vui lòng chọn giá trị khác!`;
  const statusCode = field === 'email' ? 400 : 409;
  return new AppError(message, statusCode);
};

const handleValidationErrorDB = (err) => {
  const errors = Object.values(err.errors).map((el) => el.message);
  const message = `Dữ liệu không hợp lệ: ${errors.join('. ')}`;
  return new AppError(message, 400);
};

const handleJWTError = () =>
  new AppError('Mã xác thực (Token) không hợp lệ. Vui lòng đăng nhập lại!', 401);

const handleJWTExpiredError = () =>
  new AppError('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại!', 401);

const sendErrorDev = (err, res) => {
  res.status(err.statusCode).json({
    success: false,
    status: err.status,
    message: err.message,
    error: err,
    stack: err.stack,
  });
};

const sendErrorProd = (err, res) => {
  if (err.isOperational) {
    return res.status(err.statusCode).json({
      success: false,
      status: err.status,
      message: err.message,
    });
  }

  console.error('[UNEXPECTED ERROR]', err);
  return res.status(500).json({
    success: false,
    status: 'error',
    message: 'Đã xảy ra sự cố từ máy chủ. Vui lòng thử lại sau!',
  });
};

const errorHandler = (err, req, res, next) => {
  let error = err;

  if (
    err.type === 'entity.parse.failed' ||
    (err instanceof SyntaxError && err.status === 400 && 'body' in err)
  ) {
    error = new AppError('Dữ liệu JSON gửi lên không đúng định dạng.', 400);
  }
  if (err.name === 'CastError') error = handleCastErrorDB(err);
  if (err.code === 11000) error = handleDuplicateFieldsDB(err);
  if (err.name === 'ValidationError') error = handleValidationErrorDB(err);
  if (err.name === 'JsonWebTokenError') error = handleJWTError();
  if (err.name === 'TokenExpiredError') error = handleJWTExpiredError();

  error.statusCode = error.statusCode || 500;
  error.status = error.status || 'error';

  if (process.env.NODE_ENV === 'development') {
    sendErrorDev(error, res);
  } else {
    sendErrorProd(error, res);
  }
};

module.exports = {
  notFound,
  errorHandler,
};
