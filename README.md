# FoodFinder Backend (Node.js + Express + MongoDB)

Backend thật cho app Flutter FoodFinder — thay toàn bộ mock data bằng MongoDB, hỗ trợ
đăng nhập một lần (dùng offline sau đó), tải dữ liệu theo bán kính/khu vực khi người
dùng chủ động chọn, và có sẵn chỗ tích hợp một nguồn AI thật cho tìm kiếm theo prompt.

## 1. Cách vận hành đáp ứng từng yêu cầu

### Đăng nhập một lần, dùng offline được
`POST /api/auth/register` và `POST /api/auth/login` trả về một JWT **sống 365 ngày**
(`JWT_EXPIRES_IN` trong `.env`). App Flutter chỉ cần gọi 1 trong 2 API này **một lần**,
lưu token vào bộ nhớ an toàn trên máy (khuyến nghị `flutter_secure_storage`). Từ đó:
- App coi "đã đăng nhập" bằng cách kiểm tra token đã lưu + hạn dùng **ngay trên máy**,
  không cần gọi lại server mỗi lần mở app → mở được cả khi offline.
- Token chỉ được gửi lên server khi thật sự cần (tải dữ liệu, gọi AI, đồng bộ...).
- `POST /api/auth/revoke-all` để đăng xuất khỏi mọi thiết bị khi cần (tăng `tokenVersion`,
  làm mọi token cũ hết hiệu lực ngay cả khi chưa hết hạn).

### Dữ liệu thật trong MongoDB (không còn mock)
Toàn bộ quán ăn nằm trong collection `places` (xem `src/models/Place.js`), có toạ độ
GeoJSON + index `2dsphere` để truy vấn theo bán kính, và trường `province`/`city` để
truy vấn theo khu vực hành chính. Chạy `npm run seed` để nạp bộ dữ liệu khởi tạo (cấu
trúc giống dữ liệu sản xuất thật — ở Hà Nội và TP.HCM). Trong vận hành thật, các bản ghi
nên được đồng bộ định kỳ từ một pipeline nội dung/đối tác (`source: 'partner_feed'`) thay
vì chỉ chạy seed một lần.

Mỗi địa điểm có `updatedAt` (Mongoose tự quản lý) — endpoint tải dữ liệu hỗ trợ tham số
`since` để chỉ lấy phần **đã thay đổi kể từ lần đồng bộ trước**, đúng theo yêu cầu "lưu
từ phiên có kết nối wifi kể từ lần cuối cùng": app chỉ cần lưu lại thời điểm đồng bộ
thành công gần nhất, và khi có wifi lần sau, gọi lại `POST /api/places/download` kèm
`since` = thời điểm đó để tải phần chênh lệch thay vì tải lại toàn bộ.

### Chỉ tải khi người dùng chọn, theo bán kính/khu vực
- `GET /api/areas` — danh sách tỉnh/thành (+ quận/huyện) đang có dữ liệu, để hiển thị cho
  người dùng chọn.
- `POST /api/places/download` (yêu cầu đăng nhập) — endpoint DUY NHẤT trả dữ liệu hàng
  loạt để lưu offline, nhận `{ mode: 'radius'|'area'|'province', lat, lng, radiusKm,
  province, city, since, priceMin, priceMax, foodTypes, minRating }`. Server không có bất
  kỳ cơ chế nào tự đẩy dữ liệu — chỉ trả kết quả khi client gọi, và client (Flutter) chỉ
  nên gọi endpoint này từ một hành động rõ ràng của người dùng (nút "Tải xuống"), không
  bao giờ gọi ngầm/tự động hay theo lịch.
- `GET /api/places/nearby` — dùng để HIỂN THỊ quanh vị trí hiện tại khi đang online (nhẹ,
  không lưu offline), khác với `/download` ở trên.

> **Cập nhật cách lọc (quan trọng với dữ liệu thật):** quán nhập từ OpenStreetMap/Geoapify chưa có đánh giá (rating = 0) và giá chỉ là
> ước lượng. Vì vậy AI chỉ **loại cứng** theo loại món (và giá thật); đánh giá/giá ước lượng/khoảng cách là tín hiệu **xếp hạng**.
> Nếu quanh bạn có ít quán trong bán kính suy ra từ câu hỏi ("gần đây" ≈ 1,5 km) thì tự mở rộng dần tới 5 km và trả kèm `notes`.
> Giới hạn: bộ phân tích mặc định (`mock`) chỉ hiểu loại món, giá, khoảng cách, đánh giá — **không** hiểu "yên tĩnh", "cho 5 người",
> "tối nay" (dữ liệu hiện có không chứa thông tin về không gian/sức chứa/giờ mở cửa chi tiết). Chạy `npm test` để kiểm thử.

