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
{ const sh = C.devigShin([C.parseOdds('-395'), C.parseOdds('+310')]); close(sh[0] + sh[1], 1);
  const pr = C.devigMultiplicative([C.parseOdds('-395'), C.parseOdds('+310')]); assert(sh[0] > pr[0] && sh[1] < pr[1]); }
assert(C.matchWin(0.66, 0.6, 3).match > 0.5);
// up 5-0 in the third set... should be close to a lock
assert(C.matchWin(0.62, 0.62, 3, { sa: 1, sb: 1, ga: 5, gb: 0 }).match > 0.95);

// kelly bets nothing with no edge
assert.strictEqual(C.kelly(0.5, 1.9), 0);

console.log('all tests passed');

// ---- research log (scripts/forecast-log.js, espn.js, score.js) ----
const L = require('../scripts/forecast-log.js');
const E = require('../scripts/espn.js');
const { evaluate } = require('../scripts/score.js');

close(C.brier([1, 0], [1, 0]), 0);
close(C.brier([0.5, 0.5], [1, 0]), 0.25);

// market = devigged moneyline; model favors the better home team; blend sits between
{
  const f = L.forecasts({ px: ['+150', '-180'], espn: [30, 70], rec: [[5, 5], [9, 1]] }, 'ncaam');
  close(f.p_market_home, C.devigShin([2.5, 1 + 100 / 180])[1]);
  close(f.p_espn_home, 0.7);
  assert(f.p_model_home > 0.5);
  const mkt = f.p_market_home;
  assert(f.p_blend_home >= Math.min(mkt, f.p_model_home) - 1e-4 && f.p_blend_home <= Math.max(mkt, f.p_model_home) + 1e-4);
  assert.strictEqual(f.model_prior, 10);
}
{
  const f = L.forecasts({ px: null, espn: [0, 100], rec: [[3, 3], [3, 3]], neutral: true }, 'ncaam');
  assert.strictEqual(f.p_market_home, null);
  close(f.p_model_home, 0.5); close(f.p_blend_home, 0.5);
}

// espn core-api odds item (shape copied from a real response, trimmed)
{
  const it = { provider: { id: '100', name: 'DraftKings' }, spread: -3.5, overUnder: 159.5,
    awayTeamOdds: { moneyLine: 140, open: { moneyLine: { american: '+185' } }, close: { moneyLine: { american: '+140' }, pointSpread: { american: '+3.5' } } },
    homeTeamOdds: { moneyLine: -166, open: { moneyLine: { american: '-225' } }, close: { moneyLine: { american: '-166' }, pointSpread: { american: '-3.5' } } } };
  const x = E.parseLines(E.pickItem([{ provider: { id: '9' } }, it]));
  assert.deepStrictEqual(x.open, ['+185', '-225']); assert.deepStrictEqual(x.close, ['+140', '-166']);
  assert.strictEqual(x.spread, -3.5); assert.strictEqual(x.total, 159.5); assert.strictEqual(x.book, 'DraftKings');
  const g = E.eventInfo({ id: 7, competitions: [{ date: '2026-11-15T20:00Z', neutralSite: false, conferenceCompetition: true,
    status: { type: { completed: true } }, competitors: [
      { homeAway: 'home', score: '80', team: { id: 251, displayName: 'Texas' } },
      { homeAway: 'away', score: '75', team: { id: 239, displayName: 'Baylor' } }] }] });
  assert.strictEqual(g.status, 'final'); assert.deepStrictEqual(g.teamIds, ['239', '251']); assert.strictEqual(g.home, 80);
}

