const crypto = require('crypto');
const mongoose = require('mongoose');
const Payment = require('../models/Payment');
const Booking = require('../models/Booking');
const Ticket = require('../models/Ticket');
const Showtime = require('../models/Showtime');
const Coupon = require('../models/Coupon');
const Snack = require('../models/Snack');
const User = require('../models/User');
const RewardPoint = require('../models/RewardPoint');
const { evaluateCoupon } = require('./coupon.controller');
const { calculateTier } = require('./loyalty.controller');
const { sendBookingConfirmationEmail } = require('../services/email.service');

const { PAYMENT_TTL_MS } = Payment;

const DEFAULT_BANK_ID = process.env.VIETQR_BANK_ID || 'MB';
const DEFAULT_ACCOUNT_NO = process.env.VIETQR_ACCOUNT_NO || '0901234567';
const DEFAULT_ACCOUNT_NAME = process.env.VIETQR_ACCOUNT_NAME || 'CINEHUB CINEMA';

const buildVietQrUrl = ({ bankId, accountNo, accountName, amount, transferContent }) => {
  const params = new URLSearchParams({
    amount: String(Math.max(0, Math.round(amount))),
    addInfo: transferContent,
    accountName,
  });
  return `https://img.vietqr.io/image/${encodeURIComponent(bankId)}-${encodeURIComponent(
    accountNo
  )}-compact2.png?${params.toString()}`;
};

const generateOrderCode = () => {
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  const ts = Date.now().toString(36).toUpperCase().slice(-5);
  return `CH${ts}${suffix}`;
};

const expireStalePayments = async () => {
  const now = new Date();
  const stalePayments = await Payment.find({
    status: 'pending',
    expiresAt: { $lte: now },
  });

  for (const payment of stalePayments) {
    const marked = await Payment.findOneAndUpdate(
      { _id: payment._id, status: 'pending' },
      { $set: { status: 'expired' } },
      { returnDocument: 'after' }
    );
    if (!marked) continue;

    const booking = await Booking.findById(marked.bookingId);
    if (booking && booking.status === 'pending') {
      booking.status = 'cancelled';
      await booking.save();

      await Ticket.updateMany(
        { bookingId: booking._id, status: 'active' },
        { $set: { status: 'cancelled' } }
      );

      if (booking.couponCode) {
        await Coupon.findOneAndUpdate(
          { code: booking.couponCode, usedCount: { $gt: 0 } },
          { $inc: { usedCount: -1 } }
        );
      }

      if (booking.pointsUsed > 0) {
        const refundedUser = await User.findByIdAndUpdate(
          booking.userId,
          { $inc: { rewardPoints: booking.pointsUsed } },
          { returnDocument: 'after' }
        );
        if (refundedUser) {
          await RewardPoint.create({
            userId: booking.userId,
            bookingId: booking._id,
            points: booking.pointsUsed,
            type: 'refund',
            description: `Hoàn điểm do phiên thanh toán đơn #${booking._id} hết hạn`,
            balanceAfter: refundedUser.rewardPoints || 0,
          });
        }
      }
    }
  }
};

const startPendingPaymentCleanupCron = () => {
  const timer = setInterval(() => {
    if (mongoose.connection.readyState === 1) {
      expireStalePayments().catch((err) => {
        console.error('[Payment Cron] Lỗi dọn phiên thanh toán hết hạn:', err.message);
      });
    }
  }, 60 * 1000);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return timer;
};
startPendingPaymentCleanupCron();

