// grades the research log: does my model add anything beyond the market price?
// run: node scripts/score.js              (live log + backfill)
//      node scripts/score.js 2027-01-01   (only games from that date on)
//
// each test only uses games that have both forecasts and a final score, so the market,
// the model and the blend are always graded on exactly the same games.

const Core = require('../js/core.js');
const FLOG = require('./forecast-log.js');

const ok = p => p != null && p > 0 && p < 1;
const logloss = (ps, ys) => -ps.reduce((a, p, i) => a + Math.log(ys[i] ? p : 1 - p), 0) / ps.length;

// mkt/mdl = column names. returns brier for each, the 70/30 blend, the best weight,
// and a paired test of blend vs market (does adding the model lower squared error?)
function evaluate(rows, mkt, mdl, since) {
  const g = rows.filter(r => r.home_win != null && ok(r[mkt]) && ok(r[mdl]) && (!since || r.tipoff_utc >= since));
  const out = { n: g.length };
  if (g.length < 2) return out;
  const ys = g.map(r => r.home_win), pm = g.map(r => r[mkt]), pd = g.map(r => r[mdl]);
  const bl = w => pm.map((p, i) => Core.blend(p, pd[i], w));
  const pb = bl(Core.DEFAULT_MARKET_WEIGHT);
  Object.assign(out, {
    market: Core.brier(pm, ys), model: Core.brier(pd, ys), blend: Core.brier(pb, ys),
    loglossMarket: logloss(pm, ys), loglossModel: logloss(pd, ys), loglossBlend: logloss(pb, ys),
  });
  // best market weight on these games (in-sample, so it flatters the blend a bit)
  let best = { w: 1, b: out.market };
  for (let w = 0; w <= 1.0001; w += 0.05) { const b = Core.brier(bl(w), ys); if (b < best.b) best = { w: +w.toFixed(2), b }; }
  out.bestWeight = best.w; out.bestBrier = best.b;
  // paired difference: market squared error minus blend squared error, per game
  const d = ys.map((y, i) => (pm[i] - y) ** 2 - (pb[i] - y) ** 2);
  const mean = d.reduce((a, b) => a + b, 0) / d.length;
  const sd = Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / (d.length - 1));
  out.gain = mean; out.se = sd / Math.sqrt(d.length); out.t = out.se > 0 ? mean / out.se : 0;
  return out;
}

function report(name, s) {
  console.log(`\n${name}: ${s.n} games`);
  if (s.n < 2) { console.log('  not enough games yet'); return; }
  const f = x => x.toFixed(4);
  console.log(`  Brier (lower is better, 0.25 = always 50%)   market ${f(s.market)}   model ${f(s.model)}   70/30 blend ${f(s.blend)}`);
  console.log(`  log loss                                     market ${f(s.loglossMarket)}   model ${f(s.loglossModel)}   blend ${f(s.loglossBlend)}`);
  console.log(`  best market weight: ${s.bestWeight} (Brier ${f(s.bestBrier)})${s.bestWeight === 1 ? ' -> the model adds nothing on these games' : ''}`);
  console.log(`  blend vs market: ${s.gain >= 0 ? 'blend better' : 'market better'} by ${f(Math.abs(s.gain))} per game (t = ${s.t.toFixed(2)}${Math.abs(s.t) < 2 ? ', could easily be luck' : ''})`);
}

if (require.main === module) {
  const since = process.argv[2];
  const live = FLOG.load(), back = FLOG.load(FLOG.P.back);
  console.log(`live log: ${live.length} games, ${live.filter(r => r.home_win != null).length} finished. backfill: ${back.length} games`);
  report('LIVE, pre-game market (line at my last snapshot)', evaluate(live, 'p_market_home', 'p_model_home', since));
  report('LIVE, closing market', evaluate(live, 'p_market_close_home', 'p_model_home', since));
  report('BACKFILL, closing market', evaluate(back, 'p_market_close_home', 'p_model_home', since));
  report('ALL GAMES, closing market', evaluate(back.concat(live.filter(r => !back.some(b => b.game_id === r.game_id))), 'p_market_close_home', 'p_model_home', since));
}

module.exports = { evaluate };
