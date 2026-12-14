// Builds www/foods-usda.js from USDA FoodData Central CSV downloads (public domain):
//   FNDDS survey foods (foods as eaten: dishes, drinks, snacks) and SR Legacy (ingredients, fast food, brands).
// Usage: node scripts/build-usda.js <survey_food_csv_dir> <sr_legacy_food_csv_dir>
// Each row: [name, aliases (;-separated), kcal, protein, carbs, fat, fibre per 100 g, [[unit, grams], ...], priority]
const fs = require('fs');
const path = require('path');

const [surveyDir, srDir] = process.argv.slice(2);
if (!surveyDir || !srDir) { console.error('usage: node scripts/build-usda.js <survey dir> <sr legacy dir>'); process.exit(1); }

function readCsv(file, onRow) {
  const text = fs.readFileSync(file, 'utf8');
  let i = 0, field = '', row = [], inQ = false, header = null;
  const n = text.length;
  for (; i < n; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (!header) header = row; else if (row.length > 1) { const o = {}; header.forEach((h, k) => o[h] = row[k]); onRow(o); }
      row = [];
    } else field += ch;
  }
  if (field || row.length) { row.push(field); if (header && row.length > 1) { const o = {}; header.forEach((h, k) => o[h] = row[k]); onRow(o); } }
}

// nutrient ids: SR Legacy uses FDC ids, FNDDS uses the older nutrient numbers
const NUT = { kcal: ['1008', '208', '2047', '2048'], p: ['1003', '203'], c: ['1005', '205'], f: ['1004', '204'], fi: ['1079', '291'] };
const NUT_OF = {};
Object.keys(NUT).forEach(k => NUT[k].forEach((id, rank) => { NUT_OF[id] = [k, rank]; }));

const SKIP = /\b(baby food|babyfood|infant formula|human milk|milk, human|toddler)\b/i;

function load(dir, kind) {
  const foods = {};
  readCsv(path.join(dir, 'food.csv'), r => {
    if (SKIP.test(r.description)) return;
    foods[r.fdc_id] = { id: r.fdc_id, kind, desc: r.description, n: {}, rank: {}, portions: [] };
  });
  readCsv(path.join(dir, 'food_nutrient.csv'), r => {
    const f = foods[r.fdc_id]; if (!f) return;
    const m = NUT_OF[r.nutrient_id]; if (!m) return;
    const [k, rank] = m, v = parseFloat(r.amount);
    if (!isFinite(v)) return;
    if (f.rank[k] === undefined || rank < f.rank[k]) { f.n[k] = v; f.rank[k] = rank; }
  });
  const units = {};
  readCsv(path.join(dir, 'measure_unit.csv'), r => { units[r.id] = r.name; });
  readCsv(path.join(dir, 'food_portion.csv'), r => {
    const f = foods[r.fdc_id]; if (!f) return;
    const g = parseFloat(r.gram_weight); if (!(g > 0)) return;
    let amount = parseFloat(r.amount), text;
    if (kind === 'survey') {
      text = r.portion_description || '';
    } else {
      const u = units[r.measure_unit_id];
      text = (u && u !== 'undetermined' ? u + ' ' : '') + (r.modifier || '');
    }
    f.portions.push({ amount, text: text.trim(), g, seq: +r.seq_num || 0 });
  });
  return Object.values(foods);
}