const createPaymentSession = async (req, res, next) => {
  try {
    await expireStalePayments();

    if (!req.user || !req.user._id) {
      return res.status(401).json({
        success: false,
        message: 'Bạn chưa đăng nhập. Vui lòng đăng nhập để tiếp tục!',
      });
    }

    if (req.user.role === 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Tài khoản Quản trị viên chỉ dùng để quản lý hệ thống, không được phép đặt vé xem phim',
      });
    }

    const { showtimeId, seats, couponCode, snacks, provider = 'vietqr' } = req.body || {};

    if (!showtimeId || !mongoose.Types.ObjectId.isValid(showtimeId)) {
      return res.status(400).json({
        success: false,
        message: 'ID suất chiếu không hợp lệ',
      });
    }

    if (!Array.isArray(seats) || seats.length < 1 || seats.length > 8) {
      return res.status(400).json({
        success: false,
        message: 'Số lượng ghế phải từ 1 đến 8 ghế',
      });
    }

    const resolvedSeats = [];
    const seenSeatKeys = new Set();

    for (const seat of seats) {
      if (!seat || typeof seat !== 'object') {
        return res.status(400).json({ success: false, message: 'Dữ liệu ghế không hợp lệ' });
      }
      const { row, number } = seat;
      if (row === undefined || row === null || number === undefined || number === null) {
        return res.status(400).json({
          success: false,
          message: 'Mỗi ghế phải bao gồm hàng ghế (row) và số ghế (number)',
        });
      }
      const rowStr = String(row).trim().toUpperCase();
      const seatNumber = Number(number);
      if (!rowStr || !Number.isInteger(seatNumber) || seatNumber < 1) {
        return res.status(400).json({
          success: false,
          message: 'Hàng ghế hoặc số ghế không hợp lệ',
        });
      }

      let rowIndex;
      if (/^[A-Z]$/.test(rowStr)) {
        rowIndex = rowStr.charCodeAt(0) - 64;
      } else if (/^\d+$/.test(rowStr)) {
        rowIndex = parseInt(rowStr, 10);
      } else {
        return res.status(400).json({
          success: false,
          message: `Hàng ghế ${rowStr} không hợp lệ`,
        });
      }

      const seatKey = `${rowStr}-${seatNumber}`;
      if (seenSeatKeys.has(seatKey)) {
        return res.status(400).json({
          success: false,
          message: 'Danh sách ghế không được chứa ghế trùng nhau',
        });
      }
      seenSeatKeys.add(seatKey);
      resolvedSeats.push({ row: rowStr, number: seatNumber, rowIndex });
    }

    const showtime = await Showtime.findById(showtimeId).populate('roomId');
    if (!showtime) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy suất chiếu' });
    }
    const room = showtime.roomId;
    if (!room) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thông tin phòng chiếu' });
    }

    if (new Date(showtime.startTime) <= new Date()) {
      return res.status(400).json({
        success: false,
        message: 'Suất chiếu đã bắt đầu hoặc dữ liệu không hợp lệ',
      });
    }

    for (const seat of resolvedSeats) {
      if (
        seat.rowIndex < 1 ||
        seat.rowIndex > room.rows ||
        seat.number < 1 ||
        seat.number > room.seatsPerRow
      ) {
        return res.status(400).json({
          success: false,
          message: `Ghế ${seat.row}${seat.number} nằm ngoài phạm vi phòng chiếu`,
        });
      }

      const isVip =
        Array.isArray(room.vipRows) &&
        room.vipRows.some((vr) => Number(vr) === seat.rowIndex);
      seat.seatType = isVip ? 'vip' : 'standard';
      seat.price = isVip ? showtime.vipPrice : showtime.standardPrice;
    }

    const seatTotal = resolvedSeats.reduce((sum, s) => sum + s.price, 0);

    let snackTotal = 0;
    const resolvedSnacks = [];
    if (snacks !== undefined && snacks !== null) {
      if (!Array.isArray(snacks)) {
        return res.status(400).json({
          success: false,
          message: 'Danh sách combo bắp nước không hợp lệ.',
        });
      }

      if (snacks.length > 0) {
        const quantityBySnackId = new Map();
        for (const item of snacks) {
          if (!item || typeof item !== 'object') {
            return res.status(400).json({
              success: false,
              message: 'Thông tin combo bắp nước không hợp lệ.',
            });
          }
          const { snackId, quantity } = item;
          const qty = Number(quantity);
          if (!snackId || !mongoose.Types.ObjectId.isValid(snackId)) {
            return res.status(400).json({
              success: false,
              message: 'ID combo bắp nước không hợp lệ.',
            });
          }
          if (!Number.isInteger(qty) || qty < 1 || qty > 20) {
            return res.status(400).json({
              success: false,
              message: 'Số lượng mỗi combo phải là số nguyên từ 1 đến 20.',
            });
          }
          const key = String(snackId);
          const nextQty = (quantityBySnackId.get(key) || 0) + qty;
          if (nextQty > 20) {
            return res.status(400).json({
              success: false,
              message: 'Số lượng mỗi combo phải là số nguyên từ 1 đến 20.',
            });
          }
          quantityBySnackId.set(key, nextQty);
        }

        const snackIds = Array.from(quantityBySnackId.keys());
        const dbSnacks = await Snack.find({ _id: { $in: snackIds }, isAvailable: true });
        if (dbSnacks.length !== snackIds.length) {
          return res.status(400).json({
            success: false,
            message: 'Một số combo bắp nước không tồn tại hoặc đã ngừng bán.',
          });
        }

        for (const dbSnack of dbSnacks) {
          const quantity = quantityBySnackId.get(String(dbSnack._id));
          snackTotal += dbSnack.price * quantity;
          resolvedSnacks.push({
            snackId: dbSnack._id,
            name: dbSnack.name,
            price: dbSnack.price,
            quantity,
          });
        }
      }
    }

    const originalPrice = seatTotal + snackTotal;
    const currentUserForTier = await User.findById(req.user._id).select('rewardPoints');
    const loyaltyRate = Number.parseInt(calculateTier(currentUserForTier?.rewardPoints).discountRate, 10) / 100;
    const loyaltyDiscount = Math.round(originalPrice * loyaltyRate);
    let totalPrice = Math.max(0, originalPrice - loyaltyDiscount);
    let discountAmount = loyaltyDiscount;
    let appliedCouponCode = null;
    let couponToReserve = null;

    if (couponCode !== undefined && couponCode !== null && String(couponCode).trim() !== '') {
      const couponResult = await evaluateCoupon(couponCode, totalPrice, req.user._id);
      couponToReserve = couponResult.coupon;
      discountAmount += couponResult.discountAmount;
      totalPrice = couponResult.finalAmount;
      appliedCouponCode = couponResult.coupon.code;
    }

    let pointsToUse = Number(req.body.pointsToUse || req.body.usePoints || 0);
    let currentUser = currentUserForTier;
    if (pointsToUse > 0) {
      if (!Number.isInteger(pointsToUse) || pointsToUse < 0) {
        return res.status(400).json({
          success: false,
          message: 'Số điểm sử dụng phải là số nguyên dương.',
        });
      }
      if (!currentUser || (currentUser.rewardPoints || 0) < pointsToUse) {
        return res.status(400).json({
          success: false,
          message: 'Số điểm tích lũy không đủ để thực hiện thanh toán.',
        });
      }
      if (pointsToUse > totalPrice) {
        pointsToUse = totalPrice;
      }
      totalPrice = Math.max(0, totalPrice - pointsToUse);
    }

    const seatConditions = resolvedSeats.map((s) => ({ row: s.row, number: s.number }));
    const existingTickets = await Ticket.find({
      showtimeId: showtime._id,
      status: 'active',
      $or: seatConditions,
    }).select('row number -_id');

    if (existingTickets && existingTickets.length > 0) {
      return res.status(409).json({
        success: false,
        message: 'Ghế đã được đặt',
        conflictingSeats: existingTickets.map((t) => ({ row: t.row, number: t.number })),
      });
    }

    let reservedCoupon = null;
    if (couponToReserve) {
      reservedCoupon = await Coupon.findOneAndUpdate(
        {
          _id: couponToReserve._id,
          isActive: true,
          expiresAt: { $gt: new Date() },
          $expr: { $lt: ['$usedCount', '$maxUses'] },
        },
        { $inc: { usedCount: 1 } },
        { returnDocument: 'after' }
      );
      if (!reservedCoupon) {
        return res.status(400).json({
          success: false,
          message: 'Mã giảm giá đã hết lượt sử dụng hoặc đã hết hạn.',
        });
      }
    }

    let booking;
    let payment;
    let pointsDeducted = false;
    try {
      booking = await Booking.create({
        userId: req.user._id,
        showtimeId: showtime._id,
        snacks: resolvedSnacks,
        snackTotal,
        originalPrice,
        discountAmount,
        pointsUsed: pointsToUse,
        couponCode: appliedCouponCode,
        totalPrice,
        status: 'pending',
      });

      const ticketDocs = resolvedSeats.map((s) => ({
        bookingId: booking._id,
        showtimeId: showtime._id,
        row: s.row,
        number: s.number,
        seatType: s.seatType,
        price: s.price,
        status: 'active',
      }));

      const tickets = await Ticket.insertMany(ticketDocs, { ordered: true });

      if (pointsToUse > 0) {
        if (!currentUser) currentUser = await User.findById(req.user._id);
        currentUser.rewardPoints = Math.max(0, (currentUser.rewardPoints || 0) - pointsToUse);
        await currentUser.save();
        pointsDeducted = true;

        await RewardPoint.create({
          userId: req.user._id,
          bookingId: booking._id,
          points: -pointsToUse,
          type: 'redeem',
          description: `Dùng điểm thanh toán đơn VietQR #${booking._id}`,
          balanceAfter: currentUser.rewardPoints,
        });
      }

      const orderCode = generateOrderCode();
      const bankInfo = {
        bankId: DEFAULT_BANK_ID,
        accountNo: DEFAULT_ACCOUNT_NO,
        accountName: DEFAULT_ACCOUNT_NAME,
        transferContent: `CINEHUB ${orderCode}`,
      };
      const qrUrl = buildVietQrUrl({
        ...bankInfo,
        amount: totalPrice,
      });

      payment = await Payment.create({
        bookingId: booking._id,
        userId: req.user._id,
        orderCode,
        amount: totalPrice,
        provider: ['vietqr', 'momo', 'vnpay'].includes(provider) ? provider : 'vietqr',
        qrUrl,
        bankInfo,
        status: 'pending',
        expiresAt: new Date(Date.now() + PAYMENT_TTL_MS),
      });

      return res.status(201).json({
        success: true,
        message: 'Khởi tạo thanh toán VietQR thành công. Vui lòng hoàn tất trong 10 phút.',
        data: {
          payment,
          booking,
          tickets,
        },
      });
    } catch (err) {
      if (pointsDeducted && pointsToUse > 0) {
        try {
          await User.findByIdAndUpdate(req.user._id, { $inc: { rewardPoints: pointsToUse } });
          if (booking && booking._id) {
            await RewardPoint.deleteMany({ bookingId: booking._id, type: 'redeem' });
          }
        } catch (ptsErr) {
          console.error('[Payment Controller] Lỗi hoàn điểm rollback:', ptsErr);
        }
      }
      if (reservedCoupon && reservedCoupon._id) {
        try {
          await Coupon.findByIdAndUpdate(reservedCoupon._id, { $inc: { usedCount: -1 } });
        } catch (couponErr) {
          console.error('[Payment Controller] Lỗi hoàn lượt coupon:', couponErr);
        }
      }
      if (payment && payment._id) {
        try {
          await Payment.findByIdAndDelete(payment._id);
        } catch (payCleanupErr) {
          console.error('[Payment Controller] Lỗi xóa payment dọn dẹp:', payCleanupErr);
        }
      }
      if (booking && booking._id) {
        try {
          await Ticket.deleteMany({ bookingId: booking._id });
          await Booking.findByIdAndDelete(booking._id);
        } catch (cleanupErr) {
          console.error('[Payment Controller] Lỗi xóa booking/vé dọn dẹp:', cleanupErr);
        }
      }

      const isDuplicateKey =
        err.code === 11000 ||
        (err.writeErrors && err.writeErrors.some((e) => e.code === 11000));

      if (isDuplicateKey) {
        const conflictingTickets = await Ticket.find({
          showtimeId: showtime._id,
          status: 'active',
          $or: seatConditions,
        }).select('row number -_id');

        const conflictingSeats =
          conflictingTickets.length > 0
            ? conflictingTickets.map((t) => ({ row: t.row, number: t.number }))
            : seatConditions;

        return res.status(409).json({
          success: false,
          message: 'Ghế đã được đặt',
          conflictingSeats,
        });
      }

      return next(err);
    }
  } catch (error) {
    return next(error);
  }
};

