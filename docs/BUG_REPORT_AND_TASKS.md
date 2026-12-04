# BÁO CÁO KIỂM TRA TOÀN DIỆN CINEHUB & KẾ HOẠCH CHIA VIỆC KHẮC PHỤC

> **Dự án:** CineHub — Hệ thống đặt vé xem phim trực tuyến (`115_LTW_CuoiKy`)  
> **Ngày lập báo cáo:** 28/11/2026  
> **Nhánh kiểm tra:** `main` (working tree sạch)  
> **Bảng phân công đồng bộ:** Google Sheet `BTL CK WEB - N115` (`1lHbxLtxP3jEs96glTuInCU1sxlWGwoCeVQny_dirvSM`, tab `Task management`, dòng `90–95`)

---

## 1. TỔNG QUAN HIỆN TRẠNG & KẾT QUẢ KIỂM THỬ

### 1.1. Kết quả kiểm thử tự động tại thời điểm rà soát
| Cổng kiểm tra | Lệnh thực thi | Kết quả | Ghi chú quan trọng |
| :--- | :--- | :---: | :--- |
| Client Unit/Integration | `npm --prefix client test -- --watchAll=false` | **29/29 suites, 125/125 tests PASS** (`exit 0`) | Còn warning `act(...)` ở `Bookings.test.jsx`, `Movies.test.jsx`; `SeatSelection.jsx` (route chính) chưa có file test riêng |
| Client Production Build | `npm --prefix client run build` | **Compiled successfully** (`exit 0`) | `main.e4520f7f.js` (195.04 kB), `main.b66ca7ea.css` (14.8 kB) |
| Server Integration (`scripts.test`) | `npm --prefix server test` | **16/16 suites, 66/66 tests PASS** (`exit 0`) | Chạy với MongoDB Atlas (`.env`); đang **bỏ sót** 2 file test trong repo |
| Server Test bị sót #1 | `node --test src/tests/payment.test.js` | **2/2 PASS** (`exit 0`) | Chưa được đăng ký trong `server/package.json`; sẽ fail `401` nếu bật `PAYMENT_WEBHOOK_SECRET` |
| Server Test bị sót #2 | `node --test tests/tmdb-posters.test.js` | **3/3 PASS** (`exit 0`) | Chưa được đăng ký trong `server/package.json` |

### 1.2. Đánh giá tổng quan so với các website đặt vé thương mại
So với các nền tảng đặt vé thực tế (CGV, Lotte Cinema, Galaxy Cinema, BHD Star, MoMo/Moveek), CineHub hiện đạt khoảng **40–45% mức hoàn thiện sản phẩm thực tế**:
- **Nền tảng kỹ thuật lõi tốt:** Kiến trúc MERN chuẩn, có Dark/Light mode, tích hợp TMDB tiếng Việt, phân loại tuổi `P/K/T13/T16/T18/C`, Socket.IO giữ ghế + polling 5s, xử lý trùng ghế nguyên tử `E11000` (`409` + rollback), tính giá phía server, VietQR, combo bắp nước, coupon, điểm thưởng, vé QR và trang soát vé.
- **Điểm nghẽn lớn:** Các module nâng cao mới làm rời rạc, chưa khép kín liên tầng (ví dụ: check-in xong làm mất doanh thu & mở khóa ghế; `Cinema` chưa seed nên bộ lọc rạp rỗng; lọc ngày phim kiểm tra nhầm `releaseDate`; VietQR bỏ qua tích/trừ điểm & email; chưa có quên mật khẩu, ghế đôi/bảo trì, chặn ghế lẻ, cổng thanh toán thật).

---

## 2. DANH SÁCH LỖI ĐÃ PHÁT HIỆN & XÁC MINH THỰC TẾ

### 2.1. Mức độ Critical (Phá vỡ nghiệp vụ / Crash ứng dụng / Lỗ hổng bảo mật)

