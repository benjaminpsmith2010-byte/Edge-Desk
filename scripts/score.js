// scores the research log: does my model add anything beyond the market price?
// run: node scripts/score.js            (all finished games)
//      node scripts/score.js 2027-01-01  (only games from that date on)
//
// only games that have all three forecasts (market, model, blend) and a final score count,
// so every forecast is graded on exactly the same games.

const Core = require('../js/core.js');
const FLOG = require('./forecast-log.js');

function score(log, since) {
  const games = log.filter(r => r.home_win != null && r.p_market_home != null && r.p_model_home != null
    && r.p_blend_home != null && (!since || r.tipoff_utc >= since));
  const ys = games.map(r => r.home_win);
  const out = { n: games.length };
  if (!games.length) return out;
  out.market = Core.brier(games.map(r => r.p_market_home), ys);
  out.model = Core.brier(games.map(r => r.p_model_home), ys);
  out.blend = Core.brier(games.map(r => r.p_blend_home), ys);
  out.coinflip = 0.25;
  // positive = the blend beat the market alone, i.e. my model added information
  out.blendVsMarket = out.market - out.blend;
  return out;
}

if (require.main === module) {
  const since = process.argv[2];
  const log = FLOG.load();
  const s = score(log, since);
  const done = log.filter(r => r.home_win != null).length;
  console.log(`${log.length} games logged, ${done} finished, ${s.n} with all three forecasts and a result`);
  if (!s.n) { console.log('nothing to score yet'); return; }
  const f = x => x.toFixed(4);
  console.log(`\nBrier score (lower is better, 0.25 = always guessing 50%)`);
  console.log(`  market (no-vig moneyline)  ${f(s.market)}`);
  console.log(`  my model alone             ${f(s.model)}`);
  console.log(`  blend shown on the site    ${f(s.blend)}`);
  console.log(`\nblend vs market: ${s.blendVsMarket >= 0 ? 'blend better by ' : 'market better by '}${f(Math.abs(s.blendVsMarket))}`);
  if (s.n < 300) console.log(`(only ${s.n} games, so a gap this size could easily be luck)`);
}

module.exports = { score };