const getPaymentStatus = async (req, res, next) => {
  try {
    await expireStalePayments();

    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'ID thanh toán không hợp lệ' });
    }

    const payment = await Payment.findById(id);
    if (!payment) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy phiên thanh toán' });
    }

    if (
      payment.userId.toString() !== req.user._id.toString() &&
      req.user.role !== 'admin'
    ) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền truy cập phiên thanh toán này',
      });
    }

    const booking = await Booking.findById(payment.bookingId)
      .populate({
        path: 'showtimeId',
        populate: [
          { path: 'movieId', select: 'title duration posterUrl' },
          { path: 'roomId', select: 'name rows seatsPerRow' },
        ],
      })
      .populate('tickets');

    const remainingSeconds =
      payment.status === 'pending'
        ? Math.max(0, Math.floor((new Date(payment.expiresAt).getTime() - Date.now()) / 1000))
        : 0;

    return res.status(200).json({
      success: true,
      data: {
        payment,
        booking,
        tickets: booking?.tickets || [],
        remainingSeconds,
      },
    });
  } catch (error) {
    return next(error);
  }
};

const handlePaymentWebhook = async (req, res, next) => {
  try {
    await expireStalePayments();

    const configuredSecret = process.env.PAYMENT_WEBHOOK_SECRET;
    if (
      process.env.NODE_ENV === 'production' &&
      (!configuredSecret || configuredSecret === 'replace_with_webhook_secret_in_production')
    ) {
      return res.status(503).json({
        success: false,
        message: 'Cấu hình bảo mật webhook thanh toán chưa sẵn sàng.',
      });
    }
    if (configuredSecret) {
      const providedSecret = req.headers['x-webhook-secret'];
      if (providedSecret !== configuredSecret) {
        return res.status(401).json({
          success: false,
          message: 'Chữ ký webhook thanh toán không hợp lệ',
        });
      }
    }

    const { orderCode, paymentId, status = 'paid', transactionRef } = req.body || {};
    let payment = null;
    if (paymentId && mongoose.Types.ObjectId.isValid(paymentId)) {
      payment = await Payment.findById(paymentId);
    } else if (orderCode) {
      payment = await Payment.findOne({ orderCode: String(orderCode).trim().toUpperCase() });
    }

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy giao dịch thanh toán',
      });
    }

    if (payment.status === 'paid') {
      const booking = await Booking.findById(payment.bookingId);
      return res.status(200).json({
        success: true,
        message: 'Giao dịch đã được xác nhận trước đó',
        data: { payment, booking },
      });
    }

    if (payment.status === 'expired' || new Date(payment.expiresAt) <= new Date()) {
      await expireStalePayments();
      return res.status(409).json({
        success: false,
        message: 'Phiên thanh toán đã hết hạn (quá 10 phút), ghế đã được giải phóng.',
      });
    }

    if (payment.status === 'cancelled' || payment.status === 'failed') {
      return res.status(409).json({
        success: false,
        message: 'Phiên thanh toán đã bị hủy hoặc thất bại.',
      });
    }

    if (status === 'failed' || status === 'cancelled') {
      payment.status = status;
      await payment.save();
      const booking = await Booking.findById(payment.bookingId);
      if (booking && booking.status === 'pending') {
        booking.status = 'cancelled';
        await booking.save();
        await Ticket.updateMany(
          { bookingId: booking._id, status: 'active' },
          { $set: { status: 'cancelled' } }
        );
        if (booking.pointsUsed > 0) {
          const refundedUser = await User.findByIdAndUpdate(
            booking.userId,
            { $inc: { rewardPoints: booking.pointsUsed } },
            { returnDocument: 'after' }
          );
          if (refundedUser) {
            await RewardPoint.create({
              userId: booking.userId,
              bookingId: booking._id,
              points: booking.pointsUsed,
              type: 'refund',
              description: `Hoàn điểm do giao dịch VietQR đơn #${booking._id} bị hủy/thất bại`,
              balanceAfter: refundedUser.rewardPoints || 0,
            });
          }
        }
      }
      return res.status(200).json({
        success: true,
        message: 'Đã cập nhật trạng thái hủy thanh toán và giải phóng ghế.',
        data: { payment, booking },
      });
    }

    const existingBooking = await Booking.findById(payment.bookingId);
    if (!existingBooking || existingBooking.status === 'cancelled') {
      return res.status(409).json({
        success: false,
        message: 'Đơn đặt vé đã bị hủy, không thể xác nhận thanh toán.',
      });
    }

    payment.status = 'paid';
    payment.paidAt = new Date();
    payment.transactionRef = transactionRef || `TX-${payment.orderCode}`;
    await payment.save();

    const pointsEarned = Math.floor((existingBooking.totalPrice || 0) * 0.05);
    const booking = await Booking.findByIdAndUpdate(
      payment.bookingId,
      { $set: { status: 'confirmed', pointsEarned } },
      { returnDocument: 'after' }
    );

    let paidUser = null;
    if (pointsEarned > 0) {
      paidUser = await User.findByIdAndUpdate(
        booking.userId,
        { $inc: { rewardPoints: pointsEarned } },
        { returnDocument: 'after' }
      );
      if (paidUser) {
        await RewardPoint.create({
          userId: booking.userId,
          bookingId: booking._id,
          points: pointsEarned,
          type: 'earn',
          description: `Tích 5% điểm từ đơn vé VietQR #${booking._id}`,
          balanceAfter: paidUser.rewardPoints || 0,
        });
      }
    }

    try {
      if (!paidUser) paidUser = await User.findById(booking.userId);
      const populatedBooking = await Booking.findById(booking._id)
        .populate({
          path: 'showtimeId',
          populate: [
            { path: 'movieId', select: 'title' },
            { path: 'roomId', select: 'name' },
          ],
        })
        .populate('tickets');
      if (paidUser && populatedBooking) {
        sendBookingConfirmationEmail(populatedBooking, paidUser).catch((e) => {
          console.error('[Payment Webhook] Lỗi gửi email vé:', e.message);
        });
      }
    } catch (emailErr) {
      console.error('[Payment Webhook] Lỗi chuẩn bị email vé:', emailErr.message);
    }

    return res.status(200).json({
      success: true,
      message: 'Xác nhận thanh toán thành công, đơn vé đã được kích hoạt.',
      data: {
        payment,
        booking,
      },
    });
  } catch (error) {
    return next(error);
  }
};

