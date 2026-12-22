// research log: does my model add anything the market doesn't already know?
// (project idea from Prof. Rick Borghesi, USF, Dec 2026). column meanings: data/README.md
//
// three files:
//   data/snapshots.csv     every pre-game snapshot, append-only (about hourly, late morning to late evening ET)
//   data/forecast-log.*    one row per game: last pre-game snapshot + opening/closing
//                          lines + final score, filled in after the game
//   data/backfill.*        same columns for games played before the log started,
//                          rebuilt from ESPN after the fact (scripts/backfill.js)
//
// no network in here, so it can be tested in node. refresh.js and backfill.js fetch.

const fs = require('fs');
const path = require('path');
const Core = require('../js/core.js');

const DIR = path.join(__dirname, '..', 'data');
const P = {
  log: path.join(DIR, 'forecast-log.json'), logCsv: path.join(DIR, 'forecast-log.csv'),
  snaps: path.join(DIR, 'snapshots.csv'),
  back: path.join(DIR, 'backfill.json'), backCsv: path.join(DIR, 'backfill.csv'),
};

const COLS = ['game_id', 'source', 'league', 'season', 'tipoff_utc', 'away', 'home', 'away_id', 'home_id',
  'neutral', 'conf_game', 'venue_id', 'status',
  // last pre-game snapshot
  'snapshot_utc', 'snapshots', 'book', 'away_ml', 'home_ml', 'home_spread', 'total',
  'away_record', 'home_record', 'p_market_home', 'p_espn_home', 'p_model_home', 'p_blend_home',
  // lines from espn after the game (DraftKings when it's there)
  'close_book', 'open_away_ml', 'open_home_ml', 'close_away_ml', 'close_home_ml', 'close_home_spread', 'close_total',
  'p_market_open_home', 'p_market_close_home', 'p_blend_close_home',
  // model settings used, and the result
  'model_prior', 'model_home_edge', 'blend_market_weight', 'away_score', 'home_score', 'home_win',
  // model V2 (frozen dec 20, 2026; data/model-v2.json), filled by scripts/v2-live.js from feb 2027's test on
  'v2_version', 'p_v2_home', 'margin_v2_home', 'p_v2_blend_home', 'p_v2_blend_close_home'];
const SNAP_COLS = ['snapshot_utc', 'game_id', 'tipoff_utc', 'away', 'home', 'book', 'away_ml', 'home_ml',
  'home_spread', 'total', 'away_record', 'home_record', 'p_market_home', 'p_espn_home', 'p_model_home', 'p_blend_home'];

const r4 = x => x == null || !isFinite(x) ? null : Math.round(x * 1e4) / 1e4;
const stamp = d => d.toISOString().slice(0, 16) + 'Z';

// home win chance from a pair of american moneylines [away, home], vig removed
function noVig(px) {
  if (!px || px.length !== 2) return null;
  const ds = px.map(Core.parseOdds);
  return ds.every(Boolean) ? Core.devigShin(ds)[1] : null;   // shin since dec 10, 2026 (was proportional)
}

// my record model. rec = [[w,l], [w,l]] for [away, home]
function model(rec, league, neutral) {
  const R = Core.MODEL[league], [ra, rh] = rec || [];
  if (!R || !ra || !rh) return null;
  const sA = Core.strength(ra[0], ra[1], ra[2] || 0, R.prior), sH = Core.strength(rh[0], rh[1], rh[2] || 0, R.prior);
  return Core.matchup(sH, sA, neutral ? 0 : R.home);
}

const ok = p => p != null && p > 0 && p < 1;
// V2 blend weight comes from the frozen model file (0.80 market)
let V2W = null;
function v2Blend(m, p) {
  if (V2W == null) { try { V2W = JSON.parse(fs.readFileSync(path.join(DIR, 'model-v2.json'), 'utf8')).blend_market_weight; } catch (e) { return null; } }
  const c = x => Math.min(0.995, Math.max(0.005, x)), lg = x => Math.log(x / (1 - x));
  return 1 / (1 + Math.exp(-(V2W * lg(c(m)) + (1 - V2W) * lg(c(p)))));
}
// blend = market weight w in log-odds. if one side is missing, use the other
const blendOf = (mkt, mdl, w = Core.DEFAULT_MARKET_WEIGHT) =>
  ok(mkt) && ok(mdl) ? Core.blend(mkt, mdl, w) : ok(mkt) ? mkt : mdl;

