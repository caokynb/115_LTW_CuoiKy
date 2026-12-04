const User = require('../models/User');
const AppError = require('../utils/AppError');
const { signToken } = require('../utils/token');
const {
  sendPasswordResetEmail,
  sendPasswordChangedEmail,
} = require('../services/email.service');
const crypto = require('crypto');

const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;

const sanitizeUser = (userDoc) => {
  const userObj = userDoc.toObject ? userDoc.toObject() : { ...userDoc };
  delete userObj.passwordHash;
  delete userObj.__v;
  return userObj;
};

const register = async (req, res, next) => {
  try {
    const { fullName, email, password, phone } = req.body;

    const normalizedEmail = email ? email.toLowerCase().trim() : '';

    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      return next(
        new AppError('Email này đã được sử dụng. Vui lòng chọn email khác!', 400)
      );
    }

    const passwordHash = await User.hashPassword(password);

    const newUser = await User.create({
      fullName: fullName.trim(),
      email: normalizedEmail,
      passwordHash,
      phone: phone ? phone.trim() : '',
      role: 'member',
    });

    const token = signToken(newUser);

    res.status(201).json({
      success: true,
      message: 'Đăng ký tài khoản thành công',
      data: {
        token,
        user: sanitizeUser(newUser),
      },
    });
  } catch (error) {
    next(error);
  }
};

const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return next(
        new AppError('Vui lòng cung cấp đầy đủ email và mật khẩu!', 400)
      );
    }

    const normalizedEmail = email.toLowerCase().trim();

    const user = await User.findOne({ email: normalizedEmail }).select(
      '+passwordHash'
    );

    if (!user) {
      return next(
        new AppError('Email hoặc mật khẩu không chính xác!', 401)
      );
    }

    if (!user.isActive) return next(new AppError('Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.', 403));

    const isPasswordCorrect = await user.comparePassword(password);
    if (!isPasswordCorrect) {
      return next(
        new AppError('Email hoặc mật khẩu không chính xác!', 401)
      );
    }

    const token = signToken(user);

    res.status(200).json({
      success: true,
      message: 'Đăng nhập thành công',
      data: {
        token,
        user: sanitizeUser(user),
      },
    });
  } catch (error) {
    next(error);
  }
};

const forgotPassword = async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const user = await User.findOne({ email });
    if (user && user.isActive) {
      const resetToken = crypto.randomBytes(32).toString('hex');
      user.passwordResetTokenHash = crypto.createHash('sha256').update(resetToken).digest('hex');
      user.passwordResetExpiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
      await user.save();

      const clientUrl = (process.env.CLIENT_URL || 'http://localhost:3000').split(',')[0].trim();
      const resetUrl = `${clientUrl.replace(/\/$/, '')}/reset-password/${resetToken}`;
      const mailResult = await sendPasswordResetEmail(user, resetUrl);
      if (!mailResult.success) {
        user.passwordResetTokenHash = undefined;
        user.passwordResetExpiresAt = undefined;
        await user.save();
        return next(
          new AppError(
            `Không thể gửi email đặt lại mật khẩu: ${mailResult.error || 'Lỗi cấu hình SMTP'}. Vui lòng thử lại sau.`,
            502
          )
        );
      }
    }
    res.status(200).json({ success: true, message: 'Nếu email tồn tại, hướng dẫn đặt lại mật khẩu sẽ được gửi đến hộp thư của bạn.' });
  } catch (error) {
    next(error);
  }
};

const resetPassword = async (req, res, next) => {
  try {
    const { token, password } = req.body;
    const tokenHash = crypto.createHash('sha256').update(String(token || '')).digest('hex');
    const user = await User.findOne({
      passwordResetTokenHash: tokenHash,
      passwordResetExpiresAt: { $gt: new Date() },
      isActive: true,
    }).select('+passwordResetTokenHash +passwordResetExpiresAt');
    if (!user) return next(new AppError('Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.', 400));

    user.passwordHash = await User.hashPassword(password);
    user.passwordResetTokenHash = undefined;
    user.passwordResetExpiresAt = undefined;
    user.tokenVersion = (Number(user.tokenVersion) || 0) + 1;
    await user.save();

    const mailResult = await sendPasswordChangedEmail(user, { source: 'reset' });
    res.status(200).json({
      success: true,
      message: mailResult.success
        ? 'Mật khẩu đã được cập nhật. Vui lòng đăng nhập lại.'
        : `Mật khẩu đã được cập nhật, nhưng gửi email thông báo thất bại: ${mailResult.error || 'Lỗi cấu hình SMTP'}.`,
      data: {
        emailSent: mailResult.success,
        emailError: mailResult.success ? null : (mailResult.error || 'Không thể gửi email thông báo.'),
      },
    });
  } catch (error) {
    next(error);
  }
};

const getMe = async (req, res, next) => {
  try {
    res.status(200).json({
      success: true,
      data: {
        user: sanitizeUser(req.user),
      },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  register,
  login,
  getMe,
  forgotPassword,
  resetPassword,
};
