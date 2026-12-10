// quick sanity checks for the math. run with: node test/core.test.js
const assert = require('assert');
const C = require('../js/core.js');

const close = (a, b, eps = 1e-3) => assert(Math.abs(a - b) < eps, `${a} != ${b}`);

// odds conversion
close(C.parseOdds('-110'), 1.909);
close(C.parseOdds('+150'), 2.5);
close(C.parseOdds('1.91'), 1.91);
assert.strictEqual(C.parseOdds('abc'), null);
assert.strictEqual(C.toAmerican(2.5), '+150');

// devig should always add to 1
for (const f of [C.devigMultiplicative, C.devigPower]) {
  const p = f([1.67, 2.3]);
  close(p[0] + p[1], 1);
}

// two equal teams on a neutral field = 50/50
close(C.matchup(0, 0, 0), 0.5);

// tennis: equal servers should be a coin flip, better server should be favored
close(C.matchWin(0.62, 0.62, 3).match, 0.5);
assert(C.matchWin(0.66, 0.6, 3).match > 0.5);
// up 5-0 in the third set... should be close to a lock
assert(C.matchWin(0.62, 0.62, 3, { sa: 1, sb: 1, ga: 5, gb: 0 }).match > 0.95);

// kelly bets nothing with no edge
assert.strictEqual(C.kelly(0.5, 1.9), 0);

console.log('all tests passed');

// ---- research log (scripts/forecast-log.js) ----
const L = require('../scripts/forecast-log.js');
const { score } = require('../scripts/score.js');

// brier: perfect = 0, always 50% = 0.25
close(C.brier([1, 0], [1, 0]), 0);
close(C.brier([0.5, 0.5], [1, 0]), 0.25);

// market = devigged moneyline, and it adds to 1 with the away side
{
  const f = L.forecasts({ px: ['+150', '-180'], espn: [30, 70], rec: [[5, 5], [9, 1]] }, 'ncaam');
  const d = C.devigMultiplicative([2.5, 1 + 100 / 180]);
  close(f.p_market_home, d[1]);
  close(f.p_espn_home, 0.7);
  assert(f.p_model_home > 0.5, 'better home team should be favored by the model');
  // blend sits between the market average and the model
  const mkt = (f.p_market_home + 0.7) / 2;
  assert(f.p_blend_home >= Math.min(mkt, f.p_model_home) - 1e-4 && f.p_blend_home <= Math.max(mkt, f.p_model_home) + 1e-4);
  close(f.blend_market_weight, 0.7);
}
// no moneyline -> no market number, and a 0/100 espn number stays out of the blend
{
  const f = L.forecasts({ px: null, espn: [0, 100], rec: [[3, 3], [3, 3]], neutral: true }, 'ncaam');
  assert.strictEqual(f.p_market_home, null);
  close(f.p_model_home, 0.5);
  close(f.p_blend_home, 0.5);
}

// rows update until tipoff, then freeze; results fill in after
{
  const g = (ml) => ({ id: '1', league: 'ncaam', tipoff: '2026-12-10T00:00Z', names: ['A', 'B'], px: ml, rec: [[4, 4], [6, 2]] });
  let { log, added } = L.update([], [g(['+120', '-140'])], new Date('2026-12-09T11:00Z'));
  assert.strictEqual(added, 1);
  ({ log } = L.update(log, [g(['+200', '-240'])], new Date('2026-12-09T21:00Z')));
  assert.strictEqual(log[0].home_ml, '-240'); assert.strictEqual(log[0].snapshots, 2);
  ({ log } = L.update(log, [g(['+900', '-2000'])], new Date('2026-12-10T01:00Z'))); // after tipoff: ignored
  assert.strictEqual(log[0].home_ml, '-240');
  assert.deepStrictEqual(L.pendingDates(log, new Date('2026-12-10T05:00Z')), ['20261209']); // 7pm ET on the 9th
  assert.strictEqual(L.applyResults(log, [{ id: '1', away: 61, home: 70 }]), 1);
  assert.strictEqual(log[0].home_win, 1);
  assert.deepStrictEqual(L.pendingDates(log, new Date('2026-12-10T05:00Z')), []);
  assert(L.toCSV(log).split('\n')[0].startsWith('game_id,league,tipoff_utc'));
  const s = score(log);
  assert.strictEqual(s.n, 1);
}

console.log('research log tests passed');
