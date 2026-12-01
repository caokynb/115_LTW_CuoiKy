const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');

// Lưu trữ danh sách email đã gửi trong bộ nhớ để phục vụ kiểm thử (unit tests / verification)
const sentEmails = [];

let cachedTransporter = null;
let cachedConfigKey = null;
let testTransporterOverride = null;

const getSmtpConfigKey = () =>
  [
    process.env.SMTP_HOST || '',
    process.env.SMTP_PORT || '',
    process.env.SMTP_SECURE || '',
    process.env.SMTP_USER || '',
    process.env.SMTP_PASS || '',
  ].join('|');

const isSmtpConfigured = () =>
  Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

const getSenderAddress = () => {
  if (process.env.SMTP_FROM) return process.env.SMTP_FROM;
  if (process.env.EMAIL_FROM) return process.env.EMAIL_FROM;
  if (process.env.SMTP_USER) return `"CineHub Cinema" <${process.env.SMTP_USER}>`;
  return '"CineHub Cinema" <no-reply@cinehub.vn>';
};

const getTransporter = () => {
  if (testTransporterOverride) return testTransporterOverride;

  const configKey = getSmtpConfigKey();
  if (cachedTransporter && cachedConfigKey === configKey) {
    return cachedTransporter;
  }

  // 1. Nếu có cấu hình SMTP thật trong .env -> gửi email thực tế qua SMTP
  if (isSmtpConfigured()) {
    const port = Number(process.env.SMTP_PORT) || 587;
    const secure =
      process.env.SMTP_SECURE !== undefined
        ? process.env.SMTP_SECURE === 'true'
        : port === 465;

    cachedTransporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
  } else {
    // 2. Fallback JSON Transport khi chưa cấu hình SMTP (dev/test nội bộ)
    cachedTransporter = nodemailer.createTransport({
      jsonTransport: true,
    });
  }

  cachedConfigKey = configKey;
  return cachedTransporter;
};

const resetTransporter = () => {
  cachedTransporter = null;
  cachedConfigKey = null;
  testTransporterOverride = null;
};

const setTransporterForTesting = (customTransporter) => {
  testTransporterOverride = customTransporter || null;
};

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/**
 * Định dạng thời gian theo chuẩn Việt Nam
 */
const formatDateTime = (date) => {
  if (!date) return '—';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('vi-VN', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

/**
 * Định dạng danh sách ghế
 */
const formatSeats = (tickets) => {
  if (!Array.isArray(tickets) || tickets.length === 0) return '—';
  return tickets
    .map((t) => t.label || (t.row && t.number ? `${t.row}${t.number}` : ''))
    .filter(Boolean)
    .join(', ');
};

/**
 * Gửi email xác nhận vé điện tử kèm mã QR
 * @param {Object} booking Đơn đặt vé đã populate showtimeId và tickets
 * @param {Object} user Người dùng đặt vé
 * @returns {Promise<Object>} Kết quả gửi email
 */
const sendBookingConfirmationEmail = async (booking, user) => {
  if (!booking || !user || !user.email) {
    return { success: false, message: 'Thiếu thông tin đơn đặt vé hoặc email người nhận' };
  }

  try {
    const templatePath = path.join(__dirname, '../templates/ticketEmail.html');
    let htmlContent = fs.readFileSync(templatePath, 'utf8');

    const showtime = booking.showtimeId || {};
    const movie = showtime.movieId || {};
    const room = showtime.roomId || {};
    const cinema = room.cinemaId || {};

    const bookingId = String(booking._id || booking.id || '');
    const customerName = user.fullName || user.email.split('@')[0];
    const movieTitle = movie.title || 'Phim chiếu rạp CineHub';
    const roomName = room.name || 'Phòng chiếu tiêu chuẩn';
    const cinemaName = cinema.name || 'CineHub Cinema';
    const startTimeStr = formatDateTime(showtime.startTime);
    const seatsStr = formatSeats(booking.tickets);
    const totalPriceStr = `${Number(booking.totalPrice || 0).toLocaleString('vi-VN')} đ`;
    const qrCodeUrl = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(bookingId)}`;

    // Thay thế các biến trong template HTML (đã escape HTML chống XSS/HTML injection)
    htmlContent = htmlContent
      .replace(/{{bookingId}}/g, escapeHtml(bookingId))
      .replace(/{{customerName}}/g, escapeHtml(customerName))
      .replace(/{{movieTitle}}/g, escapeHtml(movieTitle))
      .replace(/{{roomName}}/g, escapeHtml(roomName))
      .replace(/{{cinemaName}}/g, escapeHtml(cinemaName))
      .replace(/{{startTime}}/g, escapeHtml(startTimeStr))
      .replace(/{{seats}}/g, escapeHtml(seatsStr))
      .replace(/{{totalPrice}}/g, escapeHtml(totalPriceStr))
      .replace(/{{qrCodeUrl}}/g, escapeHtml(qrCodeUrl));

    const transport = getTransporter();

    const mailOptions = {
      from: getSenderAddress(),
      to: user.email,
      subject: `[CineHub] Xác nhận đặt vé thành công #${bookingId} - ${movieTitle}`,
      html: htmlContent,
    };

    const info = await transport.sendMail(mailOptions);

    const record = {
      type: 'booking-confirmation',
      bookingId,
      to: user.email,
      subject: mailOptions.subject,
      sentAt: new Date(),
      messageId: info.messageId,
      html: htmlContent,
    };
    sentEmails.push(record);

    return {
      success: true,
      messageId: info.messageId,
      email: user.email,
      viaSmtp: isSmtpConfigured(),
    };
  } catch (error) {
    console.error('[EmailService] Lỗi khi gửi email xác nhận vé:', error.message);
    return {
      success: false,
      error: error.message,
    };
  }
};