| Mã lỗi | Lỗi & Triệu chứng thực tế (Live + Code) | Vị trí mã nguồn | Hướng khắc phục | Task |
| :--- | :--- | :--- | :--- | :---: |
| **BUG-C01** | **Vé sau khi check-in bị mất khóa ghế (double-booking), biến mất khỏi doanh thu Dashboard và ẩn khỏi bộ lọc:** Sau khi soát vé chuyển `Booking`/`Ticket` sang `'checked-in'`, partial index + query giữ chỗ chỉ lọc `status: 'active'`, còn `stats.controller.js` chỉ lọc `confirmed`/`active`. Test live: Dashboard tụt ngay từ `240.000 ₫` (`2` vé) về `160.000 ₫` (`1` vé), `soldSeats` trả `[]`, `MyBookings` tab *"Đã xác nhận"* ẩn vé, và Admin vẫn bấm *"Hủy vé"* (`200`) được sau khi đã check-in. | `server/src/models/Ticket.js:57-63`<br>`server/src/controllers/booking.controller.js:274,420-424,557-588,624,878-886`<br>`server/src/controllers/payment.controller.js:296,425-429`<br>`server/src/controllers/showtime.controller.js:126-138`<br>`server/src/controllers/stats.controller.js:47,81,203` | Tạo hằng số trạng thái dùng chung: `ACTIVE_TICKET_STATUSES = ['active', 'checked-in']`, `REVENUE_BOOKING_STATUSES = ['confirmed', 'checked-in']`; cập nhật partial index `Ticket`, mọi pre-check/E11000 fallback, `stats`, `listBookings`; chặn hủy vé `checked-in`. | **P18** |
| **BUG-C02** | **Crash trắng màn hình tại Admin Coupons (`/admin/coupons`):** `Select.jsx:59` gọi `onChange(option.value)` (chuỗi), nhưng `Coupons.jsx` truyền `(e) => ... e.target.value`. Test live: bấm lọc trạng thái hoặc đổi loại giảm giá trong modal ném `TypeError: Cannot read properties of undefined (reading 'value')`. | `client/src/pages/admin/Coupons.jsx:236-241,388-393`<br>`client/src/components/ui/Select.jsx:59` | Sửa handler ở `Coupons.jsx` nhận trực tiếp giá trị `value` thay vì `e.target.value`; bổ sung test tương tác `Select` trong `Coupons.test.jsx`. | **P19** |
| **BUG-C03** | **Khóa đăng nhập `429` sau ~10 lần mở/F5 trang:** `<React.StrictMode>` abort request `GET /api/auth/me` khi unmount; `app.js` gắn `authLimiter` (`limit: 10`, `skipSuccessfulRequests: true`) cho toàn bộ `/api/auth/*`. Request abort không kích hoạt `finish` nên tụt hết quota và khóa luôn `/auth/login`. | `client/src/index.js:11`<br>`client/src/context/AuthContext.jsx:63,95-98`<br>`server/src/app.js:81`<br>`server/src/middleware/rateLimit.js:9-20` | Chỉ gắn `authLimiter` riêng cho `/api/auth/login` và `/api/auth/register` (không gắn lên `GET /api/auth/me`). | **P19** |
| **BUG-C04** | **Webhook thanh toán VietQR hở bảo mật & gây tự logout khi bật secret:** Nếu `PAYMENT_WEBHOOK_SECRET` trống -> bỏ qua xác thực secret (ai cũng xác nhận đơn miễn phí được) và mọi `status` khác `'failed'|'cancelled'` đều thành `'paid'`. Nếu bật secret -> nút Demo trên `Checkout.jsx` bị `401`, kích hoạt `axios.js` xóa token & logout user. Ngoài ra đơn đã hủy vẫn có thể bị webhook set lại thành `'confirmed'` trong khi `Ticket` vẫn `'cancelled'`. | `server/src/controllers/payment.controller.js:515-524,570-608`<br>`client/src/pages/Checkout.jsx:91-95`<br>`client/src/api/axios.js:48-56` | Fail-closed khi thiếu webhook secret ở prod; từ chối webhook nếu booking đã `cancelled`; không cho `axios.js` auto-logout trên `/payments/*`; tách cơ chế xác nhận demo ngoài prod. | **P19** |
| **BUG-C05** | **Đơn VietQR `pending` chưa thanh toán vẫn soát vé check-in được; giữ chỗ hết hạn không tự nhả:** `checkInBooking` không chặn `booking.status === 'pending'`; `expireStalePayments()` chỉ chạy khi gọi `/api/payments/*` nên quá hạn 10 phút vẫn khóa ghế ở `showtimes/:id` và `POST /bookings`. | `server/src/controllers/booking.controller.js:830-876`<br>`server/src/controllers/payment.controller.js:39-75` | `checkInBooking` chỉ cho phép `status === 'confirmed'`; chạy dọn `pending` hết hạn định kỳ hoặc trước khi kiểm tra ghế trống. | **P18**, **P19** |
| **BUG-C06** | **Khai thác điểm thưởng vô hạn & lệch luồng VietQR vs Booking thường:** `cancelBooking` không hoàn `pointsUsed`, không thu hồi `pointsEarned` (đặt rồi hủy trước 2h để cày điểm vô hạn), không giảm `Coupon.usedCount`. Trong khi đó `ConfirmDialog` có nút đặt thẳng không cần thanh toán, còn nhánh VietQR lại bỏ sót `pointsToUse`, 5% `pointsEarned` và không gửi email xác nhận. | `server/src/controllers/booking.controller.js:244-259,340-412,525-618`<br>`server/src/controllers/payment.controller.js:78-448,589-608`<br>`client/src/components/seat/ConfirmDialog.jsx:138-163` | Hoàn/thu hồi điểm (`type: 'refund'`) + hoàn `Coupon.usedCount` khi hủy vé; dùng atomic `$inc` chống race condition điểm; đồng bộ `pointsToUse`, `pointsEarned`, email vào `payment.controller.js` & `ConfirmDialog.jsx`. | **P18**, **P19**, **P20** |

