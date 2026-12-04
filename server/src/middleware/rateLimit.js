const rateLimit = require('express-rate-limit');
const AppError = require('../utils/AppError');

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  skip: (req) =>
    req.method === 'GET' &&
    (req.path === '/me' || String(req.originalUrl || '').split('?')[0] === '/api/auth/me'),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res, next) => {
    return next(
      new AppError('Bạn đã thử đăng nhập sai quá 10 lần. Vui lòng thử lại sau 15 phút!', 429)
    );
  },
});

module.exports = { authLimiter };