// the three pre-game forecasts. g = { px:[awayML, homeML], espn:[away%, home%], rec, neutral }
function forecasts(g, league) {
  const market = noVig(g.px);
  const espn = g.espn && isFinite(g.espn[0]) && isFinite(g.espn[1]) && g.espn[0] + g.espn[1] > 0
    ? g.espn[1] / (g.espn[0] + g.espn[1]) : null;
  const mdl = model(g.rec, league, g.neutral);
  // market side = the de-vigged book price; espn's % only stands in when there's no price yet
  // (since dec 10, 2026; before that the two were averaged). 0%/100% espn numbers are left out
  const mkt = ok(market) ? market : ok(espn) ? espn : null;
  const R = Core.MODEL[league] || {};
  return { p_market_home: r4(market), p_espn_home: r4(espn), p_model_home: r4(mdl), p_blend_home: r4(blendOf(mkt, mdl)),
           model_prior: R.prior ?? null, model_home_edge: R.home ?? null, blend_market_weight: Core.DEFAULT_MARKET_WEIGHT };
}

// lines = { book, open:[a,h], close:[a,h], spread, total } from espn after the game
function applyLines(r, lines) {
  if (!lines) return false;
  r.close_book = lines.book ?? null;
  r.open_away_ml = lines.open ? lines.open[0] : null; r.open_home_ml = lines.open ? lines.open[1] : null;
  r.close_away_ml = lines.close ? lines.close[0] : null; r.close_home_ml = lines.close ? lines.close[1] : null;
  r.close_home_spread = lines.spread ?? null; r.close_total = lines.total ?? null;
  r.p_market_open_home = r4(noVig(lines.open));
  r.p_market_close_home = r4(noVig(lines.close));
  // clean blend for the paper: closing market + my model only (no espn %)
  r.p_blend_close_home = r4(ok(r.p_market_close_home) && ok(r.p_model_home) ? Core.blend(r.p_market_close_home, r.p_model_home, Core.DEFAULT_MARKET_WEIGHT) : null);
  // the pre-registered test: closing market blended with the last pre-game V2 forecast
  r.p_v2_blend_close_home = r4(ok(r.p_market_close_home) && ok(r.p_v2_home) ? v2Blend(r.p_market_close_home, r.p_v2_home) : null);
  return r.p_market_close_home != null;
}

const blank = () => Object.fromEntries(COLS.map(c => [c, null]));
const season = t => { const d = new Date(t); return d.getUTCMonth() >= 6 ? d.getUTCFullYear() + 1 : d.getUTCFullYear(); }; // 2026-27 -> 2027, like espn

function readJSON(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return []; } }
const load = (f = P.log) => readJSON(f).map(r => Object.assign(blank(), r)); // older rows get any new columns

// upcoming = games pulled this run. rows update until tipoff, then freeze.
// returns snapshot rows too, which get appended to snapshots.csv
function update(log, upcoming, now) {
  const byId = new Map(log.map(r => [r.game_id, r]));
  let added = 0, refreshed = 0; const snaps = [];
  for (const g of upcoming) {
    if (!(new Date(g.tipoff) > now)) continue;
    const old = byId.get(g.id);
    if (old && new Date(old.tipoff_utc) <= now) continue;
    const row = Object.assign(old || blank(), {
      game_id: g.id, source: 'live', league: g.league, season: season(g.tipoff), tipoff_utc: g.tipoff,
      away: g.names[0], home: g.names[1], away_id: g.teamIds ? g.teamIds[0] : null, home_id: g.teamIds ? g.teamIds[1] : null,
      neutral: !!g.neutral, conf_game: g.conf ?? null, venue_id: g.venue ?? null, status: 'scheduled',
      snapshot_utc: stamp(now), snapshots: (old ? old.snapshots || 1 : 0) + 1,
      book: g.book || null, away_ml: g.px ? g.px[0] : null, home_ml: g.px ? g.px[1] : null,
      home_spread: g.spread ?? null, total: g.total ?? null,
      away_record: g.rec && g.rec[0] ? g.rec[0].join('-') : null,
      home_record: g.rec && g.rec[1] ? g.rec[1].join('-') : null,
    }, forecasts(g, g.league));
    if (old) refreshed++; else added++;
    byId.set(g.id, row);
    snaps.push(row);
  }
  return { log: sortRows([...byId.values()]), added, refreshed, snaps };
}
const sortRows = rows => rows.sort((a, b) => a.tipoff_utc.localeCompare(b.tipoff_utc) || String(a.game_id).localeCompare(String(b.game_id)));

// at neutral sites espn sometimes swaps which team it calls home between the pre-game slate and the
// final result (found dec 22, 2026: 11 live games). the row keeps the pre-game sides, because its
// forecasts were made for them, so a result whose team ids come back reversed is flipped to match.
// lines are flipped too: open/close moneylines swap sides and the home spread changes sign.
function flipLines(l) {
  if (!l) return l;
  const sw = a => a ? [a[1], a[0]] : a;
  return Object.assign({}, l, { open: sw(l.open), close: sw(l.close), spread: l.spread == null ? l.spread : -l.spread });
}
function alignToRow(r, x) {
  const ids = x.teamIds;
  const reversed = ids && r.home_id != null && r.away_id != null
    && String(ids[0]) === String(r.home_id) && String(ids[1]) === String(r.away_id);
  return reversed ? Object.assign({}, x, { away: x.home, home: x.away, lines: flipLines(x.lines), reversed: true }) : x;
}

