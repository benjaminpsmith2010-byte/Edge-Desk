// builds data/research-summary.json, the small file the "Research data" tab reads.
// the full game files (data/backfill.json, data/history/*.json) are too big to load in a browser,
// so this boils them down: per-season scores, calibration by de-vig method, tonight's forecasts
// and the latest results.
// run: node scripts/summary.js   (the daily refresh runs it after score.js)

const fs = require('fs');
const path = require('path');
const Core = require('../js/core.js');
const Health = require('./health.js');
const Moves = require('./line-moves.js');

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
  ['2026–27' + (Date.now() < Date.parse('2027-04-15') ? ' (to date)' : ''), current.filter(r => (r.season ?? 2027) === 2027)],
  ...(current.some(r => r.season === 2028) ? [['2027–28 (to date)', current.filter(r => r.season === 2028)]] : []),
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
function openP(r) {
  if (NOT_A_BOOK.test(r.close_book || '')) return null;
  const a = Core.parseOdds(r.open_away_ml), h = Core.parseOdds(r.open_home_ml);
  if (!a || !h) return null; const over = 1 / a + 1 / h; if (over <= 1 || over > 1.25) return null;
  return Core.devigShin([a, h])[1];
}
const finished = rows => rows.filter(r => r.home_win != null && ok(closeP(r, 'shin')) && ok(r.p_model_home));

const brier = (ps, ys) => ps.reduce((a, p, i) => a + (p - ys[i]) ** 2, 0) / ps.length;
// paired difference in squared error, a minus b, with a 95% confidence interval
function paired(a, b, y) {
  const d = y.map((v, i) => (a[i] - v) ** 2 - (b[i] - v) ** 2), n = d.length, mean = d.reduce((s, x) => s + x, 0) / n;
  const sd = Math.sqrt(d.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1)), half = 1.96 * sd / Math.sqrt(n);
  return { diff: r5(mean), lo: r5(mean - half), hi: r5(mean + half), t: Math.round(mean / (sd / Math.sqrt(n)) * 100) / 100 };
}
const r5 = x => Math.round(x * 1e5) / 1e5;
function score(rows) {
  const y = rows.map(r => r.home_win), m = rows.map(r => closeP(r, 'shin')), d = rows.map(r => r.p_model_home);
  const w = Core.DEFAULT_MARKET_WEIGHT, b = m.map((p, i) => Core.blend(p, d[i], w));
  return { games: rows.length, market: r4(brier(m, y)), model: r4(brier(d, y)), blend: r4(brier(b, y)),
    blend_vs_market: paired(b, m, y), model_vs_market: paired(d, m, y) };
}
// how many games each season had, how many had a usable closing line, and why the rest were dropped
function quality(rows) {
  const fin = rows.filter(r => r.home_win != null), q = { final: fin.length, no_line: 0, not_a_book: 0, bad_odds: 0, no_model: 0, usable: 0, books: {} };
  for (const r of fin) {
    const a = Core.parseOdds(r.close_away_ml), h = Core.parseOdds(r.close_home_ml);
    if (!a || !h) { q.no_line++; continue; }
    if (NOT_A_BOOK.test(r.close_book || '')) { q.not_a_book++; continue; }
    const over = 1 / a + 1 / h; if (over <= 1 || over > 1.25) { q.bad_odds++; continue; }
    if (!ok(r.p_model_home)) { q.no_model++; continue; }
    q.usable++; const bk = (r.close_book || 'unknown').replace(/ \(.*\)$/, ''); q.books[bk] = (q.books[bk] || 0) + 1;
  }
  q.books = Object.entries(q.books).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => ({ book: k, n }));
  return q;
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

