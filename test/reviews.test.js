// Kiểm thử: phân tích cảm xúc, tóm tắt đánh giá (Bayesian), review controller, tải ảnh, tra địa chỉ.
// Không cần MongoDB/mạng/npm install. Chạy: node test/reviews.test.js
const path = require('path');
const os = require('os');
const fs = require('fs');
const assert = require('assert');
const root = path.resolve(__dirname, '..') + path.sep;
const inject = (rel, exp) => { const p = require.resolve(root + rel); require.cache[p] = { id: p, filename: p, loaded: true, exports: exp }; };

const UPLOADS = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-uploads-'));
const ENV = { geoapifyApiKey: '', geminiApiKey: '', geminiModel: 'gemini-test', imageModeration: 'off', photoPresenceMeters: 300, photoReportThreshold: 3, nominatimUrl: 'https://nominatim.test', osmUserAgent: 'Test/1.0', uploadsDir: UPLOADS };
inject('src/config/env.js', ENV);

const sentiment = require(root + 'src/services/sentiment.js');
const { summarizeReviews, bayesianAverage } = require(root + 'src/services/reviewSummary.js');
const reverse = require(root + 'src/services/reverseAddress.js');
const { extractImages } = require(root + 'src/services/placesSource/overpassMapper.js');

const label = (t, r) => sentiment.analyze(t, r).label;

async function expectStatus(promiseFn, status) {
  let err;
  try { await promiseFn(); } catch (e) { err = e; }
  assert(err && err.statusCode === status, `mong đợi lỗi ${status}, nhận: ${err && (err.statusCode || err.message)}`);
}

