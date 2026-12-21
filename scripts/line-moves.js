// when the moneyline moves a lot from open to close, does it move too far?
// found by looking at the seasons through Dec 10, 2026, so that data can't also be the test.
// "forward" counts only games from Dec 22, 2026 on. market prices only, no model.
const Core = require('../js/core.js');
const CUT = 0.5, START = '2026-12-22T05:00Z';
const NOT_A_BOOK = /accuscore|numberfire|live odds/i;
const logit = p => Math.log(p / (1 - p));
function fairHome(a, h) {
  const d = [a, h].map(Core.parseOdds); if (!d.every(Boolean)) return null;
  const s = 1 / d[0] + 1 / d[1]; return s > 1 && s <= 1.25 ? Core.devigShin(d)[1] : null;
}
// one game -> null unless it's a big move. gap = result minus the closing chance, for the side the line moved toward
function bigMove(r) {
  if (r.home_win == null || NOT_A_BOOK.test(r.close_book || '')) return null;
  const o = fairHome(r.open_away_ml, r.open_home_ml), c = fairHome(r.close_away_ml, r.close_home_ml);
  if (o == null || c == null) return null;
  const m = logit(c) - logit(o); if (Math.abs(m) <= CUT) return null;
  const home = m > 0, p = home ? c : 1 - c;
  return { gap: (home ? r.home_win : 1 - r.home_win) - p, v: p * (1 - p), underdog: (o >= 0.5) !== home };
}
function stat(g) {
  if (!g.length) return { n: 0 };
  const r4 = x => Math.round(x * 1e4) / 1e4, gap = g.reduce((a, x) => a + x.gap, 0) / g.length, se = Math.sqrt(g.reduce((a, x) => a + x.v, 0)) / g.length;
  return { n: g.length, gap: r4(gap), half: r4(1.96 * se) };
}
const split = rows => { const g = rows.map(bigMove).filter(Boolean); return { all: stat(g), underdog: stat(g.filter(x => x.underdog)), favorite: stat(g.filter(x => !x.underdog)) }; };
const report = (past, live) => ({ cut: CUT, start: START, found: split(past), forward: split(live.filter(r => r.league === 'ncaam' && r.tipoff_utc >= START)) });
module.exports = { report, bigMove, split, START };