/**
 * Gửi email hướng dẫn đặt lại mật khẩu (Quên mật khẩu)
 * @param {Object} user Tài khoản người dùng
 * @param {string} resetUrl Liên kết đặt lại mật khẩu
 * @returns {Promise<Object>} Kết quả gửi email
 */
const sendPasswordResetEmail = async (user, resetUrl) => {
  if (!user || !user.email || !resetUrl) {
    return { success: false, error: 'Thiếu thông tin người nhận hoặc liên kết đặt lại mật khẩu.' };
  }

  try {
    const customerName = escapeHtml(user.fullName || user.email.split('@')[0]);
    const safeUrl = escapeHtml(resetUrl);

    const htmlContent = `
      <!DOCTYPE html>
      <html lang="vi">
      <body style="margin:0;padding:24px 12px;background-color:#020617;font-family:'Segoe UI',Roboto,Arial,sans-serif;color:#f8fafc;">
        <div style="max-width:560px;margin:0 auto;background-color:#0f172a;border:1px solid #1e293b;border-radius:16px;overflow:hidden;">
          <div style="background-color:#1e293b;padding:20px 24px;text-align:center;border-bottom:2px solid #e11d48;">
            <h1 style="margin:0;color:#e11d48;font-size:22px;letter-spacing:1px;">CINEHUB</h1>
            <p style="margin:4px 0 0;color:#94a3b8;font-size:13px;">Yêu cầu đặt lại mật khẩu</p>
          </div>
          <div style="padding:24px;font-size:14px;line-height:1.6;color:#e2e8f0;">
            <p style="margin-top:0;">Xin chào <strong>${customerName}</strong>,</p>
            <p>Chúng tôi vừa nhận được yêu cầu đặt lại mật khẩu cho tài khoản CineHub của bạn. Nhấn nút bên dưới để thiết lập mật khẩu mới (liên kết có hiệu lực trong <strong>15 phút</strong>):</p>
            <div style="text-align:center;margin:24px 0;">
              <a href="${safeUrl}" style="display:inline-block;background-color:#e11d48;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 24px;border-radius:10px;">
                Đặt lại mật khẩu
              </a>
            </div>
            <p style="font-size:12px;color:#94a3b8;word-break:break-all;">Nếu nút không hoạt động, hãy sao chép liên kết sau vào trình duyệt:<br/>${safeUrl}</p>
            <p style="font-size:12px;color:#94a3b8;margin-bottom:0;">Nếu bạn không thực hiện yêu cầu này, vui lòng bỏ qua email này — mật khẩu của bạn sẽ không thay đổi.</p>
          </div>
        </div>
      </body>
      </html>
    `;

    const textContent = `Xin chào ${user.fullName || user.email},\n\nMở liên kết sau để đặt lại mật khẩu CineHub (có hiệu lực trong 15 phút):\n${resetUrl}\n\nNếu bạn không yêu cầu đặt lại mật khẩu, vui lòng bỏ qua email này.`;

    const transport = getTransporter();
    const mailOptions = {
      from: getSenderAddress(),
      to: user.email,
      subject: '[CineHub] Đặt lại mật khẩu tài khoản',
      text: textContent,
      html: htmlContent,
    };

    const info = await transport.sendMail(mailOptions);

    sentEmails.push({
      type: 'password-reset',
      to: user.email,
      subject: mailOptions.subject,
      resetUrl,
      sentAt: new Date(),
      messageId: info.messageId,
      html: htmlContent,
      text: textContent,
    });

    return {
      success: true,
      messageId: info.messageId,
      email: user.email,
      viaSmtp: isSmtpConfigured(),
    };
  } catch (error) {
    console.error('[EmailService] Lỗi khi gửi email đặt lại mật khẩu:', error.message);
    return {
      success: false,
      error: error.message,
    };
  }
};