(async () => {
  // ================= 1) PHÂN TÍCH CẢM XÚC =================
  assert.strictEqual(label('Phở ngon quá, nước dùng đậm đà, nhân viên nhiệt tình'), 'positive');
  assert.strictEqual(label('Đồ ăn dở, phục vụ chậm, không bao giờ quay lại'), 'negative');   // lỗi cũ: cụm 5 từ bị cắt → tích cực
  assert.strictEqual(label('Quán ổn, giá hơi đắt'), 'neutral');                                // lỗi cũ: "hơi" bị nhận nhầm là "hôi"
  assert.strictEqual(label('Không ngon lắm'), 'negative');                                     // phủ định + "lắm"
  assert.strictEqual(label('Pho ngon, gia re, se quay lai'), 'positive');                      // không dấu
  assert.strictEqual(label('không tệ'), 'positive');                                           // phủ định của từ tiêu cực
  assert.strictEqual(label('Quán rất ồn ào, không thoải mái'), 'negative');
  assert.strictEqual(label('Quán ổn'), 'positive');                                            // "ổn" ≠ "ồn"
  assert.strictEqual(label('Quán ồn'), 'negative');
  assert.strictEqual(label('Ồn ào nhưng đồ ăn rất ngon'), 'positive');                         // mệnh đề sau "nhưng" được nhấn mạnh
  assert.strictEqual(label('Đồ ăn ngon nhưng phục vụ quá chậm, chờ lâu'), 'negative');
  assert.strictEqual(label('Ngon 😋😋'), 'positive');
  assert.strictEqual(label('Thất vọng 😡'), 'negative');
  assert.strictEqual(sentiment.analyze('Cũng bình thường', 3).source, 'rating');               // không có từ cảm xúc → dùng số sao
  assert.strictEqual(sentiment.analyze('', 5).label, 'positive');
  assert.strictEqual(sentiment.analyze('', 1).label, 'negative');
  assert.strictEqual(sentiment.analyze('', undefined).source, 'none');
  // Hồi quy: từ chức năng bỏ dấu không được khớp nhầm từ khác trong ẩm thực/đời sống
  assert.strictEqual(label('Thức ăn có mùi lạ, ăn xong đau bụng, tệ'), 'negative');             // "đau" ≠ "đâu" (phủ định)
  assert.strictEqual(label('Canh chua ngon'), 'positive');                                      // "chua" (vị chua) ≠ "chưa" (phủ định)
  assert.strictEqual(label('Chưa ngon'), 'negative');
  assert.strictEqual(label('Bún chả chuẩn vị Hà Nội, thịt nướng thơm'), 'positive');           // "chả" là món, không phải phủ định
  assert.strictEqual(label('View sông đẹp, quán sạch sẽ'), 'positive');                         // "sông" ≠ từ nối "song"
  const asp = sentiment.analyze('Ồn ào nhưng đồ ăn rất ngon').aspects;
  assert(asp.food > 0.3 && asp.ambience < -0.2, JSON.stringify(asp));                          // cảm xúc theo khía cạnh
  const noNoise = sentiment.analyze('Đồ ăn dở, phục vụ chậm').aspects;
  assert.strictEqual('ambience' in noNoise, false);                                            // "đồ" không bị nhầm thành "dơ"
  const s5 = sentiment.analyze('Phở ngon quá, rẻ, nhân viên nhiệt tình');
  assert(s5.score > 0.9 && s5.keywords.every((k) => k.polarity === 'positive'));
  console.log('✔ Cảm xúc tiếng Việt: phủ định, nhấn mạnh, không dấu, "nhưng", emoji, khía cạnh, dự phòng theo sao (gồm 2 lỗi đã sửa)');

  // ================= 2) TÓM TẮT + BAYESIAN =================
  assert.strictEqual(bayesianAverage(5, 1, 3.8, 5), 4);                                         // (1/6)*5 + (5/6)*3.8
  assert.strictEqual(bayesianAverage(0, 0, 3.8), 3.8);
  assert(bayesianAverage(4.8, 200, 3.8) > bayesianAverage(5, 1, 3.8));                          // 200 đánh giá 4,8★ > 1 đánh giá 5★
  assert(Math.abs(bayesianAverage(4.8, 200, 3.8) - 4.78) < 0.01);
  const mk = (rating, text) => { const a = sentiment.analyze(text, rating); return { rating, sentiment: { label: a.label }, aspects: a.aspects, keywords: a.keywords }; };
  const sum = summarizeReviews([mk(5, 'Phở ngon quá'), mk(5, 'Ngon, nhân viên nhiệt tình'), mk(2, 'Đắt, phục vụ chậm'), mk(3, '')], { globalMean: 3.8 });
  assert.strictEqual(sum.count, 4); assert.strictEqual(sum.average, 3.8);
  assert.deepStrictEqual(sum.distribution, { 1: 0, 2: 1, 3: 1, 4: 0, 5: 2 });
  assert.strictEqual(sum.sentiment.positive.count, 2); assert.strictEqual(sum.sentiment.negative.count, 1); assert.strictEqual(sum.sentiment.neutral.count, 1);
  assert.strictEqual(sum.sentiment.positive.percent, 50);
  assert(sum.keywords.length > 0 && sum.keywords[0].count >= sum.keywords[sum.keywords.length - 1].count);
  const priceAspect = sum.aspects.find((a) => a.key === 'price');
  assert(priceAspect && priceAspect.negativePercent === 100);
  assert.deepStrictEqual(summarizeReviews([]).distribution, { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });
  assert.strictEqual(summarizeReviews([]).average, 0);
  console.log('✔ Tóm tắt: phân bố sao, tỷ lệ cảm xúc, khía cạnh, từ khoá; Bayesian xếp 200×4,8★ trên 1×5★');

  // ================= 3) ĐỊA CHỈ =================
  assert.strictEqual(reverse.needsAddressLookup({ address: reverse.PLACEHOLDER }), true);
  assert.strictEqual(reverse.needsAddressLookup({ address: '' }), true);
  assert.strictEqual(reverse.needsAddressLookup({ address: 'Bát Đàn' }), true);                  // quá sơ sài
  assert.strictEqual(reverse.needsAddressLookup({ address: '61 Đinh Tiên Hoàng, Hoàn Kiếm, Hà Nội' }), false);
  assert.strictEqual(reverse.needsAddressLookup({ address: 'Bát Đàn', addressResolved: true }), false);
  assert.strictEqual(reverse.composeFromGeoapify({ housenumber: '10', street: 'Lý Quốc Sư', suburb: 'Hàng Trống', district: 'Hoàn Kiếm', city: 'Hà Nội', state: 'Hà Nội' }), '10 Lý Quốc Sư, Hàng Trống, Hoàn Kiếm, Hà Nội');
  assert.strictEqual(reverse.composeFromGeoapify({ formatted: 'Khu phố 3, Việt Nam', address_line2: 'Khu phố 3, Việt Nam' }), 'Khu phố 3');
  assert.strictEqual(reverse.composeFromNominatim({ house_number: '5', road: 'Bát Đàn', suburb: 'Hàng Bồ', city_district: 'Hoàn Kiếm', city: 'Hà Nội' }), '5 Bát Đàn, Hàng Bồ, Hoàn Kiếm, Hà Nội');
  assert.strictEqual(reverse.composeFromNominatim({ country: 'Việt Nam' }), null);
  const calls = [];
  global.fetch = async (url, opts = {}) => {
    const u = String(url); calls.push(u);
    const json = (status, data) => ({ ok: status < 400, status, json: async () => data });
    if (u.startsWith('https://api.geoapify.com')) return ENV._geoFail ? json(500, {}) : json(200, { results: [{ housenumber: '12', street: 'Hàng Gai', suburb: 'Hàng Gai', district: 'Hoàn Kiếm', city: 'Hà Nội' }] });
    if (u.startsWith('https://nominatim.test')) return ENV._nomEmpty ? json(200, {}) : json(200, { address: { road: 'Tràng Tiền', suburb: 'Tràng Tiền', city_district: 'Hoàn Kiếm', city: 'Hà Nội' } });
    throw new Error('URL bất ngờ ' + u);
  };
  assert.strictEqual(await reverse.lookup(21.03, 105.85), 'Tràng Tiền, Hoàn Kiếm, Hà Nội');        // không key → Nominatim
  assert(calls.every((c) => !c.includes('geoapify')) && calls[0].includes('accept-language=vi'));
  ENV.geoapifyApiKey = 'KEY'; calls.length = 0;
  assert.strictEqual(await reverse.lookup(21.03, 105.85), '12 Hàng Gai, Hàng Gai, Hoàn Kiếm, Hà Nội'); // có key → Geoapify (phố Hàng Gai thuộc phường Hàng Gai: giữ cả hai)
  ENV._geoFail = true; calls.length = 0;
  assert.strictEqual(await reverse.lookup(21.03, 105.85), 'Tràng Tiền, Hoàn Kiếm, Hà Nội');     // Geoapify lỗi → Nominatim
  ENV.geoapifyApiKey = ''; ENV._geoFail = false;
  console.log('✔ Địa chỉ: nhận diện địa chỉ sơ sài, ghép địa chỉ Việt Nam, Geoapify → Nominatim dự phòng');

  // ================= 4) ẢNH TỪ OSM =================
  assert.deepStrictEqual(extractImages({ image: 'https://x.test/a.jpg' }), ['https://x.test/a.jpg']);
  assert.deepStrictEqual(extractImages({ wikimedia_commons: 'File:Pho Thin.jpg' }), ['https://commons.wikimedia.org/wiki/Special:FilePath/Pho%20Thin.jpg?width=800']);
  assert.deepStrictEqual(extractImages({ image: 'javascript:alert(1)', wikimedia_commons: 'Category:Hanoi' }), []);   // từ chối URL lạ
  console.log('✔ Ảnh từ thẻ OSM: image / wikimedia_commons, từ chối URL không phải http(s)');

  // ================= 5) REVIEW CONTROLLER (DB giả lập trong bộ nhớ) =================
  const reviews = []; const placeUpdates = [];
  const OID = (s) => ({ toString: () => s });
  const PLACE_ID = 'a'.repeat(24);
  const chain = (rows) => { let r = [...rows]; const q = { select: () => q, sort: () => { r.sort((a, b) => b.createdAt - a.createdAt); return q; }, limit: (n) => { r = r.slice(0, n); return q; }, populate: () => { r = r.map((x) => ({ ...x, user: users[x.user] || null })); return q; }, lean: async () => r, then: (res, rej) => Promise.resolve(r).then(res, rej) }; return q; };
  const users = { u1: { _id: OID('u1'), fullName: 'An', avatarUrl: null }, u2: { _id: OID('u2'), fullName: 'Bình', avatarUrl: 'x.png' } };
  let clock = 1000;
  inject('src/models/Review.js', {
    findOneAndUpdate: async (filter, update) => {
      let doc = reviews.find((r) => r.place === filter.place && r.user === filter.user.toString());
      if (!doc) { doc = { _id: OID('r' + reviews.length), place: filter.place, user: filter.user.toString(), createdAt: new Date(clock++) }; reviews.push(doc); }
      Object.assign(doc, update.$set);
      return { toObject: () => ({ ...doc }) };
    },
    find: (filter) => chain(reviews.filter((r) => r.place === filter.place)),
    deleteOne: async (f) => { const i = reviews.findIndex((r) => r.place === f.place && r.user === f.user.toString()); if (i >= 0) reviews.splice(i, 1); },
    aggregate: async () => [{ avg: 4, n: 3 }],
  });
  // Kho PlacePhoto giả lập: hỗ trợ find (place/user/url:$in/status), create, findOne.
  const photoDocs = [];
  const eq = (a, b) => String(a) === String(b);
  const matchPhoto = (d, f) => Object.entries(f).every(([k, v]) => {
    if (v && typeof v === 'object' && v.$in) return v.$in.map(String).includes(String(d[k]));
    return eq(d[k], v);
  });
  inject('src/models/PlacePhoto.js', {
    create: async (d) => { const doc = { _id: OID('p' + photoDocs.length), reports: [], createdAt: new Date(), ...d, save: async () => {} }; photoDocs.push(doc); return doc; },
    find: (f) => chain(photoDocs.filter((d) => matchPhoto(d, f))),
    findOne: async (f) => photoDocs.find((d) => matchPhoto(d, f)) || null,
  });
  const places = { [PLACE_ID]: { _id: PLACE_ID, imageUrls: [''], address: reverse.PLACEHOLDER, location: { coordinates: [105.85, 21.03] }, save: async function () { placeUpdates.push('saved'); } } };
  inject('src/models/Place.js', {
    findById: (id) => { const p = places[id] || null; const q = { select: () => q, lean: async () => p, then: (res, rej) => Promise.resolve(p).then(res, rej) }; return q; },
    updateOne: async (f, u) => { placeUpdates.push(u.$set); },
  });
  const rc = require(root + 'src/controllers/reviewController.js');
  const call = (handler, req) => new Promise((resolve, reject) => handler({ params: {}, query: {}, body: {}, ...req }, { status() { return this; }, json: resolve }, reject));
  const U1 = { _id: OID('u1'), fullName: 'An', avatarUrl: null }; const U2 = { _id: OID('u2'), fullName: 'Bình', avatarUrl: 'x.png' };

  let out = await call(rc.submitReview, { params: { id: PLACE_ID }, user: U1, body: { rating: 5, comment: 'Phở ngon quá, nhân viên nhiệt tình' } });
  assert.deepStrictEqual(out.place, { rating: 5, reviewCount: 1 });
  assert.strictEqual(out.review.mine, true); assert.strictEqual(out.review.sentiment, 'positive');
  out = await call(rc.submitReview, { params: { id: PLACE_ID }, user: U1, body: { rating: 4, comment: 'Ổn' } });     // cùng người gửi lại = cập nhật
  assert.deepStrictEqual(out.place, { rating: 4, reviewCount: 1 }); assert.strictEqual(reviews.length, 1);
  photoDocs.push({ _id: OID('pp1'), place: PLACE_ID, user: 'u2', url: `/uploads/places/${PLACE_ID}/ok.jpg`, status: 'approved', reports: [] });
  photoDocs.push({ _id: OID('pp2'), place: PLACE_ID, user: 'u1', url: `/uploads/places/${PLACE_ID}/theirs.jpg`, status: 'approved', reports: [] });     // ảnh của NGƯỜI KHÁC
  out = await call(rc.submitReview, { params: { id: PLACE_ID }, user: U2, body: { rating: 2, comment: 'Đắt, phục vụ chậm', photos: [`/uploads/places/${PLACE_ID}/ok.jpg`, `/uploads/places/${PLACE_ID}/theirs.jpg`, '/uploads/places/other/x.jpg', 'http://evil/x.jpg', `/uploads/places/${PLACE_ID}/../../etc/passwd`] } });
  assert.deepStrictEqual(out.place, { rating: 3, reviewCount: 2 });
  assert.deepStrictEqual(reviews[1].photos, [`/uploads/places/${PLACE_ID}/ok.jpg`]);                                // chỉ nhận ảnh của chính quán này
  await expectStatus(() => call(rc.submitReview, { params: { id: PLACE_ID }, user: U1, body: { rating: 6 } }), 400);
  await expectStatus(() => call(rc.submitReview, { params: { id: PLACE_ID }, user: U1, body: { rating: 3.5 } }), 400);
  await expectStatus(() => call(rc.submitReview, { params: { id: 'xyz' }, user: U1, body: { rating: 3 } }), 404);
  await expectStatus(() => call(rc.submitReview, { params: { id: 'b'.repeat(24) }, user: U1, body: { rating: 3 } }), 404);
  const list = await call(rc.listReviews, { params: { id: PLACE_ID }, user: U2 });
  assert.strictEqual(list.reviews.length, 2); assert.strictEqual(list.reviews.find((r) => r.mine).user.fullName, 'Bình');
  assert.strictEqual(list.summary.count, 2); assert.strictEqual(list.summary.average, 3);
  out = await call(rc.deleteMyReview, { params: { id: PLACE_ID }, user: U2 });
  assert.deepStrictEqual(out.place, { rating: 4, reviewCount: 1 });
  console.log('✔ Review: một người một đánh giá/quán (gửi lại = cập nhật), cập nhật điểm trung bình, lọc ảnh lạ, kiểm tra đầu vào, danh sách + tóm tắt + cờ "mine", xoá');

  // ================= 6) TẢI ẢNH (chính sách kiểm duyệt) + BÁO CÁO + ĐỊA CHỈ =================
  const policy = require(root + 'src/services/photoPolicy.js');
  const moderation = require(root + 'src/services/imageModeration.js');
  const photoAdmin = require(root + 'src/services/photoAdmin.js');

  // --- chính sách thuần ---
  const dec = (o) => policy.decidePhotoStatus({ aiVerdict: 'unknown', aiConfigured: false, distanceMeters: null, trusted: false, presenceMeters: 300, ...o });
  assert.strictEqual(dec({ aiVerdict: 'unsafe', distanceMeters: 10, trusted: true }).status, 'rejected');          // AI chặn thắng mọi thứ khác
  assert.strictEqual(dec({ aiVerdict: 'irrelevant', distanceMeters: 10 }).status, 'rejected');
  assert.strictEqual(dec({ aiConfigured: true, aiVerdict: 'unknown', distanceMeters: 10, trusted: true }).status, 'pending');   // AI bật mà lỗi → không tự duyệt
  assert.strictEqual(dec({ aiConfigured: true, aiVerdict: 'ok', distanceMeters: 10 }).status, 'approved');
  assert.strictEqual(dec({ distanceMeters: 299 }).status, 'approved');                                              // đang ở quán
  assert.strictEqual(dec({ distanceMeters: 301 }).status, 'pending');                                               // ở xa → chờ duyệt
  assert.strictEqual(dec({ distanceMeters: null }).reason, 'no_location');
  assert.strictEqual(dec({ distanceMeters: 5000, trusted: true }).status, 'approved');                              // người dùng tin cậy
  assert(Math.abs(policy.haversineMeters(21.03, 105.85, 21.03, 105.8527) - 280) < 5);                               // ~0,0027° kinh độ ≈ 280 m ở vĩ độ 21°
  const st = (...x) => x.map((status) => ({ status }));
  assert.strictEqual(policy.isTrusted(st('approved', 'approved', 'approved')), true);
  assert.strictEqual(policy.isTrusted(st('approved', 'approved')), false);
  assert.strictEqual(policy.isTrusted(st('approved', 'approved', 'approved', 'hidden')), false);                    // một vi phạm là mất tin cậy
  assert.strictEqual(policy.shouldAutoHide(2, 3), false); assert.strictEqual(policy.shouldAutoHide(3, 3), true);
  console.log('✔ Chính sách duyệt ảnh: AI > có mặt tại quán > tin cậy > chờ duyệt; AI lỗi không tự duyệt; ngưỡng 300 m; tự ẩn khi đủ báo cáo');

  // --- AI thị giác (giả lập Gemini) ---
  assert.deepStrictEqual(moderation.parseVerdict({ safe: true, relevant: true, category: 'food' }), { verdict: 'ok', reason: 'food' });
  assert.strictEqual(moderation.parseVerdict({ safe: false, relevant: true }).verdict, 'unsafe');
  assert.strictEqual(moderation.parseVerdict({ safe: true, relevant: false }).verdict, 'irrelevant');
  assert.strictEqual(moderation.parseVerdict({ foo: 1 }).verdict, 'unknown');
  assert.strictEqual((await moderation.check(Buffer.from('x'), 'image/png')).verdict, 'unknown');                    // chưa bật → không gọi mạng
  ENV.imageModeration = 'gemini'; ENV.geminiApiKey = 'GKEY';
  let geminiBody = null; let geminiMode = 'ok';
  const baseFetch = global.fetch;
  global.fetch = async (url, opts = {}) => {
    if (String(url).startsWith('https://generativelanguage.googleapis.com')) {
      geminiBody = JSON.parse(opts.body);
      const json = (status, data) => ({ ok: status < 400, status, json: async () => data });
      if (geminiMode === 'http500') return json(500, {});
      if (geminiMode === 'blocked') return json(200, { promptFeedback: { blockReason: 'SAFETY' } });
      const verdicts = { ok: { safe: true, relevant: true, category: 'food' }, unsafe: { safe: false, relevant: false, reason: 'nsfw' }, irrelevant: { safe: true, relevant: false, reason: 'selfie' } };
      return json(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(verdicts[geminiMode]) }] } }] });
    }
    return baseFetch(url, opts);
  };
  assert.strictEqual(moderation.isConfigured(), true);
  assert.strictEqual((await moderation.check(Buffer.from('abc'), 'image/png')).verdict, 'ok');
  assert.strictEqual(geminiBody.contents[0].parts[1].inline_data.mime_type, 'image/png');                           // ảnh gửi dạng base64
  assert.strictEqual(geminiBody.generationConfig.responseMimeType, 'application/json');
  geminiMode = 'blocked'; assert.strictEqual((await moderation.check(Buffer.from('a'), 'image/png')).verdict, 'unsafe');   // Gemini tự chặn → coi là không an toàn
  geminiMode = 'http500'; assert.strictEqual((await moderation.check(Buffer.from('a'), 'image/png')).verdict, 'unknown');
  ENV.imageModeration = 'off'; ENV.geminiApiKey = '';
  console.log('✔ Kiểm duyệt AI (giả lập Gemini): ok / không an toàn / không liên quan / bị chặn / lỗi → unknown; chưa bật thì không gọi mạng');

  // --- tải ảnh qua controller ---
  const extras = require(root + 'src/controllers/placeExtrasController.js');
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const NEAR = { lat: 21.0301, lng: 105.8501 }; const FAR = { lat: 21.1, lng: 105.9 };
  const body = (extra) => ({ imageBase64: PNG.toString('base64'), mimeType: 'image/png', ...extra });

  out = await call(extras.uploadPhoto, { params: { id: PLACE_ID }, user: U1, body: body(NEAR) });                      // đang ở quán → duyệt ngay
  assert.strictEqual(out.status, 'approved');
  assert(out.url.startsWith(`/uploads/places/${PLACE_ID}/`) && out.url.endsWith('.png'));
  assert(fs.existsSync(path.join(UPLOADS, out.url.replace('/uploads/', ''))));
  assert(places[PLACE_ID].imageUrls.includes(out.url));
  const approvedUrl = out.url;

  out = await call(extras.uploadPhoto, { params: { id: PLACE_ID }, user: U1, body: body(FAR) });                       // ở xa → chờ duyệt, KHÔNG công khai
  assert.strictEqual(out.status, 'pending'); assert(out.message.includes('chờ duyệt'));
  assert.strictEqual(places[PLACE_ID].imageUrls.includes(out.url), false);
  const pendingUrl = out.url;
  out = await call(extras.uploadPhoto, { params: { id: PLACE_ID }, user: U2, body: body({}) });                        // không gửi vị trí → chờ duyệt
  assert.strictEqual(out.status, 'pending'); assert.strictEqual(out.reason, 'no_location');

  // người dùng tin cậy (3 ảnh đã duyệt, chưa vi phạm) → duyệt dù ở xa
  for (let i = 0; i < 3; i += 1) photoDocs.push({ _id: OID('t' + i), place: PLACE_ID, user: 'u3', url: `/uploads/places/${PLACE_ID}/t${i}.jpg`, status: 'approved', reports: [] });
  out = await call(extras.uploadPhoto, { params: { id: PLACE_ID }, user: { _id: OID('u3'), fullName: 'C' }, body: body(FAR) });
  assert.deepStrictEqual([out.status, out.reason], ['approved', 'trusted_user']);

  // AI bật: không an toàn → 422, không lưu file, ghi nhật ký "rejected"; AI lỗi → chờ duyệt dù đang ở quán
  ENV.imageModeration = 'gemini'; ENV.geminiApiKey = 'GKEY';
  const filesBefore = fs.readdirSync(path.join(UPLOADS, 'places', PLACE_ID)).length;
  geminiMode = 'unsafe';
  await expectStatus(() => call(extras.uploadPhoto, { params: { id: PLACE_ID }, user: U1, body: body(NEAR) }), 422);
  geminiMode = 'irrelevant';
  await expectStatus(() => call(extras.uploadPhoto, { params: { id: PLACE_ID }, user: U1, body: body(NEAR) }), 422);
  assert.strictEqual(fs.readdirSync(path.join(UPLOADS, 'places', PLACE_ID)).length, filesBefore);                       // không có file nào bị lưu
  assert.strictEqual(photoDocs.filter((d) => d.status === 'rejected').length, 2);
  geminiMode = 'http500';
  out = await call(extras.uploadPhoto, { params: { id: PLACE_ID }, user: U1, body: body(NEAR) });
  assert.deepStrictEqual([out.status, out.reason], ['pending', 'ai_unavailable']);
  geminiMode = 'ok';
  out = await call(extras.uploadPhoto, { params: { id: PLACE_ID }, user: { _id: OID('u9'), fullName: 'Z' }, body: body(NEAR) });
  assert.strictEqual(out.status, 'approved');
  ENV.imageModeration = 'off'; ENV.geminiApiKey = '';
  global.fetch = baseFetch;

  // kiểm tra đầu vào vẫn chặt
  await expectStatus(() => call(extras.uploadPhoto, { params: { id: PLACE_ID }, user: U1, body: { imageBase64: Buffer.from('<?php echo 1;').toString('base64'), mimeType: 'image/png', ...NEAR } }), 400);   // file giả danh
  await expectStatus(() => call(extras.uploadPhoto, { params: { id: PLACE_ID }, user: U1, body: body({ mimeType: 'application/pdf' }) }), 400);
  await expectStatus(() => call(extras.uploadPhoto, { params: { id: PLACE_ID }, user: U1, body: { imageBase64: Buffer.concat([PNG.slice(0, 8), Buffer.alloc(4 * 1024 * 1024)]).toString('base64'), mimeType: 'image/png' } }), 413);
  const saved = places[PLACE_ID].imageUrls;
  places[PLACE_ID].imageUrls = Array.from({ length: 20 }, (_, i) => `/uploads/places/${PLACE_ID}/${i}.jpg`);
  await expectStatus(() => call(extras.uploadPhoto, { params: { id: PLACE_ID }, user: U1, body: body(NEAR) }), 409);
  places[PLACE_ID].imageUrls = saved;
  console.log('✔ Tải ảnh: ở quán → duyệt; ở xa/không vị trí → chờ duyệt (không công khai); tin cậy → duyệt; AI chặn → 422 không lưu file; AI lỗi → chờ duyệt');

  // --- báo cáo & tự ẩn ---
  const reportBody = (url, reason) => ({ url, reason });
  const R = (n) => ({ _id: OID('rep' + n), fullName: 'R' + n });
  await expectStatus(() => call(extras.reportPhoto, { params: { id: PLACE_ID }, user: U1, body: reportBody(approvedUrl, 'spam') }), 400);               // không báo cáo ảnh của mình
  await expectStatus(() => call(extras.reportPhoto, { params: { id: PLACE_ID }, user: R(1), body: reportBody(`/uploads/places/${PLACE_ID}/none.jpg`, 'spam') }), 404);
  await expectStatus(() => call(extras.reportPhoto, { params: { id: PLACE_ID }, user: R(1), body: reportBody('/uploads/places/other/x.jpg', 'spam') }), 400);
  let rep = await call(extras.reportPhoto, { params: { id: PLACE_ID }, user: R(1), body: reportBody(approvedUrl, 'not_this_place') });
  assert.deepStrictEqual([rep.reported, rep.hidden], [true, false]);
  rep = await call(extras.reportPhoto, { params: { id: PLACE_ID }, user: R(1), body: reportBody(approvedUrl, 'spam') });          // cùng người báo cáo lại → không tính thêm
  assert.strictEqual(rep.duplicate, true);
  await call(extras.reportPhoto, { params: { id: PLACE_ID }, user: R(2), body: reportBody(approvedUrl, 'inappropriate') });
  assert(places[PLACE_ID].imageUrls.includes(approvedUrl));                                                                        // 2 báo cáo: chưa ẩn
  rep = await call(extras.reportPhoto, { params: { id: PLACE_ID }, user: R(3), body: reportBody(approvedUrl, 'inappropriate') });  // báo cáo thứ 3 → tự ẩn
  assert.strictEqual(rep.hidden, true);
  assert.strictEqual(places[PLACE_ID].imageUrls.includes(approvedUrl), false);
  assert.strictEqual(photoDocs.find((d) => d.url === approvedUrl).status, 'hidden');
  console.log('✔ Báo cáo ảnh: không tự báo cáo, mỗi người một lần, đủ 3 báo cáo → tự ẩn khỏi quán');

  // --- ảnh trong đánh giá: người khác chỉ thấy ảnh đã duyệt ---
  reviews.length = 0;
  photoDocs.push({ _id: OID('rv1'), place: PLACE_ID, user: 'u1', url: `/uploads/places/${PLACE_ID}/rv-ok.jpg`, status: 'approved', reports: [] });
  photoDocs.push({ _id: OID('rv2'), place: PLACE_ID, user: 'u1', url: `/uploads/places/${PLACE_ID}/rv-pending.jpg`, status: 'pending', reports: [] });
  await call(rc.submitReview, { params: { id: PLACE_ID }, user: U1, body: { rating: 5, comment: 'Ngon', photos: [`/uploads/places/${PLACE_ID}/rv-ok.jpg`, `/uploads/places/${PLACE_ID}/rv-pending.jpg`] } });
  const asOther = await call(rc.listReviews, { params: { id: PLACE_ID }, user: U2 });
  assert.deepStrictEqual(asOther.reviews[0].photos, [`/uploads/places/${PLACE_ID}/rv-ok.jpg`]);                                     // người khác: chỉ ảnh đã duyệt
  const asAuthor = await call(rc.listReviews, { params: { id: PLACE_ID }, user: U1 });
  assert.strictEqual(asAuthor.reviews[0].photos.length, 2);                                                                        // tác giả: thấy cả ảnh đang chờ duyệt
  console.log('✔ Ảnh trong đánh giá: người khác chỉ thấy ảnh đã duyệt, tác giả thấy tất cả ảnh của mình; chỉ đính kèm ảnh do chính mình tải');

  // --- thao tác của người duyệt ---
  const admPhoto = { url: `/uploads/places/${PLACE_ID}/adm.png`, status: 'pending', moderation: {}, save: async () => {} };
  fs.writeFileSync(path.join(UPLOADS, 'places', PLACE_ID, 'adm.png'), PNG);
  const admPlace = { imageUrls: [], save: async () => {} };
  await photoAdmin.approvePhoto(admPhoto, admPlace);
  assert.deepStrictEqual([admPhoto.status, admPlace.imageUrls], ['approved', [admPhoto.url]]);
  await photoAdmin.rejectPhoto(admPhoto, admPlace, UPLOADS);
  assert.deepStrictEqual([admPhoto.status, admPlace.imageUrls], ['rejected', []]);
  assert.strictEqual(fs.existsSync(path.join(UPLOADS, 'places', PLACE_ID, 'adm.png')), false);                                      // file bị xoá
  assert.strictEqual(photoAdmin.isSafeUploadUrl(`/uploads/places/${PLACE_ID}/../../x`), false);
  console.log('✔ Người duyệt: duyệt → công khai; từ chối → gỡ khỏi quán và xoá file; chặn đường dẫn lạ');

  calls.length = 0;
  out = await call(extras.getPlaceAddress, { params: { id: PLACE_ID }, user: U1 });
  assert.deepStrictEqual([out.address, out.resolved, out.changed], ['Tràng Tiền, Hoàn Kiếm, Hà Nội', true, true]);
  assert.strictEqual(places[PLACE_ID].address, 'Tràng Tiền, Hoàn Kiếm, Hà Nội');
  calls.length = 0;
  out = await call(extras.getPlaceAddress, { params: { id: PLACE_ID }, user: U1 });
  assert.strictEqual(out.changed, false); assert.strictEqual(calls.length, 0);                       // đã tra rồi → không gọi nhà cung cấp nữa
  places[PLACE_ID].address = reverse.PLACEHOLDER; places[PLACE_ID].addressResolved = false; ENV._nomEmpty = true;
  out = await call(extras.getPlaceAddress, { params: { id: PLACE_ID }, user: U1 });
  assert.deepStrictEqual([out.address, out.resolved], [reverse.PLACEHOLDER, false]);                 // không tra được → giữ nguyên, thử lại lần sau
  console.log('✔ Địa chỉ (endpoint): tra 1 lần rồi lưu, lần sau không gọi nhà cung cấp; lỗi thì giữ nguyên');

  fs.rmSync(UPLOADS, { recursive: true, force: true });
  console.log('\nTẤT CẢ KIỂM THỬ REVIEW ĐẠT');
})().catch((e) => { console.error('THẤT BẠI:', e); process.exit(1); });