// "1 cup" / "1 burrito" / "Quantity not specified" -> [unit, grams for one unit]
function portionUnit(p) {
  let t = p.text.toLowerCase(), n = p.amount;
  const m = t.match(/^(\d+(?:\.\d+)?|\d+\/\d+)\s+(.*)$/);
  if (m) { n = m[1].includes('/') ? +m[1].split('/')[0] / +m[1].split('/')[1] : +m[1]; t = m[2]; }
  if (!(n > 0)) n = 1;
  if (/^quantity not specified/.test(t)) return ['serving', p.g];
  if (/^(guideline amount|nlea serving)/.test(t)) return ['serving', p.g / n];
  if (/^(oz|fl oz|onz|ounces?|lbs?|pounds?|gallons?|quarts?|pints?|liters?|milliliters?|cubic|grams?|g)\b/.test(t)) return null;
  // sizes only when the portion is just "small"/"medium"/"large" (+ a note), not "medium piece"
  const sz = t.match(/^(extra small|small|medium|large|extra large|jumbo)\b\s*(.*)$/);
  if (sz) {
    if (sz[2] && !/^[(,]/.test(sz[2])) return null;
    return [/small/.test(sz[1]) ? 'sm' : sz[1] === 'medium' ? 'md' : 'lg', p.g / n];
  }
  const map = [
    [/^cups?\b/, 'cup'], [/^(tablespoons?|tbsp)\b/, 'tbsp'], [/^(teaspoons?|tsp)\b/, 'tsp'], [/^slices?\b/, 'slice'],
    [/^(small|extra small)\b/, 'sm'], [/^medium\b/, 'md'], [/^(large|extra large|jumbo)\b/, 'lg'],
    [/^cans?\b/, 'can'], [/^bottles?\b/, 'bottle'], [/^bars?\b/, 'bar'], [/^(packets?|packages?|pack|pouch|envelope|sachet)\b/, 'pack'],
    [/^scoops?\b/, 'scoop'], [/^bowls?\b/, 'bowl'], [/^plates?\b/, 'plate'], [/^servings?\b/, 'serving'], [/^glass(es)?\b/, 'glass'],
    [/^(shot|jigger)\b/, 'shot'], [/^(cubes?)\b/, 'cube'], [/^(handful)\b/, 'handful']
  ];
  for (const [re, u] of map) if (re.test(t)) return [u, p.g / n];
  // "1 burrito", "1 sandwich", "1 cookie", "1 piece", "1 egg", "1 fruit": a piece
  if (/^[a-z][a-z-]{1,30}\b/.test(t)) return ['pc', p.g / n];
  return null;
}

function unitsFor(f) {
  const got = {};
  f.portions.sort((a, b) => a.seq - b.seq).forEach(p => {
    const u = portionUnit(p); if (!u) return;
    const [k, g] = u; if (!(g > 0) || g > 3000) return;
    if (got[k] === undefined) got[k] = Math.round(g * 10) / 10;
  });
  // "1 apple" means a medium one, not a wedge or ring
  if (got.md !== undefined) got.pc = got.md;
  const order = ['serving', 'pc', 'slice', 'cup', 'bowl', 'plate', 'glass', 'can', 'bottle', 'bar', 'pack', 'scoop', 'tbsp', 'tsp', 'sm', 'md', 'lg', 'shot', 'cube', 'handful'];
  // a piece reads better than "serving" for countable foods (an apple, a burrito)
  if (got.pc !== undefined && got.serving !== undefined && Math.abs(got.pc - got.serving) / got.serving < 0.35) { order.splice(order.indexOf('pc'), 1); order.unshift('pc'); }
  const out = order.filter(k => got[k] !== undefined).map(k => [k, got[k]]).slice(0, 7);
  return out.length ? out : [['serving', 100]];
}

const NOISE = /\s*\((include|includes|formerly|assume|nfs|ns as to)[^)]*\)/gi;
function cleanName(desc) {
  let s = desc.replace(NOISE, '').replace(/,\s*(NFS|NS as to [^,]+|not further specified)\b/gi, '').replace(/\bNFS\b/g, '').replace(/\s+,/g, ',').replace(/,\s*$/, '').replace(/\s{2,}/g, ' ').trim();
  // brand names in capitals: "McDONALD'S, Big Mac" -> "McDonald's, Big Mac"
  const KEEP = /^(KFC|BBQ|BLT|TCBY|USDA|IHOP|NFS|UHT|DHA|A&W|PB&J|TV|II|III)$/;
  s = s.replace(/\b([A-Z][A-Za-z'.&-]*[A-Z][A-Za-z'.&-]*)\b/g, w => KEEP.test(w) ? w : /[a-z]/.test(w.slice(1)) && !/^Mc/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase().replace(/^c([a-z])/, (m, c) => 'c' + c.toUpperCase()));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function aliasesFor(name) {
  const parts = name.toLowerCase().replace(/\([^)]*\)/g, '').split(/,\s*/).map(x => x.trim()).filter(Boolean);
  const al = new Set();
  // the name itself is searched too, so aliases are only the short "head + first detail" forms
  if (parts.length >= 2) {
    al.add(parts[1] + ' ' + parts[0]);
    if (parts.length >= 3) al.add(parts[0] + ' ' + parts[1]);
  } else al.add(parts[0]);
  return [...al].map(a => a.replace(/[;"]/g, ' ').replace(/\s+/g, ' ').trim()).filter(a => a.length > 1 && a.length < 60).slice(0, 2);
}

const r1 = v => Math.round((v || 0) * 10) / 10;
const all = load(surveyDir, 'survey').concat(load(srDir, 'sr'));
const seen = new Set(), rows = [];
for (const f of all) {
  if (!(f.n.kcal >= 0) || f.n.p === undefined) continue;
  const name = cleanName(f.desc);
  const key = name.toLowerCase();
  if (seen.has(key)) continue; seen.add(key);
  rows.push([name.slice(0, 100), aliasesFor(name).join(';'), r1(f.n.kcal), r1(f.n.p), r1(f.n.c), r1(f.n.f), r1(f.n.fi), unitsFor(f), 0]);
}
rows.sort((a, b) => a[0].localeCompare(b[0]));

const out = path.join(__dirname, '..', 'www', 'foods-usda.js');
const head = '/* USDA FoodData Central (public domain): FNDDS 2021-2023 survey foods and SR Legacy 2018.\n' +
  '   Same row format as foods.js; values per 100 g. Built by scripts/build-usda.js. Loaded after start-up. */\n';
fs.writeFileSync(out, head + 'window.FOOD_DB_USDA=[\n' + rows.map(r => JSON.stringify(r)).join(',\n') + '\n];\n');
console.log(rows.length + ' foods -> ' + out + ' (' + (fs.statSync(out).size / 1048576).toFixed(2) + ' MB)');
