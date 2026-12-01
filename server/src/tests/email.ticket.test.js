const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const {
  sendBookingConfirmationEmail,
  sendPasswordResetEmail,
  sendPasswordChangedEmail,
  getSentEmails,
  clearSentEmails,
  resetTransporter,
  setTransporterForTesting,
} = require('../services/email.service');

describe('Ticket Confirmation Email Service (feat/email-ticket)', () => {
  beforeEach(() => {
    clearSentEmails();
    resetTransporter();
  });

  afterEach(() => {
    resetTransporter();
  });

  it('gửi email xác nhận vé điện tử thành công với đầy đủ mã QR và thông tin suất chiếu', async () => {
    const mockUser = {
      fullName: 'Nguyễn Văn Test',
      email: 'test-user@cinehub.local',
    };

    const mockBooking = {
      _id: '65f1234567890abcdef12345',
      totalPrice: 160000,
      tickets: [
        { row: 'E', number: 7, label: 'E7' },
        { row: 'E', number: 8, label: 'E8' },
      ],
      showtimeId: {
        startTime: new Date('2026-11-30T19:30:00Z'),
        movieId: { title: 'Avatar: Dòng Chảy Của Nước' },
        roomId: {
          name: 'Phòng Chiếu 01 (IMAX)',
          cinemaId: { name: 'CineHub Vincom' },
        },
      },
    };

    const startTime = Date.now();
    const result = await sendBookingConfirmationEmail(mockBooking, mockUser);
    const duration = Date.now() - startTime;

    assert.equal(result.success, true);
    assert.equal(result.email, mockUser.email);
    // Tiêu chí: nhận email xác nhận nhanh trong 30 giây (thực tế < 1 giây)
    assert.ok(duration < 30000, 'Thời gian gửi email phải dưới 30 giây');

    const sent = getSentEmails();
    assert.equal(sent.length, 1);
    const email = sent[0];

    assert.equal(email.to, mockUser.email);
    assert.ok(email.subject.includes(mockBooking._id));
    assert.ok(email.subject.includes('Avatar'));

    // Kiểm tra nội dung email chứa đầy đủ thông tin vé và mã QR
    assert.ok(email.html.includes(mockBooking._id), 'Email phải chứa mã đơn vé');
    assert.ok(email.html.includes('Avatar: Dòng Chảy Của Nước'), 'Email phải chứa tên phim');
    assert.ok(email.html.includes('Phòng Chiếu 01 (IMAX)'), 'Email phải chứa phòng chiếu');
    assert.ok(email.html.includes('E7, E8'), 'Email phải chứa danh sách ghế');
    assert.ok(email.html.includes('160.000 đ'), 'Email phải chứa tổng tiền');
    assert.ok(email.html.includes('api.qrserver.com'), 'Email phải chứa URL mã QR');
  });

  it('xử lý an toàn và không crash khi thiếu thông tin đơn vé hoặc email', async () => {
    const result1 = await sendBookingConfirmationEmail(null, { email: 'abc@test.com' });
    assert.equal(result1.success, false);

    const result2 = await sendBookingConfirmationEmail({ _id: '123' }, null);
    assert.equal(result2.success, false);

    const result3 = await sendBookingConfirmationEmail({ _id: '123' }, { email: '' });
    assert.equal(result3.success, false);
  });

  it('escape HTML an toàn trong tên khách hàng và tên phim để chống XSS', async () => {
    const res = await sendBookingConfirmationEmail(
      {
        _id: '65f1234567890abcdef99999',
        totalPrice: 90000,
        tickets: [{ row: 'A', number: 1 }],
        showtimeId: {
          startTime: new Date('2026-12-01T12:00:00Z'),
          movieId: { title: '<script>alert(1)</script>' },
          roomId: { name: 'Phòng 1', cinemaId: { name: 'Rạp <img src=x>' } },
        },
      },
      { fullName: '<b>Hacker</b>', email: 'xss@cinehub.local' }
    );
    assert.equal(res.success, true);
    const email = getSentEmails()[0];
    assert.ok(!email.html.includes('<script>alert(1)</script>'));
    assert.ok(email.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(email.html.includes('&lt;b&gt;Hacker&lt;/b&gt;'));
  });

  it('gửi email đặt lại mật khẩu chứa liên kết hợp lệ và escape HTML', async () => {
    const resetUrl = 'http://localhost:3000/reset-password/abc123token';
    const res = await sendPasswordResetEmail(
      { fullName: 'Tuấn <Tú>', email: 'reset@cinehub.local' },
      resetUrl
    );
    assert.equal(res.success, true);
    const sent = getSentEmails();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].type, 'password-reset');
    assert.ok(sent[0].html.includes(resetUrl));
    assert.ok(sent[0].html.includes('Tuấn &lt;Tú&gt;'));
  });

  it('gửi email thông báo đổi mật khẩu thành công kèm cảnh báo thu hồi phiên cũ', async () => {
    const res = await sendPasswordChangedEmail(
      { fullName: 'Dương Tuấn Tú', email: 'profile@cinehub.local' },
      { source: 'profile' }
    );
    assert.equal(res.success, true);
    const sent = getSentEmails();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].type, 'password-changed');
    assert.ok(sent[0].html.includes('trang Hồ sơ cá nhân'));
    assert.ok(sent[0].html.includes('tự động đăng xuất'));
  });

  it('trả về lỗi rõ ràng khi SMTP gửi email thất bại', async () => {
    setTransporterForTesting({
      sendMail: async () => {
        throw new Error('SMTP auth failed: 535 Invalid credentials');
      },
    });

    const resetRes = await sendPasswordResetEmail(
      { fullName: 'User', email: 'fail@cinehub.local' },
      'http://localhost:3000/reset-password/tok'
    );
    assert.equal(resetRes.success, false);
    assert.ok(resetRes.error.includes('535 Invalid credentials'));

    const changedRes = await sendPasswordChangedEmail(
      { fullName: 'User', email: 'fail@cinehub.local' },
      { source: 'profile' }
    );
    assert.equal(changedRes.success, false);
    assert.ok(changedRes.error.includes('535 Invalid credentials'));
  });
});
