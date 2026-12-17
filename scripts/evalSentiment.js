/// Đánh giá thuật toán phân tích cảm xúc trên bộ dữ liệu có nhãn → số liệu cho báo cáo:
/// độ chính xác (accuracy), precision/recall/F1 từng lớp, macro-F1, ma trận nhầm lẫn, danh sách mẫu bị sai.
///
///   node scripts/evalSentiment.js                       # tập 'test' của data/sentiment_samples.json
///   node scripts/evalSentiment.js --split dev           # tập 'dev' (dùng khi chỉnh từ điển)
///   node scripts/evalSentiment.js --file duongdan.json  # dữ liệu của bạn: [{ "text": "...", "label": "positive|neutral|negative" }]
///   node scripts/evalSentiment.js --md                  # in bảng Markdown để dán vào báo cáo
const fs = require('fs');
const path = require('path');
const { analyze } = require('../src/services/sentiment');

const args = {};
for (let i = 2; i < process.argv.length; i += 1) {
  if (process.argv[i].startsWith('--')) {
    const next = process.argv[i + 1];
    if (next && !next.startsWith('--')) { args[process.argv[i].slice(2)] = next; i += 1; } else args[process.argv[i].slice(2)] = true;
  }
}

const file = args.file || path.join(__dirname, '../data/sentiment_samples.json');
const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
let samples = Array.isArray(raw) ? raw : raw.samples;
const split = args.split || (args.file ? 'all' : 'test');
if (split !== 'all') samples = samples.filter((s) => s.split === split);

const LABELS = ['positive', 'neutral', 'negative'];
const matrix = Object.fromEntries(LABELS.map((a) => [a, Object.fromEntries(LABELS.map((b) => [b, 0]))]));
const errors = [];
for (const s of samples) {
  const predicted = analyze(s.text).label;
  matrix[s.label][predicted] += 1;
  if (predicted !== s.label) errors.push({ text: s.text, expected: s.label, predicted });
}

const total = samples.length;
const correct = LABELS.reduce((a, l) => a + matrix[l][l], 0);
const rows = LABELS.map((l) => {
  const tp = matrix[l][l];
  const fp = LABELS.reduce((a, o) => a + (o === l ? 0 : matrix[o][l]), 0);
  const fn = LABELS.reduce((a, o) => a + (o === l ? 0 : matrix[l][o]), 0);
  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn ? tp / (tp + fn) : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return { label: l, support: tp + fn, precision, recall, f1 };
});
const macroF1 = rows.reduce((a, r) => a + r.f1, 0) / rows.length;
const majority = Math.max(...LABELS.map((l) => rows.find((r) => r.label === l).support)) / total;
const pct = (x) => (x * 100).toFixed(1) + '%';

console.log(`Tập: ${split} (${total} mẫu) — file ${path.basename(file)}`);
console.log(`Độ chính xác: ${pct(correct / total)} (${correct}/${total})   Macro-F1: ${macroF1.toFixed(3)}   Baseline "luôn đoán lớp đông nhất": ${pct(majority)}\n`);
if (args.md) {
  console.log('| Lớp | Số mẫu | Precision | Recall | F1 |\n|---|---|---|---|---|');
  for (const r of rows) console.log(`| ${r.label} | ${r.support} | ${pct(r.precision)} | ${pct(r.recall)} | ${r.f1.toFixed(3)} |`);
  console.log('\nMa trận nhầm lẫn (hàng = nhãn thật, cột = dự đoán):\n\n| | positive | neutral | negative |\n|---|---|---|---|');
  for (const a of LABELS) console.log(`| **${a}** | ${LABELS.map((b) => matrix[a][b]).join(' | ')} |`);
} else {
  console.table(Object.fromEntries(rows.map((r) => [r.label, { support: r.support, precision: +r.precision.toFixed(3), recall: +r.recall.toFixed(3), f1: +r.f1.toFixed(3) }])));
  console.log('Ma trận nhầm lẫn (hàng = nhãn thật, cột = dự đoán):');
  console.table(matrix);
}
if (errors.length) {
  console.log(`\nCác mẫu dự đoán sai (${errors.length}):`);
  for (const e of errors) console.log(`  [${e.expected} → ${e.predicted}] ${e.text}`);
}