### 2.2. Mức độ High (Sai lệch nghiệp vụ, mất dữ liệu hoặc trải nghiệm gãy)

| Mã lỗi | Lỗi & Nguyên nhân | Vị trí mã nguồn | Hướng khắc phục | Task |
| :--- | :--- | :--- | :--- | :---: |
| **BUG-H01** | **Email xác nhận luôn gửi sai tên phim & rạp:** `booking.controller.js:111` chỉ `.populate('roomId')` thiếu `movieId`, và `Room` chưa có `cinemaId` -> email luôn fallback thành `"Phim chiếu rạp CineHub"` và `"CineHub Cinema"`. | `server/src/controllers/booking.controller.js:111,377-382`<br>`server/src/services/email.service.js:78-84`<br>`server/src/tests/email.ticket.test.js:27-35` | Populate đủ `movieId` và `roomId.cinemaId`; escape HTML dữ liệu user; viết lại test khớp shape DB thật. | **P18**, **P20** |
| **BUG-H02** | **Lọc ngày phim lọc theo `releaseDate` thay vì suất chiếu:** Chọn *"Hôm nay"* ở `/movies` trả về rỗng trừ khi phim khởi chiếu đúng hôm nay. | `client/src/pages/Movies.jsx:57`<br>`server/src/controllers/movie.controller.js:63-70` | Query các `movieId` có suất chiếu hoạt động trong ngày rồi lọc danh sách phim. | **P20** |
| **BUG-H03** | **Cụm rạp rỗng & dữ liệu DB mẫu bẩn:** `seed/index.js` không tạo `Cinema`; `Room` thiếu `cinemaId`; Atlas đang có phim test bẩn (`"phuc mai"` link Wikipedia gây `ERR_BLOCKED_BY_ORB`, `"Probe Movie..."`, phim `coming_soon` có suất chiếu). | `server/src/models/Room.js`<br>`server/src/seed/index.js`<br>`client/src/components/cinema/CinemaSelector.jsx` | Thêm `cinemaId` vào `Room.js`, populate rạp cho suất/vé, seed đủ cụm rạp chuẩn & làm sạch dữ liệu bẩn. | **P20** |
| **BUG-H04** | **`MovieDetail` bỏ quên `ShowtimeList`, cho đặt suất quá khứ & giới hạn 20 suất:** `MovieDetail` render lưới phẳng, giữ nút *"Chọn ghế"* bật cho cả suất đã qua và không truyền `limit`. | `client/src/pages/MovieDetail.jsx:460-493`<br>`client/src/components/showtime/ShowtimeList.jsx` | Tích hợp `ShowtimeList`/`ShowtimeChip` (nhóm theo rạp & tab ngày), khóa suất đã qua, truyền `limit=100`. | **P20** |
| **BUG-H05** | **`SeatSelection.jsx` (route thật) im lặng khi chọn quá 8 ghế, thiếu `409` refresh & guard Admin:** Không đọc `selectBookingError`, không truyền `onConflict` cho `ConfirmDialog`, chưa chặn Admin đặt vé, và chưa có unit test. | `client/src/pages/SeatSelection.jsx:57-74,230-240`<br>`client/src/store/slices/bookingSlice.js:40` | Hiển thị toast lỗi 8 ghế, nối `onConflict` làm mới sơ đồ ghế, chặn Admin tại UI, viết `SeatSelection.test.jsx`. | **P20** |
| **BUG-H06** | **Hỏng phòng có > 26 hàng (`AA`, `AB`):** `Room.js` cho phép tối đa `50` hàng và `seed` sinh `AA+`, nhưng backend regex (`/^[A-Z]$/`) và `SeatMap.jsx` (`String.fromCharCode(65 + idx)`) đều lỗi từ hàng 27. | `server/src/controllers/booking.controller.js:83`<br>`server/src/controllers/payment.controller.js:143`<br>`client/src/components/booking/SeatMap.jsx:25` | Hỗ trợ nhãn hàng chuẩn spreadsheet (`A..Z, AA..AX`) đồng bộ cả client và server. | **P18**, **P20** |
| **BUG-H07** | **Sai xử lý lỗi `400` CastError vs `404` & props UI Kit:** `/movies/invalid-id` trả `400` khiến `MovieDetail` hiện banner lỗi DB thay vì EmptyState; `Movies.jsx` đọc `error.message` trên chuỗi string; `Admin/Coupons.jsx` truyền sai props `EmptyState` (`actionLabel`) và `TableSkeleton` (`cols={6}`); thiếu hoàn toàn React `ErrorBoundary`. | `server/src/controllers/movie.controller.js:148-163`<br>`client/src/pages/MovieDetail.jsx:142`<br>`client/src/pages/Movies.jsx:253`<br>`client/src/pages/admin/Coupons.jsx:245-259`<br>`client/src/App.jsx` | Trả `404` khi ID sai định dạng ObjectId; sửa `Movies.jsx` render `error`; sửa props `Coupons.jsx`; thêm `ErrorBoundary` bọc `App.jsx`. | **P19**, **P20** |
| **BUG-H08** | **Thiếu ràng buộc toàn vẹn Admin CRUD & Auth:** `room.controller.js` cho thu nhỏ phòng/sửa hàng VIP đang có vé tương lai & xóa phòng để ref mồ côi ở `Cinema.rooms`; `showtime.controller.js` cho tạo suất quá khứ, `vipPrice < standardPrice`, sửa suất đã có vé; `movie.controller.js` cho xóa phim còn suất/vé cũ; `PUT /api/users/me` lỗi 400 nếu `newPassword: ""` hoặc 500 nếu thiếu `Content-Type`; JWT không hết hiệu lực sau đổi mật khẩu. | `server/src/controllers/room.controller.js:70-115`<br>`server/src/controllers/showtime.controller.js:145-238`<br>`server/src/controllers/movie.controller.js:252-282`<br>`server/src/routes/user.routes.js:36-39`<br>`server/src/middleware/auth.js:9-52` | Bổ sung chặn theo vé active/checked-in ở Room/Showtime/Movie; validate `checkFalsy: true` & `req.body`; thêm `tokenVersion` vô hiệu JWT cũ. | **P19**, **P20**, **P22** |