// weekly brier, every season in a row (weeks start monday, eastern-ish via utc-5)
function weekly() {
  const out = [];
  for (const [label, rows] of SEASONS) {
    const wk = new Map();
    for (const r of finished(rows)) {
      const d = new Date(Date.parse(r.tipoff_utc.length === 17 ? r.tipoff_utc.replace('Z', ':00Z') : r.tipoff_utc) - 5 * 3600e3);
      d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); const k = d.toISOString().slice(0, 10);
      const w = wk.get(k) || { week: k, season: label, n: 0, m: 0, d: 0, b: 0 }; wk.set(k, w);
      const pm = closeP(r, 'shin');
      w.n++; w.m += (pm - r.home_win) ** 2; w.d += (r.p_model_home - r.home_win) ** 2;
      w.b += (Core.blend(pm, r.p_model_home, Core.DEFAULT_MARKET_WEIGHT) - r.home_win) ** 2;
    }
    [...wk.values()].sort((a, b) => a.week.localeCompare(b.week)).filter(w => w.n >= 20)
      .forEach(w => out.push({ week: w.week, season: label, n: w.n, market: r4(w.m / w.n), model: r4(w.d / w.n), blend: r4(w.b / w.n) }));
  }
  return out;
}
// when the model and the market disagree by more, who is closer?
function byGap() {
  const E = [0, 0.05, 0.1, 0.15, 0.2, 0.3, 1];
  return E.slice(0, -1).map((lo, i) => {
    const g = all.filter(r => { const x = Math.abs(r.p_model_home - closeP(r, 'shin')); return x >= lo && x < E[i + 1]; });
    const y = g.map(r => r.home_win);
    return g.length ? { lo, hi: E[i + 1] === 1 ? null : E[i + 1], n: g.length,
      market: r4(brier(g.map(r => closeP(r, 'shin')), y)), model: r4(brier(g.map(r => r.p_model_home), y)),
      blend: r4(brier(g.map(r => Core.blend(closeP(r, 'shin'), r.p_model_home, Core.DEFAULT_MARKET_WEIGHT)), y)) } : null;
  }).filter(Boolean);
}
// rq2: heavy favourites (90%+) under each de-vig method
function flb() {
  return Object.keys(METHODS).map(method => {
    const f = all.map(r => { const p = closeP(r, method); return p >= 0.5 ? [p, r.home_win] : [1 - p, 1 - r.home_win]; }).filter(([p]) => p >= 0.9);
    const exp = f.reduce((a, [p]) => a + p, 0) / f.length, won = f.reduce((a, [, w]) => a + w, 0) / f.length;
    const se = Math.sqrt(f.reduce((a, [p]) => a + p * (1 - p), 0)) / f.length;
    return { method, n: f.length, expected: r4(exp), won: r4(won), z: Math.round((won - exp) / se * 100) / 100 };
  });
}
// rq3: opening line vs closing line, and does the model add anything to the opening line?
function openClose() {
  const g = all.filter(r => ok(openP(r))), y = g.map(r => r.home_win), w = Core.DEFAULT_MARKET_WEIGHT;
  const po = g.map(openP), pc = g.map(r => closeP(r, 'shin')), pd = g.map(r => r.p_model_home);
  const bo = brier(po, y), bc = brier(pc, y), bbo = brier(po.map((p, i) => Core.blend(p, pd[i], w)), y), bbc = brier(pc.map((p, i) => Core.blend(p, pd[i], w)), y);
  // how far the line moved and whether closing moved toward the result
  const moved = g.filter((r, i) => Math.abs(pc[i] - po[i]) >= 0.03).length;
  return { games: g.length, open: r4(bo), close: r4(bc), model: r4(brier(pd, y)), blend_open: r4(bbo), blend_close: r4(bbc), moved_3pts: moved };
}
// bankroll backtest: $1 flat bets at the real closing price (vig included), every season in order
function backtest() {
  const g = all.slice().sort((a, b) => a.tipoff_utc.localeCompare(b.tipoff_utc));
  const dec = r => [Core.parseOdds(r.close_away_ml), Core.parseOdds(r.close_home_ml)];
  const value = pf => (r, d) => { const p = pf(r), e = [(1 - p) - 1 / d[0], p - 1 / d[1]], i = e[1] > e[0] ? 1 : 0; return e[i] >= 0.02 ? i : null; };
  const mk = r => closeP(r, 'shin'), w = Core.DEFAULT_MARKET_WEIGHT;
  const S = [
    ['v1', 'Model V1 value bets', value(r => r.p_model_home)],
    ['blend', 'Blend value bets', value(r => Core.blend(mk(r), r.p_model_home, w))],
    ['fav', 'Every favorite', (r, d) => d[1] < d[0] ? 1 : 0],
    ['dog', 'Every underdog', (r, d) => d[1] < d[0] ? 0 : 1],
    ['fav90', '90%+ favorites', r => mk(r) >= 0.9 ? 1 : mk(r) <= 0.1 ? 0 : null],
    ['dog90', 'Longshots under 10%', r => mk(r) >= 0.9 ? 0 : mk(r) <= 0.1 ? 1 : null],
    ['home', 'Every home team', () => 1],
  ];
  const step = Math.max(1, Math.floor(g.length / 300)), seasons = [];
  g.forEach((r, i) => { const lab = SEASONS.find(([, rows]) => rows.includes(r)); const l = lab ? lab[0] : ''; if (!seasons.length || seasons[seasons.length - 1].label !== l) seasons.push({ label: l, start: i }); });
  const strategies = S.map(([key, label, pick]) => {
    let n = 0, units = 0, wins = 0, sq = 0; const path = [];
    g.forEach((r, i) => {
      const d = dec(r), side = pick(r, d);
      if (side != null) { const won = (side === 1) === (r.home_win === 1), ret = won ? d[side] - 1 : -1; n++; units += ret; sq += ret * ret; if (won) wins++; }
      if (i % step === 0 || i === g.length - 1) path.push(Math.round(units * 10) / 10);
    });
    const m = units / n, sd = Math.sqrt((sq - n * m * m) / (n - 1));
    return { key, label, bets: n, wins, units: Math.round(units * 10) / 10, roi: r4(m), ci: r4(1.96 * sd / Math.sqrt(n)), path };
  });
  return { games: g.length, step, seasons: seasons.map(x => ({ label: x.label, at: Math.floor(x.start / step) })), strategies };
}
// murphy decomposition: brier = reliability - resolution + uncertainty (10 equal-width bins)
function murphy(ps, y) {
  const n = y.length, base = y.reduce((a, b) => a + b, 0) / n, B = Array.from({ length: 10 }, () => ({ n: 0, p: 0, o: 0 }));
  ps.forEach((p, i) => { const b = B[Math.min(9, Math.floor(p * 10))]; b.n++; b.p += p; b.o += y[i]; });
  let rel = 0, res = 0;
  B.forEach(b => { if (!b.n) return; const pb = b.p / b.n, ob = b.o / b.n; rel += b.n * (pb - ob) ** 2; res += b.n * (ob - base) ** 2; });
  return { reliability: r5(rel / n), resolution: r5(res / n), uncertainty: r5(base * (1 - base)), brier: r5(brier(ps, y)) };
}
function decomposition() {
  const y = all.map(r => r.home_win), m = all.map(r => closeP(r, 'shin')), d = all.map(r => r.p_model_home);
  const b = m.map((p, i) => Core.blend(p, d[i], Core.DEFAULT_MARKET_WEIGHT));
  return { market: murphy(m, y), model: murphy(d, y), blend: murphy(b, y) };
}
// shin's z: the share of money from informed bettors implied by how the margin is spread
function shinZ(r) {
  const q = [Core.parseOdds(r.close_away_ml), Core.parseOdds(r.close_home_ml)].map(d => 1 / d), S = q[0] + q[1];
  const at = z => q.map(x => (Math.sqrt(z * z + 4 * (1 - z) * x * x / S) - z) / (2 * (1 - z)));
  let lo = 0, hi = 0.5; for (let i = 0; i < 50; i++) { const z = (lo + hi) / 2; if (at(z)[0] + at(z)[1] > 1) lo = z; else hi = z; }
  return (lo + hi) / 2;
}
const bookOf = r => (r.close_book || 'unknown').replace(/ \(.*\)$/, '').replace(/^Draft Kings$/, 'DraftKings');
function byBook() {
  const groups = {};
  for (const r of all) (groups[bookOf(r)] = groups[bookOf(r)] || []).push(r);
  return Object.entries(groups).filter(([, g]) => g.length >= 500).sort((a, b) => b[1].length - a[1].length).map(([book, g]) => {
    const y = g.map(r => r.home_win), m = g.map(r => closeP(r, 'shin'));
    const hold = g.reduce((a, r) => a + 1 / Core.parseOdds(r.close_away_ml) + 1 / Core.parseOdds(r.close_home_ml) - 1, 0) / g.length;
    const fav = g.map(r => { const p = closeP(r, 'shin'); return p >= 0.5 ? [p, r.home_win] : [1 - p, 1 - r.home_win]; }).filter(([p]) => p >= 0.9);
    const z = g.map(shinZ), seasons = [...new Set(g.map(r => SEASONS.find(([, rows]) => rows.includes(r))?.[0]).filter(Boolean))];
    return { book, games: g.length, seasons, hold: r4(hold), market: r4(brier(m, y)), z: r4(z.reduce((a, b) => a + b, 0) / z.length),
      fav90_n: fav.length, fav90_gap: fav.length ? r4(fav.reduce((a, [, w]) => a + w, 0) / fav.length - fav.reduce((a, [p]) => a + p, 0) / fav.length) : null };
  });
}
function zBySeason() {
  return SEASONS.map(([label, rows]) => { const g = finished(rows), z = g.map(shinZ);
    return { label, games: g.length, z: r4(z.reduce((a, b) => a + b, 0) / z.length), hold: r4(g.reduce((a, r) => a + 1 / Core.parseOdds(r.close_away_ml) + 1 / Core.parseOdds(r.close_home_ml) - 1, 0) / g.length) }; });
}
const out = {
  built_utc: new Date().toISOString().slice(0, 16) + 'Z',
  method_note: 'Market chance = closing moneyline with the margin removed by the Shin method. Model = team records only (V1).',
  seasons: SEASONS.map(([label, rows]) => Object.assign({ label }, score(finished(rows)), { quality: quality(rows) })),
  total: score(all),
  calibration: Object.fromEntries(Object.keys(METHODS).map(m => [m, calibration(all, m)])),
  weekly: weekly(),
  flb: flb(),
  open_close: openClose(),
  backtest: backtest(),
  decomposition: decomposition(),
  by_book: byBook(),
  shin_z: zBySeason(),
  by_gap: byGap(),
  live_logged: live.length,
  health: Health.report(live, SEASONS[2][1]),
  // share of games from feb 15 on that had a closing moneyline, past three seasons (test B needs one)
  late_season_lines: (() => { const g = SEASONS.slice(0, 3).flatMap(([, rows]) => rows).filter(r => r.home_win != null && r.tipoff_utc.slice(5, 10) >= '02-15' && r.tipoff_utc.slice(5, 7) < '07');
    return { n: g.length, with_line: g.filter(r => r.close_home_ml != null && r.close_away_ml != null).length }; })(),
  line_moves: Moves.report(SEASONS.slice(0, 3).flatMap(([, rows]) => rows).concat(back), live),
  v2_live: (() => {
    const v = live.filter(r => r.p_v2_home != null);
    const fin = v.filter(r => r.home_win != null && r.p_v2_blend_close_home != null && r.p_market_close_home != null && !NOT_A_BOOK.test(r.close_book || ''))
      .filter(r => { const q = [r.close_away_ml, r.close_home_ml].map(Core.parseOdds).map(d => d ? 1 / d : NaN); const t = q[0] + q[1]; return t > 1 && t <= 1.25; })
      .sort((a, b) => a.tipoff_utc.localeCompare(b.tipoff_utc));
    const sc = L => { if (!L.length) return { n: 0 };
      const y = L.map(r => r.home_win), m = L.map(r => r.p_market_close_home), b = L.map(r => r.p_v2_blend_close_home), q = L.map(r => r.p_v2_home);
      const B = ps => ps.reduce((a, p, i) => a + (p - y[i]) ** 2, 0) / L.length, d = y.map((yi, i) => (m[i] - yi) ** 2 - (b[i] - yi) ** 2);
      const mu = d.reduce((a, x) => a + x, 0) / d.length, sd = d.length > 1 ? Math.sqrt(d.reduce((a, x) => a + (x - mu) ** 2, 0) / (d.length - 1)) : 0, h = 1.96 * sd / Math.sqrt(d.length);
      return { n: L.length, market: r4(B(m)), v2: r4(B(q)), blend: r4(B(b)), gain: { diff: Math.round(mu * 1e5) / 1e5, lo: Math.round((mu - h) * 1e5) / 1e5, hi: Math.round((mu + h) * 1e5) / 1e5 } }; };
    // pilot before Jan 25, 2027 · Test B = Jan 25 to the end of the 2026-27 season · Test C = all of 2027-28
    const pilot = fin.filter(r => r.tipoff_utc < '2027-01-25'), test = fin.filter(r => r.tipoff_utc >= '2027-01-25' && r.tipoff_utc < '2027-07-01'),
      testC = fin.filter(r => r.tipoff_utc >= '2027-07-01' && r.tipoff_utc < '2028-07-01');
    let cum = 0; const path = fin.map(r => { cum += (r.p_market_close_home - r.home_win) ** 2 - (r.p_v2_blend_close_home - r.home_win) ** 2; return [r.tipoff_utc.slice(0, 10), Math.round(cum * 1e4) / 1e4]; });
    return { frozen_on: (v[0] || {}).v2_version || null, logged: v.length, scored: fin.length, test_b: test.length,
      pilot: sc(pilot), test: sc(test), test_c: sc(testC), path,
      recent: fin.slice(-25).reverse().map(r => ({ t: r.tipoff_utc, away: r.away, home: r.home, score: `${r.away_score}–${r.home_score}`, market: r.p_market_close_home, v2: r.p_v2_home, blend: r.p_v2_blend_close_home, margin: r.margin_v2_home, spread: r.close_home_spread, home_win: r.home_win })) };
  })(),
  tonight: live.filter(r => r.home_win == null && r.status !== 'canceled' && r.status !== 'postponed')
    .sort((a, b) => a.tipoff_utc.localeCompare(b.tipoff_utc)).slice(0, 40)
    .map(r => ({ t: r.tipoff_utc, away: r.away, home: r.home, market: r4(r.p_market_home), espn: r4(r.p_espn_home), model: r4(r.p_model_home), blend: r4(r.p_blend_home), v2: r4(r.p_v2_home), v2blend: r4(r.p_v2_blend_home), margin: r.margin_v2_home })),
  latest: finished(current).sort((a, b) => b.tipoff_utc.localeCompare(a.tipoff_utc)).slice(0, 25)
    .map(r => ({ t: r.tipoff_utc, away: r.away, home: r.home, score: `${r.away_score}–${r.home_score}`, market: r4(closeP(r, 'shin')), model: r4(r.p_model_home), home_win: r.home_win })),
};
fs.writeFileSync(path.join(DATA, 'research-summary.json'), JSON.stringify(out));
console.log(`research summary: ${out.total.games} games, market ${out.total.market}, model ${out.total.model}, blend ${out.total.blend}; ${out.tonight.length} upcoming`);
