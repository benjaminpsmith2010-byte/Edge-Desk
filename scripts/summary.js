// builds data/research-summary.json, the small file the "Research data" tab reads.
// the full game files (data/backfill.json, data/history/*.json) are too big to load in a browser,
// so this boils them down: per-season scores, calibration by de-vig method, tonight's forecasts
// and the latest results.
// run: node scripts/summary.js   (the daily refresh runs it after score.js)

const fs = require('fs');
const path = require('path');
const Core = require('../js/core.js');

const DATA = path.join(__dirname, '..', 'data');
const read = f => { try { return JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')); } catch (e) { return []; } };
const ok = p => p != null && p > 0 && p < 1;
const r4 = x => x == null ? null : Math.round(x * 1e4) / 1e4;

// this season = backfill + any live games the backfill doesn't have yet
const back = read('backfill.json'), live = read('forecast-log.json');
const seen = new Set(back.map(r => String(r.game_id)));
const current = back.concat(live.filter(r => !seen.has(String(r.game_id))));
const SEASONS = [
  ['2023–24', read('history/ncaam-2024.json')],
  ['2024–25', read('history/ncaam-2025.json')],
  ['2025–26', read('history/ncaam-2026.json')],
  ['2026–27 (this season)', current],
];

const METHODS = { proportional: Core.devigMultiplicative, shin: Core.devigShin, power: Core.devigPower };
// home win chance from the closing moneylines, or null if the lines look broken
const NOT_A_BOOK = /accuscore|numberfire|live odds/i;   // model projections and in-game prices, not closing lines
function closeP(r, method) {
  if (NOT_A_BOOK.test(r.close_book || '')) return null;
  const a = Core.parseOdds(r.close_away_ml), h = Core.parseOdds(r.close_home_ml);
  if (!a || !h) return null;
  const over = 1 / a + 1 / h; if (over <= 1 || over > 1.25) return null;
  return METHODS[method]([a, h])[1];
}
const finished = rows => rows.filter(r => r.home_win != null && ok(closeP(r, 'shin')) && ok(r.p_model_home));

const brier = (ps, ys) => ps.reduce((a, p, i) => a + (p - ys[i]) ** 2, 0) / ps.length;
function score(rows) {
  const y = rows.map(r => r.home_win), m = rows.map(r => closeP(r, 'shin')), d = rows.map(r => r.p_model_home);
  const w = Core.DEFAULT_MARKET_WEIGHT, b = m.map((p, i) => Core.blend(p, d[i], w));
  return { games: rows.length, market: r4(brier(m, y)), model: r4(brier(d, y)), blend: r4(brier(b, y)) };
}

// calibration from the favourite's side: forecast bucket -> how often the favourite actually won
const EDGES = [0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 1.0001];
function calibration(rows, method) {
  const B = EDGES.slice(0, -1).map((lo, i) => ({ lo, hi: Math.min(1, EDGES[i + 1]), n: 0, exp: 0, won: 0 }));
  for (const r of rows) {
    let p = closeP(r, method), w = r.home_win; if (p == null) continue;
    if (p < 0.5) { p = 1 - p; w = 1 - w; }
    const b = B.find(b => p >= b.lo && p < EDGES[B.indexOf(b) + 1]); if (!b) continue;
    b.n++; b.exp += p; b.won += w;
  }
  return B.filter(b => b.n).map(b => ({ lo: b.lo, hi: b.hi, n: b.n, expected: r4(b.exp / b.n), won: r4(b.won / b.n) }));
}

const all = SEASONS.flatMap(([, rows]) => finished(rows));
const out = {
  built_utc: new Date().toISOString().slice(0, 16) + 'Z',
  method_note: 'Market chance = closing moneyline with the margin removed by the Shin method. Model = team records only (V1).',
  seasons: SEASONS.map(([label, rows]) => Object.assign({ label }, score(finished(rows)))),
  total: score(all),
  calibration: Object.fromEntries(Object.keys(METHODS).map(m => [m, calibration(all, m)])),
  live_logged: live.length,
  tonight: live.filter(r => r.home_win == null && r.status !== 'canceled' && r.status !== 'postponed')
    .sort((a, b) => a.tipoff_utc.localeCompare(b.tipoff_utc)).slice(0, 40)
    .map(r => ({ t: r.tipoff_utc, away: r.away, home: r.home, market: r4(r.p_market_home), espn: r4(r.p_espn_home), model: r4(r.p_model_home), blend: r4(r.p_blend_home) })),
  latest: finished(current).sort((a, b) => b.tipoff_utc.localeCompare(a.tipoff_utc)).slice(0, 25)
    .map(r => ({ t: r.tipoff_utc, away: r.away, home: r.home, score: `${r.away_score}–${r.home_score}`, market: r4(closeP(r, 'shin')), model: r4(r.p_model_home), home_win: r.home_win })),
};
fs.writeFileSync(path.join(DATA, 'research-summary.json'), JSON.stringify(out));
console.log(`research summary: ${out.total.games} games, market ${out.total.market}, model ${out.total.model}, blend ${out.total.blend}; ${out.tonight.length} upcoming`);