### Chỗ tích hợp AI thật (tìm quán theo prompt)
Toàn bộ logic AI cô lập trong `src/services/ai/`:
```
services/ai/
  index.js            ← factory chọn provider theo AI_PROVIDER trong .env
  mockProvider.js      ← mặc định, luật + từ khoá tiếng Việt, KHÔNG tốn phí, luôn chạy được
  geminiProvider.js    ← Google Gemini (free tier), chỉ cần điền GEMINI_API_KEY
  groqProvider.js       ← Groq/Llama (free tier), chỉ cần điền GROQ_API_KEY
```
Mỗi provider chỉ cần triển khai một hàm `parsePrompt(prompt)` trả về tiêu chí lọc có cấu
trúc (`foodTypes`, `priceMax`, `maxDistanceKm`, `minRating`, `keywords`). `aiController.js`
dùng tiêu chí đó để truy vấn MongoDB THẬT rồi chấm điểm phù hợp — **AI chỉ phân tích câu
hỏi, dữ liệu trả về luôn là quán ăn thật trong database**, không bịa. Muốn đổi/thêm nguồn
AI khác: thêm một file mới cùng thư mục với đúng hàm `parsePrompt`, đăng ký vào
`PROVIDERS` trong `index.js`, đổi `AI_PROVIDER` trong `.env` — không phải sửa gì ở
controller/route.
Nếu provider AI thật lỗi hoặc chưa cấu hình key, hệ thống tự động rơi về `mockProvider`
để API không bao giờ "chết" vì AI ngoài.

