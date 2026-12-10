// research log: does my model add anything the market doesn't already know?
// (project idea from Prof. Rick Borghesi, USF, Dec 2026)
//
// before every men's college basketball game this saves three home-win probabilities
// with a timestamp:
//   p_market  the sportsbook moneyline with the vig removed (proportional devig)
//   p_model   my record-based model on its own (same math the site uses)
//   p_blend   the blended forecast the site shows by default (70% market in log-odds)
// it also saves ESPN's own win % plus the spread and total, so the implied score
// (Borghesi & Dare 2009) can be worked out later.
//
// a game's row keeps updating until tipoff, so the last snapshot is the closest one
// to the closing line. once the game starts the row is frozen. after it ends the
// refresh fills in the final score.
//
// no DOM, no network in here, so it can be tested in node. refresh.js does the fetching.

const fs = require('fs');
const path = require('path');
const Core = require('../js/core.js');

const DIR = path.join(__dirname, '..', 'data');
const JSON_PATH = path.join(DIR, 'forecast-log.json');
const CSV_PATH = path.join(DIR, 'forecast-log.csv');

const COLS = ['game_id', 'league', 'tipoff_utc', 'away', 'home', 'neutral', 'snapshot_utc', 'snapshots',
  'book', 'away_ml', 'home_ml', 'home_spread', 'total', 'away_record', 'home_record',
  'p_market_home', 'p_espn_home', 'p_model_home', 'p_blend_home', 'blend_market_weight',
  'away_score', 'home_score', 'home_win'];

const r4 = x => x == null || !isFinite(x) ? null : Math.round(x * 1e4) / 1e4;

// the three forecasts for one game. g = { px:[awayML, homeML], espn:[away%, home%], rec:[awayRec, homeRec], neutral }
function forecasts(g, league) {
  let market = null;
  if (g.px && g.px.length === 2) {
    const ds = g.px.map(Core.parseOdds);
    if (ds.every(Boolean)) market = Core.devigMultiplicative(ds)[1];
  }
  const espn = g.espn && isFinite(g.espn[0]) && isFinite(g.espn[1]) && g.espn[0] + g.espn[1] > 0
    ? g.espn[1] / (g.espn[0] + g.espn[1]) : null;

  let model = null;
  const R = Core.MODEL[league], [ra, rh] = g.rec || [];
  if (R && ra && rh) {
    const sA = Core.strength(ra[0], ra[1], ra[2] || 0, R.prior), sH = Core.strength(rh[0], rh[1], rh[2] || 0, R.prior);
    model = Core.matchup(sH, sA, g.neutral ? 0 : R.home);
  }

  // the site's "market" side of the blend is the average of every market signal it has
  // (espn's % and the devigged book), so do the same here to match what's displayed.
  // a 0% or 100% espn number would break log-odds, so it's left out of the blend
  const sigs = [market, espn].filter(p => p != null && p > 0 && p < 1);
  const mkt = sigs.length ? sigs.reduce((a, b) => a + b, 0) / sigs.length : null;
  const w = Core.DEFAULT_MARKET_WEIGHT;
  const blend = mkt != null && model != null ? Core.blend(mkt, model, w) : mkt != null ? mkt : model;

  return { p_market_home: r4(market), p_espn_home: r4(espn), p_model_home: r4(model), p_blend_home: r4(blend),
           blend_market_weight: w };
}

function load(file = JSON_PATH) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return []; }
}

// upcoming = games pulled this run. a row is only updated if the game hasn't started yet
function update(log, upcoming, now) {
  const byId = new Map(log.map(r => [r.game_id, r]));
  let added = 0, refreshed = 0;
  for (const g of upcoming) {
    if (!(new Date(g.tipoff) > now)) continue;
    const old = byId.get(g.id);
    if (old && new Date(old.tipoff_utc) <= now) continue; // frozen once it starts
    const row = Object.assign({
      game_id: g.id, league: g.league, tipoff_utc: g.tipoff, away: g.names[0], home: g.names[1],
      neutral: !!g.neutral, snapshot_utc: now.toISOString().slice(0, 16) + 'Z',
      snapshots: (old ? old.snapshots || 1 : 0) + 1,
      book: g.book || null, away_ml: g.px ? g.px[0] : null, home_ml: g.px ? g.px[1] : null,
      home_spread: g.spread ?? null, total: g.total ?? null,
      away_record: g.rec && g.rec[0] ? g.rec[0].join('-') : null,
      home_record: g.rec && g.rec[1] ? g.rec[1].join('-') : null,
    }, forecasts(g, g.league), { away_score: null, home_score: null, home_win: null });
    if (old) refreshed++; else added++;
    byId.set(g.id, row);
  }
  const out = [...byId.values()].sort((a, b) => a.tipoff_utc.localeCompare(b.tipoff_utc) || a.game_id.localeCompare(b.game_id));
  return { log: out, added, refreshed };
}

// finals = [{ id, away, home }] scores for completed games
function applyResults(log, finals) {
  const f = new Map(finals.map(x => [x.id, x]));
  let filled = 0;
  for (const r of log) {
    if (r.home_win != null) continue;
    const x = f.get(r.game_id);
    if (!x || !isFinite(x.away) || !isFinite(x.home) || x.away === x.home) continue;
    r.away_score = x.away; r.home_score = x.home; r.home_win = x.home > x.away ? 1 : 0;
    filled++;
  }
  return filled;
}

// games that should be over by now but don't have a score yet -> which ESPN dates to ask for.
// espn files games under the US eastern date, so shift by 5 hours before taking the day
function pendingDates(log, now, maxDays = 7) {
  const ds = new Set();
  for (const r of log) {
    const t = new Date(r.tipoff_utc);
    if (r.home_win != null || t > now || now - t > maxDays * 864e5) continue;
    ds.add(new Date(t.getTime() - 5 * 36e5).toISOString().slice(0, 10).replace(/-/g, ''));
  }
  return [...ds].sort();
}

const csvCell = v => v == null ? '' : /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
const toCSV = log => [COLS.join(',')].concat(log.map(r => COLS.map(c => csvCell(r[c])).join(','))).join('\n') + '\n';

function save(log) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(JSON_PATH, JSON.stringify(log, null, 1) + '\n');
  fs.writeFileSync(CSV_PATH, toCSV(log));
}

module.exports = { forecasts, load, update, applyResults, pendingDates, toCSV, save, COLS, JSON_PATH };