// finals = [{ id, away, home, status, lines }] for games espn has marked final (or canceled/postponed)
function applyResults(log, finals) {
  const f = new Map(finals.map(x => [String(x.id), x]));
  let filled = 0;
  for (const r of log) {
    if (r.home_win != null || r.status === 'canceled') continue;
    const x = f.get(String(r.game_id));
    if (!x) continue;
    if (x.status && x.status !== 'final') { r.status = x.status; continue; }
    if (!isFinite(x.away) || !isFinite(x.home) || x.away === x.home) continue;
    const y = alignToRow(r, x);
    r.away_score = y.away; r.home_score = y.home; r.home_win = y.home > y.away ? 1 : 0; r.status = 'final';
    applyLines(r, y.lines);
    filled++;
  }
  return filled;
}

// games that should be over but have no result yet -> espn dates to ask for.
// espn files games under the US eastern date, so shift by 5 hours before taking the day
function pendingDates(log, now, maxDays = 7) {
  const ds = new Set();
  for (const r of log) {
    const t = new Date(r.tipoff_utc);
    if (r.home_win != null || r.status === 'canceled' || t > now || now - t > maxDays * 864e5) continue;
    ds.add(etDate(t));
  }
  return [...ds].sort();
}
const etDate = t => new Date(t.getTime() - 5 * 36e5).toISOString().slice(0, 10).replace(/-/g, '');

// ---- backfill: rebuild records as of each game from results, in date order ----
// games = completed games in date order: { id, tipoff, names, teamIds, neutral, conf, away, home, lines }
function backfill(games, league = 'ncaam') {
  const recs = new Map(), rows = [];
  const get = id => recs.get(id) || [0, 0];
  // group by eastern date so two games on one day both use the record from before that day
  const byDay = new Map();
  for (const g of games) { const d = etDate(new Date(g.tipoff)); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(g); }
  for (const day of [...byDay.keys()].sort()) {
    const todays = byDay.get(day);
    for (const g of todays) {
      if (!isFinite(g.away) || !isFinite(g.home) || g.away === g.home) continue;
      const rec = [get(g.teamIds[0]).slice(), get(g.teamIds[1]).slice()];
      const R = Core.MODEL[league];
      const r = Object.assign(blank(), {
        game_id: String(g.id), source: 'backfill', league, season: season(g.tipoff), tipoff_utc: g.tipoff,
        away: g.names[0], home: g.names[1], away_id: g.teamIds[0], home_id: g.teamIds[1],
        neutral: !!g.neutral, conf_game: g.conf ?? null, status: 'final',
        away_record: rec[0].join('-'), home_record: rec[1].join('-'),
        // with no pre-game snapshot, the model is all there is on the pre-game side
        p_model_home: r4(model(rec, league, g.neutral)),
        model_prior: R.prior, model_home_edge: R.home, blend_market_weight: Core.DEFAULT_MARKET_WEIGHT,
        away_score: g.away, home_score: g.home, home_win: g.home > g.away ? 1 : 0,
      });
      applyLines(r, g.lines);
      rows.push(r);
    }
    for (const g of todays) {
      if (!isFinite(g.away) || !isFinite(g.home) || g.away === g.home) continue;
      const hw = g.home > g.away;
      const a = get(g.teamIds[0]), h = get(g.teamIds[1]);
      recs.set(g.teamIds[0], hw ? [a[0], a[1] + 1] : [a[0] + 1, a[1]]);
      recs.set(g.teamIds[1], hw ? [h[0] + 1, h[1]] : [h[0], h[1] + 1]);
    }
  }
  return rows;
}

// ---- files ----
const csvCell = v => v == null ? '' : /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
const toCSV = (rows, cols = COLS) => [cols.join(',')].concat(rows.map(r => cols.map(c => csvCell(r[c])).join(','))).join('\n') + '\n';

function save(log, file = P.log, csv = P.logCsv) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(log, null, 1) + '\n');
  fs.writeFileSync(csv, toCSV(log));
}
function appendSnaps(rows) {
  if (!rows.length) return;
  fs.mkdirSync(DIR, { recursive: true });
  const head = fs.existsSync(P.snaps) ? '' : SNAP_COLS.join(',') + '\n';
  fs.appendFileSync(P.snaps, head + rows.map(r => SNAP_COLS.map(c => csvCell(r[c])).join(',')).join('\n') + '\n');
}

module.exports = { v2Blend, forecasts, noVig, model, applyLines, load, update, applyResults, alignToRow, flipLines, pendingDates, etDate,
  backfill, toCSV, save, appendSnaps, COLS, SNAP_COLS, P };