const cancelPayment = async (req, res, next) => {
  try {
    await expireStalePayments();

    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'ID thanh toán không hợp lệ' });
    }

    const payment = await Payment.findById(id);
    if (!payment) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy phiên thanh toán' });
    }

    if (
      payment.userId.toString() !== req.user._id.toString() &&
      req.user.role !== 'admin'
    ) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền hủy phiên thanh toán này',
      });
    }

    if (payment.status === 'paid') {
      return res.status(400).json({
        success: false,
        message: 'Giao dịch đã thanh toán, không thể hủy tại bước chờ thanh toán.',
      });
    }

    if (payment.status === 'pending') {
      payment.status = 'cancelled';
      await payment.save();
    }

    const booking = await Booking.findById(payment.bookingId);
    if (booking && booking.status === 'pending') {
      booking.status = 'cancelled';
      await booking.save();
      await Ticket.updateMany(
        { bookingId: booking._id, status: 'active' },
        { $set: { status: 'cancelled' } }
      );
      if (booking.couponCode) {
        await Coupon.findOneAndUpdate(
          { code: booking.couponCode, usedCount: { $gt: 0 } },
          { $inc: { usedCount: -1 } }
        );
      }
      if (booking.pointsUsed > 0) {
        const refundedUser = await User.findByIdAndUpdate(
          booking.userId,
          { $inc: { rewardPoints: booking.pointsUsed } },
          { returnDocument: 'after' }
        );
        if (refundedUser) {
          await RewardPoint.create({
            userId: booking.userId,
            bookingId: booking._id,
            points: booking.pointsUsed,
            type: 'refund',
            description: `Hoàn điểm do hủy phiên thanh toán đơn #${booking._id}`,
            balanceAfter: refundedUser.rewardPoints || 0,
          });
        }
      }
    }

    return res.status(200).json({
      success: true,
      message: 'Đã hủy phiên thanh toán và giải phóng ghế.',
      data: { payment },
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  createPaymentSession,
  getPaymentStatus,
  handlePaymentWebhook,
  cancelPayment,
  expireStalePayments,
};
