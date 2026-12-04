const mongoose = require('mongoose');

const PAYMENT_TTL_MS = 10 * 60 * 1000;

const paymentSchema = new mongoose.Schema(
  {
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Booking',
      required: [true, 'Thiếu thông tin đơn đặt vé'],
      unique: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Thiếu thông tin người thanh toán'],
      index: true,
    },
    orderCode: {
      type: String,
      required: [true, 'Thiếu mã giao dịch'],
      unique: true,
      trim: true,
      uppercase: true,
    },
    amount: {
      type: Number,
      required: [true, 'Số tiền thanh toán không được để trống'],
      min: [0, 'Số tiền thanh toán không được âm'],
    },
    provider: {
      type: String,
      enum: {
        values: ['vietqr', 'momo', 'vnpay'],
        message: 'Cổng thanh toán không hợp lệ',
      },
      default: 'vietqr',
    },
    qrUrl: {
      type: String,
      required: true,
    },
    bankInfo: {
      bankId: { type: String, required: true },
      accountNo: { type: String, required: true },
      accountName: { type: String, required: true },
      transferContent: { type: String, required: true },
    },
    status: {
      type: String,
      enum: {
        values: ['pending', 'paid', 'expired', 'failed', 'cancelled'],
        message: 'Trạng thái thanh toán không hợp lệ',
      },
      default: 'pending',
      index: true,
    },
    expiresAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + PAYMENT_TTL_MS),
      index: true,
    },
    paidAt: {
      type: Date,
      default: null,
    },
    transactionRef: {
      type: String,
      trim: true,
      default: null,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Payment', paymentSchema);
module.exports.PAYMENT_TTL_MS = PAYMENT_TTL_MS;
