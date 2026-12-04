const { Server } = require('socket.io');
const User = require('../models/User');
const { verifyToken } = require('../utils/token');

const HOLD_TTL_MS = 5 * 60 * 1000;

const getRoomName = (showtimeId) => `showtime:${showtimeId}`;

const initSeatSocket = (httpServer, options = {}) => {
  const allowedOrigins = options.allowedOrigins || ['http://localhost:3000'];
  const holdTtlMs = Number(options.holdTtlMs) > 0 ? Number(options.holdTtlMs) : HOLD_TTL_MS;
  const allowUnauthenticatedHolds = options.allowUnauthenticatedHolds === true;

  const io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(new Error('CORS policy: Nguồn kết nối Socket không được phép'));
      },
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    const rawToken = socket.handshake.auth && socket.handshake.auth.token;
    if (!rawToken) return next();
    try {
      const decoded = verifyToken(rawToken);
      const user = await User.findById(decoded.id).select('isActive tokenVersion');
      if (!user || !user.isActive || (Number(decoded.tokenVersion) || 0) !== (Number(user.tokenVersion) || 0)) {
        return next(new Error('Phiên đăng nhập không còn hiệu lực.'));
      }
      socket.data.userId = String(user._id);
      next();
    } catch (error) {
      next(new Error('Mã xác thực không hợp lệ.'));
    }
  });

  const holdsByShowtime = new Map();

  const serializeHolds = (showtimeId) => {
    const showtimeMap = holdsByShowtime.get(String(showtimeId));
    if (!showtimeMap) return [];
    const now = Date.now();
    const list = [];
    for (const entry of showtimeMap.values()) {
      if (entry.expiresAt > now) {
        list.push({
          row: entry.row,
          number: entry.number,
          socketId: entry.socketId,
          expiresAt: entry.expiresAt,
        });
      }
    }
    return list;
  };

  const broadcastHolds = (showtimeId) => {
    io.to(getRoomName(showtimeId)).emit('seat:holds', {
      showtimeId: String(showtimeId),
      holds: serializeHolds(showtimeId),
    });
  };

  const releaseSeatEntry = (showtimeId, seatKey) => {
    const id = String(showtimeId);
    const showtimeMap = holdsByShowtime.get(id);
    if (!showtimeMap) return false;
    const entry = showtimeMap.get(seatKey);
    if (!entry) return false;
    if (entry.timer) clearTimeout(entry.timer);
    showtimeMap.delete(seatKey);
    if (showtimeMap.size === 0) {
      holdsByShowtime.delete(id);
    }
    return true;
  };

  const releaseSocketHolds = (socketId, targetShowtimeId = null) => {
    const affectedShowtimes = new Set();
    const showtimeIds = targetShowtimeId
      ? [String(targetShowtimeId)]
      : Array.from(holdsByShowtime.keys());

    for (const showtimeId of showtimeIds) {
      const showtimeMap = holdsByShowtime.get(showtimeId);
      if (!showtimeMap) continue;
      for (const [seatKey, entry] of Array.from(showtimeMap.entries())) {
        if (entry.socketId === socketId) {
          releaseSeatEntry(showtimeId, seatKey);
          affectedShowtimes.add(showtimeId);
        }
      }
    }

    for (const showtimeId of affectedShowtimes) {
      broadcastHolds(showtimeId);
    }
  };

  io.on('connection', (socket) => {
    socket.on('showtime:join', (payload = {}) => {
      const showtimeId = payload.showtimeId ? String(payload.showtimeId).trim() : '';
      if (!showtimeId) return;
      socket.join(getRoomName(showtimeId));
      socket.emit('seat:holds', {
        showtimeId,
        holds: serializeHolds(showtimeId),
      });
    });

    socket.on('showtime:leave', (payload = {}) => {
      const showtimeId = payload.showtimeId ? String(payload.showtimeId).trim() : '';
      if (!showtimeId) return;
      socket.leave(getRoomName(showtimeId));
      releaseSocketHolds(socket.id, showtimeId);
    });

    socket.on('seat:holding', (payload = {}) => {
      const showtimeId = payload.showtimeId ? String(payload.showtimeId).trim() : '';
      const row = payload.row !== undefined ? String(payload.row).trim().toUpperCase() : '';
      const number = Number(payload.number);
      const action = payload.action === 'release' ? 'release' : 'hold';

      if (!showtimeId || !row || !Number.isInteger(number) || number < 1) {
        return;
      }

      if (action === 'hold' && !socket.data.userId && !allowUnauthenticatedHolds) {
        socket.emit('seat:hold-rejected', { showtimeId, row, number, code: 'AUTH_REQUIRED', message: 'Vui lòng đăng nhập để giữ ghế.' });
        return;
      }

      const seatKey = `${row}-${number}`;
      let showtimeMap = holdsByShowtime.get(showtimeId);

      if (action === 'release') {
        if (showtimeMap) {
          const existing = showtimeMap.get(seatKey);
          if (existing && existing.socketId === socket.id) {
            releaseSeatEntry(showtimeId, seatKey);
            broadcastHolds(showtimeId);
          }
        }
        return;
      }

      if (!showtimeMap) {
        showtimeMap = new Map();
        holdsByShowtime.set(showtimeId, showtimeMap);
      }

      const existing = showtimeMap.get(seatKey);
      const userHoldCount = Array.from(showtimeMap.values()).filter((entry) => entry.userId === socket.data.userId && entry.expiresAt > Date.now()).length;
      if (!existing && userHoldCount >= 8) {
        socket.emit('seat:hold-rejected', { showtimeId, row, number, code: 'SEAT_LIMIT', message: 'Bạn chỉ có thể giữ tối đa 8 ghế.' });
        return;
      }
      if (existing && existing.socketId !== socket.id && existing.expiresAt > Date.now()) {
        socket.emit('seat:hold-rejected', {
          showtimeId,
          row,
          number,
          message: `Ghế ${row}${number} đang được người khác giữ chỗ.`,
        });
        return;
      }

      if (existing && existing.timer) {
        clearTimeout(existing.timer);
      }

      const timer = setTimeout(() => {
        if (releaseSeatEntry(showtimeId, seatKey)) {
          broadcastHolds(showtimeId);
        }
      }, holdTtlMs);
      if (typeof timer.unref === 'function') {
        timer.unref();
      }

      showtimeMap.set(seatKey, {
        row,
        number,
        socketId: socket.id,
        userId: socket.data.userId,
        expiresAt: Date.now() + holdTtlMs,
        timer,
      });

      broadcastHolds(showtimeId);
    });

    socket.on('disconnect', () => {
      releaseSocketHolds(socket.id);
    });
  });

  return io;
};

module.exports = {
  initSeatSocket,
  HOLD_TTL_MS,
};
