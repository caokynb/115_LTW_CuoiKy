const http = require('http');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '../.env') });

const app = require('./app');
const connectDB = require('./config/db');
const { initSeatSocket } = require('./socket/seatSocket');

connectDB();

const PORT = process.env.PORT || 5000;
const allowedOrigins = (process.env.CORS_ORIGINS || process.env.CLIENT_URL || 'http://localhost:3000')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const httpServer = http.createServer(app);
initSeatSocket(httpServer, { allowedOrigins });

const server = httpServer.listen(PORT, () => {
  console.log(`[Server] Đang chạy tại cổng ${PORT} trong môi trường ${process.env.NODE_ENV || 'development'}`);
  console.log(`[Server] URL kiểm tra: http://localhost:${PORT}/api/health`);
});

process.on('unhandledRejection', (err) => {
  console.error('[Unhandled Rejection] Đang tắt máy chủ do lỗi nghiêm trọng:', err.name, err.message);
  server.close(() => {
    process.exit(1);
  });
});

process.on('uncaughtException', (err) => {
  console.error('[Uncaught Exception] Lỗi nghiêm trọng:', err.name, err.message);
  process.exit(1);
});