### 2.3. Mức độ Medium / Low, Design System & WCAG 2.2 AA

- **Backend & Hợp đồng API:**
  - `server/package.json:10` thiếu `payment.test.js` và `tmdb-posters.test.js` (**P19**).
  - `/api/test-error` lộ ở production (`app.js:76-78`), `/api/health` chưa check DB `readyState`, JSON sai cú pháp trả `500` ở prod (`errorHandler.js:50-87`) (**P19**).
  - `showtime.controller.js:156,212` trả `errors` dạng object trong khi `axios.js:67` gọi `errors.join('. ')` (**P19**, **P20**).
  - `seatSocket.js` không xác thực token, không giới hạn 8 ghế/bounds và chỉ lưu RAM (**P22**).
  - `movie.validator.js` thiếu validate URL `posterUrl`, `MovieForm.jsx` bỏ `posterUrls` khi rỗng, `GET /api/movies` không giới hạn max `limit` (**P20**).
  - `server/src/scripts/testMovie.js` là file rỗng `0` bytes (**P21**).
- **Frontend & UX:**
  - `AuthContext.logout()` không xóa `selectedSeats` trong Redux; `Register.jsx` đánh mất `location.state.from`; URL `/admin/*` không hợp lệ nhảy ra `MainLayout` `NotFound` mất sidebar Admin (**P20**).
  - `MyBookings.jsx:58-82` race `loading = false` khi fallback API, thiếu tab/nhãn tiếng Việt `pending` & `checked-in`; `BookingDetail.jsx` hiện banner xanh *"Đặt vé thành công!"* ngay cả khi vé đã hủy (**P18**).
  - `Checkout.jsx:62-84` recreate interval mỗi lần poll, bọc nested `<main>`, thiếu `onError` cho QR (**P19**).
  - `RevenueChart.jsx:399` dùng class sai `dark:bg-cinema-surfaceElevated/95`; `Dashboard.jsx:88-98` bị HTML5 `min`/`max` chặn trước khi báo lỗi ngày (**P19**).
  - `Cinemas.jsx:92` dùng `window.confirm` và alert thô thay `Modal`/`useToast` (**P20**).
  - `TicketScanner.jsx` chỉ dùng `BarcodeDetector` (hỏng trên Firefox/Safari), không gửi `showtimeId`, dùng emoji thay SVG (**P18**).
  - Các file dead code trùng lặp chưa dọn: `pages/Seats.jsx`, `pages/BookingSuccess.jsx`, `components/CountdownTimer.jsx`, `components/seat/*` (**P21**).
