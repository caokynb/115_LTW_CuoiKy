const express = require('express');
const { body, validationResult } = require('express-validator');
const User = require('../models/User');
const { verifyToken } = require('../middleware/auth');
const { signToken } = require('../utils/token');
const { sendPasswordChangedEmail } = require('../services/email.service');
const AppError = require('../utils/AppError');

const router = express.Router();

const sanitizeUser = (userDoc) => {
  const userObj = userDoc.toObject ? userDoc.toObject() : { ...userDoc };
  delete userObj.passwordHash;
  delete userObj.__v;
  return userObj;
};

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const messages = errors.array().map((err) => err.msg);
    return next(new AppError(messages.join('. '), 400));
  }
  return next();
};

const updateMeValidation = [
  body('fullName')
    .optional()
    .isString()
    .withMessage('Họ và tên phải là chuỗi ký tự')
    .trim()
    .isLength({ min: 2, max: 100 })
    .withMessage('Họ và tên phải có độ dài từ 2 đến 100 ký tự'),
  body('phone')
    .optional({ checkFalsy: true })
    .isString()
    .withMessage('Số điện thoại phải là chuỗi ký tự')
    .trim()
    .matches(/^[0-9+() -]{8,15}$/)
    .withMessage('Số điện thoại không hợp lệ'),
  body('currentPassword')
    .optional({ checkFalsy: true })
    .isString()
    .withMessage('Mật khẩu hiện tại không hợp lệ'),
  body('newPassword')
    .optional({ checkFalsy: true })
    .isString()
    .withMessage('Mật khẩu mới không hợp lệ')
    .isLength({ min: 6 })
    .withMessage('Mật khẩu mới phải có ít nhất 6 ký tự'),
  validate,
];

router.use(verifyToken);

/**
 * GET /api/users/me
 * Lấy thông tin hồ sơ người dùng đang đăng nhập
 */
router.get('/me', async (req, res, next) => {
  try {
    return res.status(200).json({
      success: true,
      data: {
        user: sanitizeUser(req.user),
      },
    });
  } catch (error) {
    return next(error);
  }
});

/**
 * PUT /api/users/me
 * Cập nhật tên hiển thị, số điện thoại và/hoặc đổi mật khẩu
 */
router.put('/me', updateMeValidation, async (req, res, next) => {
  try {
    const { fullName, phone, currentPassword, newPassword } = req.body;

    const user = await User.findById(req.user._id).select('+passwordHash');
    if (!user) {
      return next(new AppError('Không tìm thấy tài khoản người dùng!', 404));
    }

    if (fullName !== undefined) {
      user.fullName = fullName.trim();
    }

    if (phone !== undefined) {
      user.phone = typeof phone === 'string' ? phone.trim() : '';
    }

    const isChangingPassword = newPassword !== undefined && newPassword !== '';

    if (isChangingPassword) {
      if (!currentPassword) {
        return next(new AppError('Vui lòng nhập mật khẩu hiện tại!', 400));
      }

      const isCurrentValid = await user.comparePassword(currentPassword);
      if (!isCurrentValid) {
        return next(new AppError('Mật khẩu hiện tại không chính xác!', 400));
      }

      user.passwordHash = await User.hashPassword(newPassword);
      user.tokenVersion = (Number(user.tokenVersion) || 0) + 1;
    }

    await user.save();

    if (isChangingPassword) {
      const freshToken = signToken(user);
      const mailResult = await sendPasswordChangedEmail(user, { source: 'profile' });

      return res.status(200).json({
        success: true,
        message: mailResult.success
          ? 'Đổi mật khẩu thành công. Email thông báo đã được gửi đến hộp thư của bạn.'
          : `Đổi mật khẩu thành công nhưng gửi email thông báo thất bại: ${mailResult.error || 'Lỗi cấu hình SMTP'}.`,
        data: {
          user: sanitizeUser(user),
          token: freshToken,
          emailSent: mailResult.success,
          emailError: mailResult.success ? null : (mailResult.error || 'Không thể gửi email thông báo.'),
        },
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Cập nhật hồ sơ thành công',
      data: {
        user: sanitizeUser(user),
      },
    });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