// live rows update until tipoff, then freeze; results + closing lines fill in after
{
  const g = ml => ({ id: '1', league: 'ncaam', tipoff: '2026-12-10T00:00Z', names: ['A', 'B'], teamIds: ['10', '20'], px: ml, rec: [[4, 4], [6, 2]] });
  let { log, added, snaps } = L.update([], [g(['+120', '-140'])], new Date('2026-12-09T11:00Z'));
  assert.strictEqual(added, 1); assert.strictEqual(snaps.length, 1);
  ({ log } = L.update(log, [g(['+200', '-240'])], new Date('2026-12-09T21:00Z')));
  assert.strictEqual(log[0].home_ml, '-240'); assert.strictEqual(log[0].snapshots, 2);
  ({ log, snaps } = L.update(log, [g(['+900', '-2000'])], new Date('2026-12-10T01:00Z')));
  assert.strictEqual(log[0].home_ml, '-240'); assert.strictEqual(snaps.length, 0);
  assert.deepStrictEqual(L.pendingDates(log, new Date('2026-12-10T05:00Z')), ['20261209']);
  const lines = { book: 'DraftKings', open: ['+150', '-170'], close: ['+260', '-320'], spread: -7.5, total: 140.5 };
  assert.strictEqual(L.applyResults(log, [{ id: '1', status: 'final', away: 61, home: 70, lines }]), 1);
  assert.strictEqual(log[0].home_win, 1); assert.strictEqual(log[0].status, 'final');
  assert(log[0].p_market_close_home > log[0].p_market_open_home);
  assert(log[0].p_blend_close_home != null);
  assert.deepStrictEqual(L.pendingDates(log, new Date('2026-12-10T05:00Z')), []);
  assert(L.toCSV(log).startsWith('game_id,source,league'));
  // postponed games stay pending, canceled ones drop out
  const p = L.update([], [Object.assign(g(null), { id: '2' })], new Date('2026-12-09T11:00Z')).log;
  L.applyResults(p, [{ id: '2', status: 'canceled' }]);
  assert.strictEqual(p[0].status, 'canceled');
  assert.deepStrictEqual(L.pendingDates(p, new Date('2026-12-10T05:00Z')), []);
}

// neutral site: espn reports the result with home and away swapped -> flipped back to the row's sides
{
  const g = { id: '3', league: 'ncaam', tipoff: '2026-12-16T01:00Z', names: ['Middle Tennessee', 'Auburn'], teamIds: ['2393', '2'], neutral: true, px: ['+2100', '-4600'], rec: [[5, 4], [8, 2]] };
  const { log } = L.update([], [g], new Date('2026-12-15T20:00Z'));
  const lines = { book: 'DraftKings', open: ['-6600', '+2500'], close: ['-4600', '+2100'], spread: 22.5, total: 150 };
  L.applyResults(log, [{ id: '3', status: 'final', teamIds: ['2', '2393'], away: 87, home: 64, lines }]);
  assert.strictEqual(log[0].home_score, 87); assert.strictEqual(log[0].away_score, 64); assert.strictEqual(log[0].home_win, 1);
  assert.strictEqual(log[0].close_home_ml, '-4600'); assert.strictEqual(log[0].close_home_spread, -22.5);
  assert(log[0].p_market_close_home > 0.9);
  // same ids as the row: nothing changes
  const same = L.alignToRow({ away_id: '1', home_id: '2' }, { teamIds: ['1', '2'], away: 3, home: 4 });
  assert.strictEqual(same.home, 4);
}

// backfill: records are counted from results, as of BEFORE each game
{
  const mk = (id, day, a, h, as, hs) => ({ id, tipoff: day + 'T23:00Z', names: [a, h], teamIds: [a, h], away: as, home: hs, lines: null });
  const rows = L.backfill([mk('1', '2026-11-03', 'X', 'Y', 60, 70), mk('2', '2026-11-05', 'Y', 'Z', 80, 70), mk('3', '2026-11-07', 'X', 'Y', 50, 40)]);
  assert.strictEqual(rows[0].home_record, '0-0');
  assert.strictEqual(rows[1].away_record, '1-0');               // Y beat X on the 3rd
  assert.strictEqual(rows[2].away_record, '0-1'); assert.strictEqual(rows[2].home_record, '2-0');
  assert.strictEqual(rows[2].home_win, 0); assert.strictEqual(rows[0].source, 'backfill');
}

// scoring: a market that knows the answer beats a coin-flip model, best weight = all market
{
  const rows = [];
  for (let i = 0; i < 40; i++) rows.push({ home_win: i % 2, p_market_close_home: i % 2 ? 0.8 : 0.2, p_model_home: 0.5, tipoff_utc: '2026-12-01' });
  const s = evaluate(rows, 'p_market_close_home', 'p_model_home');
  assert.strictEqual(s.n, 40); assert(s.market < s.blend); assert.strictEqual(s.bestWeight, 1); assert(s.t < 0);
}

console.log('research log tests passed');