### Ngân sách hạn chế — các lựa chọn miễn phí
| Thành phần        | Gợi ý miễn phí                                           |
|--------------------|-----------------------------------------------------------|
| Database           | [MongoDB Atlas M0](https://www.mongodb.com/atlas) — 512MB, miễn phí vĩnh viễn |
| Hosting API        | [Render](https://render.com) / [Railway](https://railway.app) — free tier      |
| AI (tuỳ chọn)      | [Google Gemini API](https://aistudio.google.com/app/apikey) — free tier hào phóng, không cần thẻ |
| AI (thay thế)      | [Groq API](https://console.groq.com/keys) — free tier, tốc độ rất nhanh (Llama) |

Mặc định `AI_PROVIDER=mock` nên **không cấu hình gì cũng chạy được, không phát sinh chi
phí** — chỉ bật Gemini/Groq khi thực sự muốn có AI hiểu ngôn ngữ tự nhiên tốt hơn.

## 2. Cài đặt & chạy

```bash
cp .env.example .env      # rồi điền MONGODB_URI, JWT_SECRET
npm install
npm run seed               # (tuỳ chọn) nạp vài quán mẫu để có dữ liệu ngay khi mới cài
npm run dev                 # http://localhost:4000
```

## 2b. Nhập dữ liệu quán ăn THẬT (thay cho dữ liệu mẫu)

`npm run seed` chỉ nạp vài bản ghi gõ tay để có dữ liệu ngay sau khi cài — **không
phải nguồn dữ liệu chính thức**. Để có dữ liệu quán ăn thật (tên/địa chỉ/toạ độ thật),
dùng `scripts/importPlaces.js`, lấy dữ liệu từ **Goong Places API** (nhà cung cấp bản
đồ Việt Nam, có gói miễn phí).

### Lấy API Key Goong (miễn phí)
1. Vào https://account.goong.io → **Đăng ký** tài khoản (không cần thẻ tín dụng).
2. Vào mục **API Keys** → **Create new key** → sao chép **REST API Key** (dùng cho
   Place API — khác với Maptiles Key dùng cho hiển thị bản đồ, xem mục 2c).
3. Dán vào `.env`:
   ```
   GOONG_API_KEY=dán_key_vào_đây
   ```
4. Gói miễn phí: **30.000 lượt gọi/tháng** — đủ dùng để nhập dữ liệu nhiều khu vực.

### Chạy nhập dữ liệu
```bash
node scripts/importPlaces.js --lat 21.0285 --lng 105.8542 --radius 3 --province "Hà Nội"
```
Script sẽ: tìm quán theo một danh sách từ khoá tiếng Việt (phở, bún, lẩu, nướng, cơm,
món Nhật, món Hàn, chay, cà phê, đồ ăn nhanh) quanh toạ độ đã cho → lấy tên/địa chỉ/
toạ độ thật của từng quán từ Goong → **ghi (upsert) thẳng vào MongoDB**, gắn
`source: 'partner_feed'` và `needsReview: true`. Chạy lại với toạ độ khác (TP.HCM, Đà
Nẵng...) để mở rộng dần vùng phủ dữ liệu — script tự bỏ qua các quán đã có (theo tên +
địa chỉ) nên chạy lại nhiều lần là an toàn.

**Giới hạn cần biết:** Goong Places chỉ cung cấp tên/địa chỉ/toạ độ thật — KHÔNG có
giá, giờ mở cửa, đánh giá, ảnh (không phải dữ liệu họ bán). Các trường này được nhập
với giá trị khởi tạo tạm (`priceMin/priceMax` mặc định, `rating: 0`, không ảnh) và đánh
dấu `needsReview: true` trong MongoDB — dùng `db.places.find({needsReview: true})`
(hoặc MongoDB Compass) để tìm và bổ sung thủ công, hoặc nối thêm một nguồn dữ liệu
khác có đủ thông tin này (ví dụ cho các quán đối tác, nhập tay qua một trang quản trị
riêng — ngoài phạm vi repo này).

### 2b-bis. Lấy quán ăn thật QUANH VỊ TRÍ NGƯỜI DÙNG — miễn phí, KHÔNG cần API key (khuyên dùng)

Nguồn: **OpenStreetMap** (Overpass API + Nominatim). Đây là cách để app luôn có quán thật
ở bất cứ đâu người dùng đang đứng, không phải chạy script thủ công cho từng khu vực.

- **Qua app:** nút **"Lấy quán thật"** trên banner trang chủ gọi
  `POST /api/places/import-nearby { lat, lng, radiusKm }` (yêu cầu đăng nhập, tối đa 8 lần/10 phút,
  bán kính tối đa 5 km). Backend lấy quán từ OSM → lưu MongoDB (upsert theo `externalId` nên không
  trùng) → trả về toàn bộ quán trong bán kính. Chỉ chạy khi người dùng chủ động bấm.
- **Qua dòng lệnh** (nạp sẵn cả thành phố): `node scripts/importOverpass.js --lat 21.0285 --lng 105.8542 --radius 5 --province "Hà Nội"`
  (muốn phủ rộng hơn 5 km: chạy nhiều lần với các toạ độ tâm khác nhau, nghỉ vài giây giữa các lần).
- **Cần cấu hình duy nhất:** `OSM_USER_AGENT` trong `.env` (kèm email liên hệ của bạn) — chính sách
  sử dụng OSM yêu cầu ứng dụng tự nhận diện. Không có API key nào.

**Dữ liệu OSM có gì / không có gì:** có tên, toạ độ, loại hình (nhà hàng/cà phê/đồ ăn nhanh), thường
có giờ mở cửa và đôi khi có địa chỉ. **Không có** giá, đánh giá, ảnh — các trường này được ước lượng
tạm theo loại món và đánh dấu `needsReview: true` (tìm bằng `db.places.find({needsReview: true})`).
Độ phủ ở Việt Nam khá tốt ở Hà Nội/TP.HCM/Đà Nẵng nhưng thưa hơn ở tỉnh nhỏ — khu vực nào OSM chưa
có quán thì app sẽ báo rõ thay vì hiển thị danh sách rỗng khó hiểu. Muốn bổ sung dữ liệu: đóng góp
trực tiếp lên openstreetmap.org (quán bạn thêm sẽ xuất hiện cho mọi người).

**Tên tỉnh/thành** lấy từ thẻ `addr:*` của OSM, nếu thiếu thì tra ngược bằng Nominatim.
Máy chủ Overpass chính lỗi/quá tải sẽ tự chuyển sang máy chủ dự phòng.

### 2b-ter. Nguồn dữ liệu quán có API key: Geoapify (thay Goong — đăng ký chỉ cần email)

Nếu không xác thực được tài khoản Goong, dùng **Geoapify Places API**: dựng trên dữ liệu OpenStreetMap nhưng đã chuẩn hoá
địa chỉ (quận/thành phố), loại hình, giờ mở cửa — sạch và đầy đủ hơn Overpass thô.

**Lấy key (không cần thẻ tín dụng, không cần xác minh danh tính):**
1. Vào https://myprojects.geoapify.com → **Sign up** bằng email → xác nhận email.
2. Tạo một **Project** mới → copy **API Key** hiện ra.
3. Điền vào `.env` của backend:
   ```
   GEOAPIFY_API_KEY=dán_key_vào_đây
   PLACES_PROVIDER=auto
   ```
4. Gói miễn phí: **3.000 credit/ngày** (mỗi lần "Lấy quán ăn quanh đây" tốn vài credit tuỳ số quán trả về — xem bảng giá
   hiện hành của Geoapify).

`PLACES_PROVIDER`: `auto` (mặc định) = có key thì dùng Geoapify, key sai/hết hạn mức/lỗi mạng thì **tự rơi về OpenStreetMap**
(không cần key) · `geoapify` = ép dùng Geoapify, lỗi thì báo rõ (không lộ key trong log) · `overpass` = chỉ dùng OpenStreetMap.
Quán lấy từ hai nguồn dùng chung `externalId` (`osm:node/…`) nên không bị trùng bản ghi.

> **Chưa kiểm chứng với key thật:** tên trường của Geoapify (`properties.name`, `categories`, `datasource.raw`…) được viết theo
> tài liệu và đã kiểm thử với dữ liệu mẫu cùng định dạng (`npm test`), nhưng chưa gọi API thật. Lần đầu có key, hãy thử một lần
> "Lấy quán ăn quanh đây" và xem log backend; nếu báo lỗi, gửi lại nội dung để chỉnh `geoapifyMapper.js`.

**Kiểm thử không cần MongoDB/mạng:** `npm test` (giả lập `fetch` và model) — phủ mapper OSM, mapper Geoapify, chọn nguồn, tự
chuyển dự phòng và việc không lộ API key.

### 2d. Đánh giá, ảnh quán, địa chỉ cụ thể, phân tích cảm xúc

- **Đánh giá & bình luận:** `Review` (mỗi người một đánh giá/quán). Khi lưu, bình luận được phân tích cảm xúc tiếng Việt
  (`src/services/sentiment.js`); điểm trung bình và số đánh giá của quán được tính lại từ các đánh giá thật.
- **Ảnh & kiểm duyệt:** ảnh người dùng đóng góp đi qua chính sách duyệt (AI tuỳ chọn → có mặt tại quán ≤ `PHOTO_PRESENCE_METERS` → chờ duyệt; báo cáo ≥ `PHOTO_REPORT_THRESHOLD` thì tự ẩn). Duyệt tay: `node scripts/moderatePhotos.js list|approve|reject`. Chi tiết: `docs/BAO_CAO_DO_AN.md` mục 8b.
- **Ảnh:** ảnh tự động từ thẻ OSM `image`/`wikimedia_commons` (nếu có) + ảnh người dùng đóng góp, lưu tại `UPLOADS_DIR` (mặc định `./uploads`)
  và phục vụ qua `/uploads`. Khi triển khai lên dịch vụ có đĩa tạm (Render/Railway free) cần gắn ổ đĩa bền vững hoặc dùng dịch vụ lưu trữ ảnh.
- **Địa chỉ cụ thể:** `GET /api/places/:id/address` tra địa chỉ từ toạ độ (Geoapify nếu có key, không thì Nominatim) và lưu lại.
  Là địa chỉ *gần nhất theo toạ độ*, có thể thiếu số nhà nếu OpenStreetMap chưa có.
- **Số liệu & công thức cho báo cáo:** xem `docs/BAO_CAO_DO_AN.md`; chạy `npm test` và `npm run eval:sentiment`.

### 2c. Lấy API Key cho bản đồ (hiển thị tile, khác với Places ở trên)
Phía app Flutter (không phải backend này) cần một key riêng để hiển thị bản đồ đẹp
hơn — xem hướng dẫn **MapTiler** trong README của `foodfinder_flutter`. Backend không
cần biết key này vì app gọi thẳng máy chủ tile, không qua backend.

## 3. Danh sách API chính

| Method | Endpoint                              | Auth | Mô tả |
|--------|----------------------------------------|------|-------|
| POST   | `/api/auth/register`                   | –    | Đăng ký, trả JWT sống 365 ngày |
| POST   | `/api/auth/login`                      | –    | Đăng nhập, trả JWT |
| GET    | `/api/auth/me`                         | ✔    | Lấy hồ sơ hiện tại (khi online) |
| POST   | `/api/auth/revoke-all`                 | ✔    | Đăng xuất khỏi mọi thiết bị |
| GET    | `/api/places/nearby?lat=&lng=&radiusKm=`| –   | Quán quanh vị trí (hiển thị khi online) |
| GET    | `/api/places/by-area?province=&city=`  | –    | Quán theo khu vực |
| GET    | `/api/places/:id`                      | –    | Chi tiết một quán |
| POST   | `/api/places/download`                 | ✔    | **Tải hàng loạt để dùng offline** (radius/area/province) |
| POST   | `/api/places/import-nearby`            | ✔    | **Lấy quán thật quanh vị trí** từ OpenStreetMap (miễn phí) |
| GET    | `/api/areas`                           | –    | Danh sách tỉnh/thành đang có dữ liệu |
| PATCH  | `/api/users/me`                        | ✔    | Cập nhật hồ sơ (họ tên/vị trí/ảnh đại diện) |
| PATCH  | `/api/users/me/preferences`            | ✔    | Cập nhật sở thích ăn uống |
| POST   | `/api/users/me/favorites/:placeId`     | ✔    | Bật/tắt yêu thích |
| GET/POST/DELETE | `/api/users/me/history/search`| ✔    | Lịch sử tìm kiếm |
| GET/POST | `/api/users/me/history/interactions`| ✔    | Lịch sử tương tác |
| POST   | `/api/ai/suggest`                      | tuỳ chọn | Gợi ý quán theo prompt tự nhiên (điểm tích hợp AI) |
| GET    | `/api/places/:id/reviews`              | tuỳ chọn | Đánh giá & bình luận của quán + tóm tắt (cảm xúc, khía cạnh, điểm Bayesian) |
| POST   | `/api/places/:id/reviews`              | ✔    | Viết/sửa đánh giá (1–5 sao + bình luận), tự phân tích cảm xúc |
| DELETE | `/api/places/:id/reviews/me`           | ✔    | Xoá đánh giá của mình |
| POST   | `/api/places/:id/photos`               | ✔    | Đóng góp ảnh cho quán (base64, JPEG/PNG/WebP ≤ 4 MB); trả `status` approved/pending |
| POST   | `/api/places/:id/photos/report`        | ✔    | Báo cáo ảnh không đúng quán / không phù hợp / spam |
| GET    | `/api/places/:id/address`              | ✔    | Địa chỉ cụ thể (tra từ toạ độ nếu đang trống/sơ sài rồi lưu lại) |
| GET    | `/api/health`                          | –    | Kiểm tra server còn sống |

## 4. Cấu trúc thư mục

```
src/
  config/     env.js (đọc & validate .env), db.js (kết nối MongoDB)
  models/     User, Place, SearchHistory, Interaction (Mongoose)
  middleware/ auth.js (JWT), errorHandler.js
  services/   geo.js (truy vấn theo bán kính/khu vực), ai/ (điểm tích hợp AI)
  controllers/ auth, place, area, user, ai
  routes/      ghép controller với URL + rate limit
  app.js       cấu hình Express (helmet, cors, rate limit...)
  server.js    điểm khởi động
scripts/
  seed.js      nạp dữ liệu quán ăn ban đầu
```

## 5. Việc cần làm phía app Flutter (bước tiếp theo, chưa nằm trong phần này)

- Thay `lib/data/mock_data.dart` bằng một lớp `ApiClient` gọi các endpoint trên.
- Lưu JWT bằng `flutter_secure_storage`; `AppState.isLoggedIn` chuyển thành "có token hợp
  lệ đã lưu cục bộ hay không" thay vì gọi server.
- Màn hình "Bản đồ offline" hiện có gọi `POST /api/places/download` khi người dùng bấm
  tải, lưu kết quả vào một DB cục bộ (ví dụ `sqlite`/`drift`) thay cho danh sách tĩnh.
- Màn hình Tìm kiếm AI gọi `POST /api/ai/suggest` thay vì dữ liệu giả lập.

Nói "tiếp tục" nếu bạn muốn mình triển khai luôn phần Flutter kết nối API này.