- **Design Tokens & WCAG 2.2 AA:**
  - `tailwind.config.js` ghi đè `slate` bằng neutral grey và đặt `cinema.bg=#0a0a0a`, `primary=#881326`, lệch chuẩn `#020617`/`#e11d48` trong `AWESOME_DESIGN_SKILLS.md` (**P21**).
  - Lỗi tương phản `< 4.5:1`: `slate-400` trên nền trắng (~2.5:1), `slate-500` trên `#1c1c1c` (~3.54:1), `text-white` trên `bg-amber-500/90` (~2.15:1 ở `MovieDetail`) (**P21**).
  - `Modal`/`TrailerModal` thiếu focus trap & khôi phục focus; `HeroCarousel` slide ẩn (`aria-hidden`) vẫn tab được; nhiều bảng thiếu `scope="col"` và `min-w-[...]` khi cuộn mobile (`Profile`, `Coupons`, `TicketScanner`); SVG trang trí thiếu `aria-hidden="true"`; trộn lẫn `₫` và `đ` (**P18**, **P19**, **P21**).

---

## 3. TÍNH NĂNG QOL CẦN BỔ SUNG (BENCHMARK VỚI WEB ĐẶT VÉ THỰC TẾ)

### Nhóm P0 — Thiết yếu để vận hành như web đặt vé chuẩn
1. **Khép kín luồng thanh toán & hoàn/hủy:** Bỏ nút đặt miễn phí ở prod, thống nhất tích điểm + email + hoàn tiền/điểm/coupon khi hủy hoặc thanh toán VietQR, tự dọn `pending` hết hạn (**P18, P19, P20**).
2. **Hiển thị đầy đủ rạp & lịch chiếu thực tế:** Seed `Cinema`, gắn `Room.cinemaId`, lọc phim theo ngày có suất chiếu, hiện tab ngày/rạp ở `MovieDetail` và khóa suất quá khứ (**P20**).
3. **Xem ghế trước khi đăng nhập & lưu giỏ ghế:** Cho khách vãng lai xem sơ đồ ghế, chỉ yêu cầu đăng nhập khi thanh toán và khôi phục nguyên trạng ghế/combo đã chọn (**P22**).
4. **Quên / Đặt lại mật khẩu & Quản lý tài khoản:** `ForgotPassword` / `ResetPassword` qua email và trang `/admin/users` (**P22**).

### Nhóm P1 — Nâng cấp QoL ngang tầm CGV / Lotte / MoMo
5. **Khám phá phim & Đặt vé nhanh:** Widget *Đặt vé nhanh* ở `Home`, tìm kiếm toàn cục trên header, lọc định dạng `2D/3D/IMAX` & `Phụ đề/Lồng tiếng`, nút xem nhanh trailer & điểm sao trên `MovieCard` (**P23**).
6. **Quy tắc chọn ghế & vận hành phòng:** Chặn để trống 1 ghế lẻ (orphan-seat), đồng bộ `CountdownTimer` theo TTL thật, đánh dấu ghế bảo trì, khoảng nghỉ 15 phút dọn phòng giữa các suất chiếu, đánh giá phim chỉ dành cho khách *"Đã mua vé"* kèm sửa/xóa (**P22, P23**).
7. **Hậu mãi & Tiện ích:** Áp dụng thật giảm giá theo hạng thành viên (`5%/7%/10%`), giới hạn coupon mỗi user, tiếp tục thanh toán đơn `pending` ở `MyBookings`, tải vé / lịch `.ics` / xuất CSV admin (**P18, P23**).