/**
 * Gửi email thông báo bảo mật khi người dùng đổi mật khẩu thành công
 * @param {Object} user Tài khoản người dùng
 * @param {Object} options Thông tin bổ sung (changedAt, source)
 * @returns {Promise<Object>} Kết quả gửi email
 */
const sendPasswordChangedEmail = async (user, options = {}) => {
  if (!user || !user.email) {
    return { success: false, error: 'Thiếu email người nhận để gửi thông báo đổi mật khẩu.' };
  }

  try {
    const customerName = escapeHtml(user.fullName || user.email.split('@')[0]);
    const changedAtStr = escapeHtml(formatDateTime(options.changedAt || new Date()));
    const sourceLabel =
      options.source === 'reset'
        ? 'liên kết Quên mật khẩu'
        : 'trang Hồ sơ cá nhân';

    const htmlContent = `
      <!DOCTYPE html>
      <html lang="vi">
      <body style="margin:0;padding:24px 12px;background-color:#020617;font-family:'Segoe UI',Roboto,Arial,sans-serif;color:#f8fafc;">
        <div style="max-width:560px;margin:0 auto;background-color:#0f172a;border:1px solid #1e293b;border-radius:16px;overflow:hidden;">
          <div style="background-color:#1e293b;padding:20px 24px;text-align:center;border-bottom:2px solid #e11d48;">
            <h1 style="margin:0;color:#e11d48;font-size:22px;letter-spacing:1px;">CINEHUB</h1>
            <p style="margin:4px 0 0;color:#94a3b8;font-size:13px;">Thông báo bảo mật tài khoản</p>
          </div>
          <div style="padding:24px;font-size:14px;line-height:1.6;color:#e2e8f0;">
            <p style="margin-top:0;">Xin chào <strong>${customerName}</strong>,</p>
            <p>Mật khẩu tài khoản CineHub của bạn vừa được thay đổi thành công qua <strong>${escapeHtml(sourceLabel)}</strong> vào lúc <strong>${changedAtStr}</strong>.</p>
            <div style="background-color:#1e293b;border-left:3px solid #f59e0b;border-radius:8px;padding:12px 16px;margin:16px 0;font-size:13px;color:#fde68a;">
              Vì lý do bảo mật, toàn bộ phiên đăng nhập trước đó trên các thiết bị khác đã được tự động đăng xuất.
            </div>
            <p style="font-size:13px;color:#94a3b8;margin-bottom:0;">Nếu bạn không thực hiện thay đổi này, hãy sử dụng chức năng <strong>Quên mật khẩu</strong> ngay lập tức hoặc liên hệ quản trị viên CineHub để bảo vệ tài khoản.</p>
          </div>
        </div>
      </body>
      </html>
    `;

    const textContent = `Xin chào ${user.fullName || user.email},\n\nMật khẩu tài khoản CineHub của bạn vừa được thay đổi thành công qua ${sourceLabel} vào lúc ${formatDateTime(options.changedAt || new Date())}.\nToàn bộ phiên đăng nhập cũ trên các thiết bị khác đã bị thu hồi.\n\nNếu bạn không thực hiện thao tác này, vui lòng đặt lại mật khẩu ngay lập tức.`;

    const transport = getTransporter();
    const mailOptions = {
      from: getSenderAddress(),
      to: user.email,
      subject: '[CineHub] Thông báo thay đổi mật khẩu thành công',
      text: textContent,
      html: htmlContent,
    };

    const info = await transport.sendMail(mailOptions);

    sentEmails.push({
      type: 'password-changed',
      to: user.email,
      subject: mailOptions.subject,
      source: options.source || 'profile',
      sentAt: new Date(),
      messageId: info.messageId,
      html: htmlContent,
      text: textContent,
    });

    return {
      success: true,
      messageId: info.messageId,
      email: user.email,
      viaSmtp: isSmtpConfigured(),
    };
  } catch (error) {
    console.error('[EmailService] Lỗi khi gửi email thông báo đổi mật khẩu:', error.message);
    return {
      success: false,
      error: error.message,
    };
  }
};

const getSentEmails = () => sentEmails;
const clearSentEmails = () => {
  sentEmails.length = 0;
};

module.exports = {
  sendBookingConfirmationEmail,
  sendPasswordResetEmail,
  sendPasswordChangedEmail,
  getSentEmails,
  clearSentEmails,
  isSmtpConfigured,
  resetTransporter,
  setTransporterForTesting,
};
