// rebuilds every men's college basketball game from the start of the season up to yesterday:
// final score, each team's record going into the game (counted from results, in date order),
// my model's forecast from those records, and DraftKings' opening and closing moneylines.
// writes data/backfill.json + .csv. these rows are reconstructed after the fact, so they're
// marked source=backfill and kept apart from the live log, which was saved before each game.
//
// run: node scripts/backfill.js [start yyyymmdd] [end yyyymmdd] [output name]
// with an output name (e.g. ncaam-2025) it writes data/history/<name>.json + .csv instead,
// so past seasons stay separate from this season's backfill
// (github actions: "backfill" workflow, run by hand)

const ESPN = require('./espn.js');
const FLOG = require('./forecast-log.js');

const SITE = 'basketball/mens-college-basketball', CORE = 'basketball/leagues/mens-college-basketball';
const QS = '&groups=50&limit=400';

const ymd = d => d.toISOString().slice(0, 10).replace(/-/g, '');
const parse = s => new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)));

(async () => {
  const start = parse(process.argv[2] || '20261101');
  const end = process.argv[3] ? parse(process.argv[3]) : new Date(Date.now() - 864e5 - 5 * 36e5); // yesterday, eastern
  const dates = [];
  for (let d = start; d <= end; d = new Date(d.getTime() + 864e5)) dates.push(ymd(d));
  console.log('pulling ' + dates.length + ' days of scoreboards (' + dates[0] + ' to ' + dates[dates.length - 1] + ')');

  // scores first (no lines), so records can be rebuilt from every game, including ones with no odds
  const games = [];
  for (const d of dates) {
    const g = (await ESPN.finals(SITE, CORE, QS, [d], false)).filter(x => x.status === 'final');
    games.push(...g);
    if (g.length) process.stdout.write(d + ':' + g.length + ' ');
  }
  console.log('\n' + games.length + ' finished games');
  const seen = new Set(), uniq = games.filter(g => !seen.has(g.id) && seen.add(g.id));

  let n = 0;
  await ESPN.pool(uniq, 8, async g => {
    g.lines = await ESPN.lines(CORE, g.id);
    if (++n % 250 === 0) console.log('  lines ' + n + '/' + uniq.length);
  });

  const rows = FLOG.backfill(uniq);
  const name = process.argv[4];
  if (name) {
    const path = require('path'), dir = path.join(__dirname, '..', 'data', 'history');
    require('fs').mkdirSync(dir, { recursive: true });
    FLOG.save(rows, path.join(dir, name + '.json'), path.join(dir, name + '.csv'));
  } else FLOG.save(rows, FLOG.P.back, FLOG.P.backCsv);
  const c = k => rows.filter(r => r[k] != null).length;
  console.log('wrote ' + rows.length + ' games to ' + (name ? 'data/history/' + name : 'data/backfill') + '.*: ' + c('p_market_close_home') + ' with a closing line, '
    + c('p_market_open_home') + ' with an opening line, ' + rows.filter(r => r.p_market_close_home != null && r.p_model_home != null).length + ' scoreable');
})();