### Nhóm P2 — Mở rộng tương lai (ngoài phạm vi sprint hiện tại)
- Cổng thanh toán thật VNPay/MoMo/Thẻ (adapter production), ghế đôi Sweetbox/ghế xe lăn + zoom/minimap phòng lớn, *"Nhắc tôi"* phim sắp chiếu & email nhắc giờ chiếu, trang chi tiết rạp kèm bản đồ, biểu đồ Gantt xếp lịch Admin, dynamic SEO/OpenGraph.

---

## 4. BẢNG PHÂN CÔNG CÔNG VIỆC ĐÃ CẬP NHẬT TRÊN GOOGLE SHEET

Toàn bộ các lỗi và tính năng QoL còn thiếu đã được gom thành **6 task tổng hợp (`P18–P23`, tổng `+37h`, trạng thái `Chưa làm`)** giao trọn cho **Phúc** trên Google Sheet `Task management` (dòng `90–95`).

### 4.1. Thống kê tổng hợp trên Sheet sau cập nhật
| Thành viên | Số việc cũ -> mới | Đã xong | Tổng giờ mới | Ghi chú việc còn lại |
| :--- | :---: | :---: | :---: | :--- |
| **Kỳ** | 22 -> 22 | 22 | 105h | Hoàn thành toàn bộ |
| **Tuấn Anh** | 22 -> 22 | 20 | 95h | Còn `A13`, `A14` (báo cáo/video) |
| **Phúc** | 17 -> **23** | 16 | **111h** | Còn `P15` (4h) + **`P18–P23` (37h)** |
| **Tú** | 14 -> 14 | 14 | 57h | Hoàn thành toàn bộ |
| **Tổng** | **81** | **72 (88.9%)** | **368h** | |

### 4.2. Chi tiết 6 nhiệm vụ của Phúc (khớp 100% với dòng 90–95 trên Sheet)

