// Kiểm thử tìm kiếm AI (bộ phân tích mock + lọc + xếp hạng + mở rộng bán kính + controller) — không cần MongoDB/mạng.
// Chạy: node test/aiSearch.test.js
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..') + path.sep;
const inject = (rel, exp) => { const p = require.resolve(root + rel); require.cache[p] = { id: p, filename: p, loaded: true, exports: exp }; };

const mock = require(root + 'src/services/ai/mockProvider.js');
const { buildCandidateFilter, scorePlace, widenedRadii } = require(root + 'src/services/aiSearch.js');

(async () => {
  // --- 1) Bộ phân tích: 4 câu gợi ý của chính app ---
  let c = await mock.parsePrompt('Tôi muốn ăn phở bò ngon, không quá 100k, gần đây');
  assert.deepStrictEqual(c.foodTypes, ['Phở']); assert.strictEqual(c.priceMax, 100000);
  assert.strictEqual(c.maxDistanceKm, 1.5); assert.strictEqual(c.minRating, 4.3);
  c = await mock.parsePrompt('Tìm quán nướng BBQ cho 5 người tối nay');
  assert.deepStrictEqual(c.foodTypes, ['Nướng']); assert.strictEqual(c.priceMax, null);
  c = await mock.parsePrompt('Món ăn chay ngon nhất gần đây');
  assert.deepStrictEqual(c.foodTypes, ['Chay']);
  c = await mock.parsePrompt('Cà phê yên tĩnh để làm việc cuối tuần');
  assert.deepStrictEqual(c.foodTypes, ['Cà phê']);
  console.log('✔ Bộ phân tích mock hiểu đúng loại món/giá/khoảng cách/đánh giá của 4 câu gợi ý');

  // --- 2) Bộ lọc: KHÔNG loại cứng theo đánh giá; giá ước lượng không bị loại ---
  const f = buildCandidateFilter({ foodTypes: ['Phở'], priceMax: 100000, minRating: 4.3 });
  assert.deepStrictEqual(f.foodTypes, { $in: ['Phở'] });
  assert.strictEqual('rating' in f, false);                                    // lỗi cũ: rating >= 4.3 loại sạch quán OSM
  assert.deepStrictEqual(f.$or, [{ needsReview: true }, { priceMin: { $lte: 100000 } }]);
  assert.deepStrictEqual(buildCandidateFilter({ foodTypes: [], priceMax: null }), {});
  console.log('✔ Bộ lọc: không loại cứng theo đánh giá; giá ước lượng (needsReview) không bị loại');

  // --- 3) Xếp hạng: quán chưa có đánh giá không bị phạt; quán đánh giá cao xếp trên ---
  const crit = { foodTypes: ['Phở'], priceMax: 100000, minRating: 4.3, maxDistanceKm: 1.5 };
  const unrated = { foodTypes: ['Phở'], priceMin: 35000, priceMax: 80000, rating: 0, needsReview: true, distanceMeters: 500 };
  const good = { foodTypes: ['Phở'], priceMin: 40000, priceMax: 80000, rating: 4.8, needsReview: false, distanceMeters: 500 };
  const bad = { foodTypes: ['Phở'], priceMin: 40000, priceMax: 80000, rating: 3.0, needsReview: false, distanceMeters: 500 };
  const wrongFood = { foodTypes: ['Lẩu'], priceMin: 40000, priceMax: 80000, rating: 4.8, needsReview: false, distanceMeters: 500 };
  const s = (p) => scorePlace(p, crit);
  assert(s(good) > s(unrated) && s(unrated) > s(bad) && s(bad) > s(wrongFood));
  assert(s(unrated) >= 1 && s(good) <= 99);
  console.log('✔ Xếp hạng: đánh giá cao > chưa đánh giá > đánh giá thấp > sai món (điểm', s(good), '>', s(unrated), '>', s(bad), '>', s(wrongFood) + ')');

  // --- 4) Dãy bán kính ---
  assert.deepStrictEqual(widenedRadii(1.5), [1.5, 4.5, 5]);
  assert.deepStrictEqual(widenedRadii(5), [5]);
  assert.deepStrictEqual(widenedRadii(undefined), [5]);
  assert.deepStrictEqual(widenedRadii(0.1), [0.5, 1.5, 5]);
  console.log('✔ Mở rộng bán kính: 1.5 → 4.5 → 5 km (tối đa 5)');

  // --- 5) Controller đầu-cuối (giả lập DB) ---
  inject('src/config/env.js', { aiProvider: 'mock' });
  const histories = [];
  inject('src/models/SearchHistory.js', { create: async (d) => histories.push(d) });
  inject('src/models/Place.js', { find: () => ({ limit: () => ({ lean: async () => [] }) }) });
  const radiiCalled = [];
  const mkPlace = (id, extra) => ({ _id: { toString: () => id }, name: id, description: '', foodTypes: ['Phở'], priceMin: 35000, priceMax: 80000, rating: 0, reviewCount: 0, address: 'x', location: { coordinates: [105.8, 21.0] }, imageUrls: [], needsReview: true, ...extra });
  inject('src/services/geo.js', {
    buildPlaceFilter: () => ({}),
    findNearby: async ({ radiusKm, filter }) => {
      radiiCalled.push(radiusKm);
      assert.strictEqual('rating' in filter, false);
      return radiusKm < 4 ? [mkPlace('a', { distanceMeters: 900 })] : [mkPlace('a', { distanceMeters: 900 }), mkPlace('b', { distanceMeters: 3000 }), mkPlace('c', { distanceMeters: 4000, rating: 4.6, needsReview: false })];
    },
  });
  const { suggest } = require(root + 'src/controllers/aiController.js');
  const run = (body, user) => new Promise((resolve, reject) => {
    suggest({ body, user }, { json: resolve }, reject);
  });
  const out = await run({ prompt: 'Tôi muốn ăn phở bò ngon, không quá 100k, gần đây', lat: 21.0, lng: 105.8 }, { _id: 'u1' });
  assert.deepStrictEqual(radiiCalled, [1.5, 4.5]);                              // quanh 1.5km chỉ 1 quán → mở rộng
  assert.strictEqual(out.places.length, 3);
  assert.strictEqual(out.places[0].id, 'c');                                    // quán đánh giá cao xếp đầu
  assert(out.notes[0].includes('4.5 km'));
  assert.deepStrictEqual(histories, [{ user: 'u1', keyword: 'Tôi muốn ăn phở bò ngon, không quá 100k, gần đây' }]);
  await assert.rejects(() => run({ prompt: '   ' }), /Thiếu prompt/);
  const anon = await run({ prompt: 'phở', lat: 21.0, lng: 105.8 });
  assert.strictEqual(histories.length, 1);                                      // ẩn danh: không ghi lịch sử
  console.log('✔ Controller: mở rộng bán kính, xếp hạng, ghi lịch sử đúng người, từ chối prompt rỗng');
  console.log('\nTẤT CẢ KIỂM THỬ AI ĐẠT');
})().catch((e) => { console.error('THẤT BẠI:', e); process.exit(1); });