| ID | Giai đoạn | Người | Giờ | Trạng thái | Phụ thuộc | Nội dung gộp nhiều đầu việc | File/thư mục được sửa | Nhánh git |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- | :--- | :--- |
| **P18** | 4. Hoàn thiện & kiểm thử | Phúc | 6 | Chưa làm | T05, T16, T17, T18, P08, P10 | 1) Chuẩn hóa vòng đời `checked-in` (`Ticket.js` partial index, `booking.controller.js`, `stats.controller.js` tính `confirmed`+`checked-in`, `showtime.controller.js` `soldSeats`, chặn check-in `pending` & hủy `checked-in`, thêm `checked-in` vào `listBookings`);<br>2) Sửa `cancelBooking` hoàn `pointsUsed`, thu hồi `pointsEarned` (`refund`), hoàn `Coupon.usedCount`, atomic `$inc`, hỗ trợ hàng ghế `AA+`;<br>3) Sửa `email.service.js`/`ticketEmail.html` (`populate` `movieId`, escape HTML, kèm combo/giảm giá), `MyBookings.jsx` (race loading, 4 trạng thái, nút QR), `BookingDetail.jsx` (banner đúng status), `TicketScanner.jsx` (`showtimeId`, fallback `jsQR`, SVG icon) | `server/src/models/Ticket.js; server/src/controllers/booking.controller.js; server/src/controllers/stats.controller.js; server/src/services/email.service.js; server/src/templates/ticketEmail.html; server/src/tests/*; client/src/pages/MyBookings.jsx; client/src/pages/BookingDetail.jsx; client/src/components/ticket/TicketQR.jsx; client/src/pages/admin/TicketScanner.jsx` | `fix/ticket-lifecycle-stats-email` |
| **P19** | 4. Hoàn thiện & kiểm thử | Phúc | 6 | Chưa làm | K03, K12, K16, A24, P18 | 1) Tách `authLimiter` khỏi `GET /api/auth/me` (tránh StrictMode `429` khóa login);<br>2) Fail-closed `PAYMENT_WEBHOOK_SECRET` ở prod, chặn webhook resurrect đơn `cancelled`, đồng bộ `pointsToUse`/`pointsEarned`/email/cron dọn `pending` ở `payment.controller.js`; sửa `axios.js` không auto-logout khi webhook `401`, sửa `Checkout.jsx` (poll deps, nested `<main>`, QR fallback);<br>3) Tắt `/api/test-error` ở prod, check DB ở `/api/health`, JSON `400` ở `errorHandler.js`, validator `PUT /users/me`;<br>4) Fix crash `Select` & props ở `admin/Coupons.jsx`, sửa `Dashboard.jsx` (`noValidate`, giữ chart khi lỗi) & `RevenueChart.jsx` (`dark:bg-cinema-elevated/95`), thêm `payment.test.js` & `tmdb-posters.test.js` vào `server/package.json` | `server/package.json; server/src/app.js; server/src/middleware/rateLimit.js; server/src/middleware/errorHandler.js; server/src/routes/user.routes.js; server/src/controllers/payment.controller.js; client/src/api/axios.js; client/src/pages/Checkout.jsx; client/src/pages/admin/Coupons.jsx; client/src/pages/admin/Dashboard.jsx; client/src/components/admin/RevenueChart.jsx` | `fix/auth-payment-admin-crash` |
| **P20** | 4. Hoàn thiện & kiểm thử | Phúc | 7 | Chưa làm | A02, A04, P01, P02, P07, P16, P19 | 1) Thêm `ErrorBoundary` bọc `App.jsx` & fallback 404 `/admin/*`; `AuthContext.logout()` gọi `clearSeats()`; `Login`/`Register` giữ `state.from`;<br>2) Sửa `SeatSelection.jsx` (báo lỗi 8 ghế, `onConflict` làm mới 409, chặn Admin, viết test), `SeatMap.jsx` (`AA+`), `CountdownTimer` (sticky + `<60s` pulse), `ConfirmDialog.jsx` (truyền `pointsToUse` vào VietQR, ẩn nút miễn phí ở prod);<br>3) Gắn `cinemaId` vào `Room.js`, seed `Cinema` & dọn dữ liệu bẩn trên Atlas trong `seed/index.js`, chặn sửa/xóa phòng & suất có vé bán / suất quá khứ / `vipPrice < standardPrice`, thay `window.confirm` ở `Cinemas.jsx`;<br>4) Sửa `movie.controller.js` (lọc `date` theo suất chiếu, `404` ObjectId sai, max `limit`, validate `posterUrl`, chặn xóa phim còn lịch sử vé), `Movies.jsx` (`error` string), `MovieDetail.jsx` (tích hợp `ShowtimeList`/`ShowtimeChip` khóa suất quá khứ, `limit=100`) | `server/src/models/Room.js; server/src/controllers/room.controller.js; server/src/controllers/cinema.controller.js; server/src/controllers/showtime.controller.js; server/src/controllers/movie.controller.js; server/src/validators/movie.validator.js; server/src/seed/*; client/src/App.jsx; client/src/context/AuthContext.jsx; client/src/components/ui/ErrorBoundary.jsx; client/src/pages/Login.jsx; client/src/pages/Register.jsx; client/src/pages/SeatSelection.jsx; client/src/components/booking/SeatMap.jsx; client/src/components/seat/ConfirmDialog.jsx; client/src/pages/Movies.jsx; client/src/pages/MovieDetail.jsx; client/src/components/showtime/*; client/src/pages/admin/Cinemas.jsx` | `fix/booking-cinema-movie-flow` |
| **P21** | 4. Hoàn thiện & kiểm thử | Phúc | 4 | Chưa làm | A18, A20, P20 | Chuẩn hóa `tailwind.config.js` theo `AWESOME_DESIGN_SKILLS.md` (`#020617`, `#0f172a`, `#e11d48`) và sửa toàn bộ lỗi tương phản WCAG 2.2 AA (`slate-400`/`500`, `text-slate-950` trên `amber-500`); focus trap `Modal`/`TrailerModal`, `tabIndex={-1}` slide ẩn `HeroCarousel`, `scope="col"`, `aria-hidden` cho SVG, thống nhất `₫`, `min-w` bảng `Profile.jsx`; xóa các file dead/legacy | `client/tailwind.config.js; client/src/index.css; client/src/components/ui/*; client/src/components/home/HeroCarousel.jsx; client/src/components/movie/*; client/src/pages/Profile.jsx; client/src/pages/Seats.jsx (xóa); client/src/pages/BookingSuccess.jsx (xóa); client/src/components/CountdownTimer.jsx (xóa); client/src/components/seat/* (xóa bản cũ); server/src/scripts/testMovie.js (xóa)` | `fix/design-tokens-a11y-cleanup` |
| **P22** | 5. Nâng cao (tùy chọn) | Phúc | 7 | Chưa làm | P18, P19, P20 | 1) Quên mật khẩu / Đặt lại mật khẩu (`POST /api/auth/forgot-password`, `/reset-password`, token hash có hạn, `tokenVersion` vô hiệu JWT cũ, `ForgotPassword`/`ResetPassword`);<br>2) Trang Admin `/admin/users` (xem, khóa/mở, đổi role);<br>3) Cho phép khách vãng lai xem sơ đồ ghế (chỉ yêu cầu login khi thanh toán và khôi phục ghế/combo qua `sessionStorage`), chặn để trống 1 ghế lẻ (orphan-seat), xác thực JWT + giới hạn 8 ghế trên `seatSocket.js` & xử lý `seat:hold-rejected` | `server/src/models/User.js; server/src/controllers/auth.controller.js; server/src/routes/auth.routes.js; server/src/routes/admin.routes.js; server/src/middleware/auth.js; server/src/socket/seatSocket.js; client/src/App.jsx; client/src/store/slices/bookingSlice.js; client/src/hooks/useSocketSeats.js; client/src/pages/ForgotPassword.jsx; client/src/pages/ResetPassword.jsx; client/src/pages/admin/Users.jsx; client/src/layouts/AdminLayout.jsx` | `feat/auth-recovery-guest-seats` |
| **P23** | 5. Nâng cao (tùy chọn) | Phúc | 7 | Chưa làm | P17, P20, P21 | 1) Widget *Đặt vé nhanh* trên `Home.jsx`, thanh tìm kiếm header trên `MainLayout.jsx`, lọc định dạng `2D/3D/IMAX` & `Phụ đề/Lồng tiếng` + độ tuổi, nút trailer & điểm sao trên `MovieCard.jsx`;<br>2) Xác thực khách đã mua vé mới được đánh giá + sửa/xóa review + `averageRating`;<br>3) Buffer 15 phút dọn phòng giữa suất chiếu & khóa ghế bảo trì (`disabledSeats`) trên `RoomForm.jsx`;<br>4) Áp dụng thật `discountRate` (`5%/7%/10%`) theo hạng thành viên, giới hạn `maxUsesPerUser` & danh sách voucher khả dụng ở `CouponInput.jsx`, xuất CSV danh sách vé ở `admin/Bookings.jsx` và cập nhật `docs/api.md` | `server/src/models/* (Showtime, Review, Coupon); server/src/controllers/* (review, coupon, loyalty); server/src/routes/movie.routes.js; client/src/pages/Home.jsx; client/src/layouts/MainLayout.jsx; client/src/components/movie/*; client/src/components/admin/*; client/src/components/seat/CouponInput.jsx; client/src/pages/admin/Bookings.jsx; docs/api.md` | `feat/qol-discovery-reviews-loyalty` |

---

## 5. THỨ TỰ TRIỂN KHAI & QUY TẮC KIỂM THỬ

1. **Thứ tự thực hiện tuần tự cho Phúc:** `P18` (lỗi lõi check-in/hủy/email) $\rightarrow$ `P19` (bảo mật `429`/webhook/Coupons/Dashboard) $\rightarrow$ `P20` (ghế/rạp/lọc phim/ErrorBoundary) $\rightarrow$ `P21` (WCAG/tokens/dọn code thừa) $\rightarrow$ `P22` (quên mật khẩu/users/khách xem ghế) $\rightarrow$ `P23` (QoL khám phá/review/loyalty/CSV/docs).
2. **Cổng kiểm tra bắt buộc trước mỗi lần merge (theo `WORKFLOW.md`):**
   - `npm --prefix client test -- --watchAll=false` (`exit 0`)
   - `npm --prefix client run build` (`exit 0`)
   - `npm --prefix server test` (`exit 0`)
   - Cập nhật trạng thái trên Google Sheet (`Đang làm` $\rightarrow$ `Chờ review` $\rightarrow$ `Xong`).
