// model V2, live: the same feature code as the research repo (ncaab-market-efficiency,
// analysis/v2-rich.js), frozen Dec 20, 2026. weights in data/model-v2.json. do not edit the
// feature math here without re-freezing; test/v2-parity notes how it was checked.
// features for an upcoming game use only games from EARLIER days (eastern time), same as training.

const fs = require('fs');
const path = require('path');
const DATA = path.join(__dirname, '..', 'data');

function readCSV(file) {
  const text = fs.readFileSync(path.join(DATA, file), 'utf8').trim();
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  row.push(cell); rows.push(row);
  const head = rows.shift();
  const conv = v => v === '' ? null : v === 'true' ? true : v === 'false' ? false : /^-?\d+(\.\d+)?$/.test(v) ? +v : v;
  return rows.map(r => Object.fromEntries(head.map((h, i) => [h, conv(r[i] ?? '')])));
}
const logit = p => Math.log(p / (1 - p));
const logistic = x => 1 / (1 + Math.exp(-x));
const clip = p => Math.min(0.995, Math.max(0.005, p));
const day = t => new Date(Date.parse(t.replace(/Z$/, ':00Z')) - 5 * 3600e3).toISOString().slice(0, 10);
const dnum = d => Date.parse(d + 'T12:00:00Z') / 864e5;

// ---- market (closing moneyline, shin), same filters as the site ----
const dec = a => { a = +a; return a > 0 ? 1 + a / 100 : 1 + 100 / -a; };
function shin(q) {
  const S = q[0] + q[1], at = z => q.map(x => (Math.sqrt(z * z + 4 * (1 - z) * x * x / S) - z) / (2 * (1 - z)));
  let lo = 0, hi = 0.5; for (let i = 0; i < 60; i++) { const z = (lo + hi) / 2; if (at(z)[0] + at(z)[1] > 1) lo = z; else hi = z; }
  return at((lo + hi) / 2)[1];
}
function market(r) {
  if (r.close_away_ml == null || r.close_home_ml == null || /accuscore|numberfire|live odds/i.test(r.close_book || '')) return null;
  const q = [1 / dec(r.close_away_ml), 1 / dec(r.close_home_ml)], s = q[0] + q[1];
  return s > 1 && s <= 1.25 ? shin(q) : null;
}

// ---- venues -> coordinates (data/venues.csv, built once from city/state) ----
const VEN = {};
for (const v of readCSV('venues.csv')) VEN[v.venue_id] = v;
const km = (a, b) => { if (!a || !b) return null; const R = 6371, r = x => x * Math.PI / 180, dl = r(b.lat - a.lat), dg = r(b.lon - a.lon);
  return 2 * R * Math.asin(Math.sqrt(Math.sin(dl / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dg / 2) ** 2)); };

// ---- load ----
function load(name) {
  const box = new Map(readCSV(`history/box-${name}.csv`).map(b => [String(b.game_id), b]));
  const pl = new Map();
  for (const p of readCSV(`history/players-${name}.csv`)) { const k = String(p.game_id); (pl.get(k) || pl.set(k, []).get(k)).push(p); }
  const games = readCSV(`history/${name}.csv`).filter(g => g.home_score != null && g.away_score != null && g.home_win != null)
    .map(g => ({ ...g, game_id: String(g.game_id), box: box.get(String(g.game_id)), players: pl.get(String(g.game_id)) || [] }))
    .sort((a, b) => a.tipoff_utc.localeCompare(b.tipoff_utc));
  return games;
}

// ---- the season walk: features before each game, then learn from the day's results ----
const ELO = { K: 25, home: 100, carry: 0.5 };
const SHRINK = 4;                // phantom games toward the prior in the efficiency ratings
const FF_SHRINK = 5;             // phantom games for the four factors
function walk(seasons, upcoming) {
  const rows = [], live = [];
  let eloPrev = {}, effPrev = {}, homeVenue = {};
  seasons.forEach((games, si) => {
    const elo = {}; for (const id in eloPrev) elo[id] = 1500 + ELO.carry * (eloPrev[id] - 1500);
    const log = [], T = {}, t = id => T[id] || (T[id] = { n: 0, last: null, margins: [], ff: { efgN: 0, efgD: 0, tov: 0, poss: 0, oreb: 0, orebD: 0, fta: 0, fga: 0 }, mins: {}, lastPlayed: null, w: 0, l: 0 });
    let R = { off: {}, def: {}, tempo: {}, avg: 100, avgT: 68 }, lastFitDay = null;
    const fit = () => {   // opponent-adjusted efficiency from all games so far this season
      if (!log.length) return;
      const avg = log.reduce((a, g) => a + g.o, 0) / log.length, avgT = log.reduce((a, g) => a + g.poss, 0) / log.length;
      const off = {}, def = {}, by = {};
      log.forEach(g => (by[g.team] = by[g.team] || []).push(g));
      for (let it = 0; it < 12; it++) {
        const no = {}, nd = {};
        for (const id in by) {
          const L = by[id], p = effPrev[id] || { off: 0, def: 0 };
          no[id] = (L.reduce((a, g) => a + g.o - avg + (def[g.opp] || 0) - g.h, 0) + SHRINK * 0.6 * p.off) / (L.length + SHRINK);
          nd[id] = (L.reduce((a, g) => a + avg + (off[g.opp] || 0) - g.d + g.h, 0) + SHRINK * 0.6 * p.def) / (L.length + SHRINK);
        }
        Object.assign(off, no); Object.assign(def, nd);
      }
      const tempo = {}; for (const id in by) tempo[id] = (by[id].reduce((a, g) => a + g.poss, 0) + SHRINK * avgT) / (by[id].length + SHRINK);
      R = { off, def, tempo, avg, avgT };
    };
    const featOf = (g, d) => {
        const H = t(g.home_id), A = t(g.away_id), neu = g.neutral === true || g.neutral === 'true' || (g.box && +g.box.neutral === 1);
        const eH = elo[g.home_id] ?? 1500, eA = elo[g.away_id] ?? 1500;
        const oH = R.off[g.home_id] ?? (effPrev[g.home_id]?.off || 0) * 0.6, dH = R.def[g.home_id] ?? (effPrev[g.home_id]?.def || 0) * 0.6;
        const oA = R.off[g.away_id] ?? (effPrev[g.away_id]?.off || 0) * 0.6, dA = R.def[g.away_id] ?? (effPrev[g.away_id]?.def || 0) * 0.6;
        const tempo = ((R.tempo[g.home_id] ?? R.avgT) + (R.tempo[g.away_id] ?? R.avgT)) / 2;
        const effMargin = ((oH - dA) - (oA - dH)) * tempo / 100;
        const ff = (X) => { const f = X.ff, n = X.n; return {
          efg: (f.efgN + FF_SHRINK * 0.5 * 50) / (f.efgD + FF_SHRINK * 50), tov: (f.tov + FF_SHRINK * 0.18 * 68) / (f.poss + FF_SHRINK * 68),
          oreb: (f.oreb + FF_SHRINK * 0.3 * 35) / (f.orebD + FF_SHRINK * 35), ftr: (f.fta + FF_SHRINK * 0.32 * 55) / (f.fga + FF_SHRINK * 55) }; };
        const fH = ff(H), fA = ff(A);
        const form = X => X.margins.length ? X.margins.slice(-5).reduce((a, b) => a + b, 0) / X.margins.slice(-5).length - X.margins.reduce((a, b) => a + b, 0) / X.margins.length : 0;
        const rest = X => X.last == null ? 7 : Math.min(7, dnum(d) - X.last);
        // minutes missing: share of this season's minutes from players who sat out the team's last game
        const missing = X => { const tot = Object.values(X.mins).reduce((a, b) => a + b, 0); if (!tot || !X.lastPlayed) return 0;
          return Object.entries(X.mins).filter(([id]) => !X.lastPlayed.has(id)).reduce((a, [, m]) => a + m, 0) / tot; };
        const v = g.box && VEN[g.box.venue_id], hv = homeVenue[g.home_id] && VEN[topVenue(homeVenue[g.home_id])], av = homeVenue[g.away_id] && VEN[topVenue(homeVenue[g.away_id])];
        const travA = km(av, v), travH = km(hv, v);
        const rec = X => (X.w + 2) / (X.w + X.l + 4);
        const espn = g.box && g.box.espn_pregame_home != null && g.box.espn_pregame_home !== '' ? clip(+g.box.espn_pregame_home) : null;
        return { si, y: g.home_win, m: market(g), v1: g.p_model_home, espn, gamesMin: Math.min(H.n, A.n), game_id: g.game_id, tipoff: g.tipoff_utc,
          margin: g.home_score - g.away_score, spread: g.close_home_spread, ml: [g.close_away_ml, g.close_home_ml], book: g.close_book,
          f: { elo: (eH - eA + (neu ? 0 : ELO.home)) / 400, eff: effMargin / 10, home: neu ? 0 : 1, conf: g.box && +g.box.conf_game ? 1 : 0,
            efg: (fH.efg - fA.efg) * 10, tov: (fA.tov - fH.tov) * 10, oreb: (fH.oreb - fA.oreb) * 10, ftr: (fH.ftr - fA.ftr) * 10,
            form: (form(H) - form(A)) / 10, rest: (rest(H) - rest(A)) / 7, b2b: (rest(H) <= 1 ? 1 : 0) - (rest(A) <= 1 ? 1 : 0),
            travel: ((travA ?? 0) - (travH ?? 0)) / 1000, missing: missing(H) - missing(A), rec: logit(rec(H)) - logit(rec(A)),
            early: Math.max(0, 1 - Math.min(H.n, A.n) / 10) * ((eH - eA) / 400) } };
    };
    let i = 0;
    while (i < games.length) {
      const d = day(games[i].tipoff_utc), batch = []; while (i < games.length && day(games[i].tipoff_utc) === d) batch.push(games[i++]);
      if (d !== lastFitDay) { fit(); lastFitDay = d; }
      for (const g of batch) rows.push(featOf(g, d));
      // learn from the day's games
      for (const g of batch) {
        const H = t(g.home_id), A = t(g.away_id), neu = g.neutral === true || g.neutral === 'true' || (g.box && +g.box.neutral === 1), mH = g.home_score - g.away_score;
        const eH = elo[g.home_id] ?? 1500, eA = elo[g.away_id] ?? 1500, p = 1 / (1 + 10 ** (-(eH - eA + (neu ? 0 : ELO.home)) / 400));
        const delta = ELO.K * Math.log(Math.abs(mH) + 1) * (g.home_win - p); elo[g.home_id] = eH + delta; elo[g.away_id] = eA - delta;
        [[H, mH, g.home_id], [A, -mH, g.away_id]].forEach(([X, m]) => { X.n++; X.last = dnum(d); X.margins.push(m); });
        if (g.home_win) { H.w++; A.l++; } else { A.w++; H.l++; }
        if (!neu && g.box && g.box.venue_id) { const hv = homeVenue[g.home_id] = homeVenue[g.home_id] || {}; hv[g.box.venue_id] = (hv[g.box.venue_id] || 0) + 1; }
        const b = g.box; if (b && b.home_fga) {
          const poss = s => b[s + '_fga'] - b[s + '_oreb'] + b[s + '_tov'] + 0.475 * b[s + '_fta'];
          const pH = poss('home'), pA = poss('away'), P = (pH + pA) / 2, hadj = neu ? 0 : 1.4;
          log.push({ team: g.home_id, opp: g.away_id, o: 100 * g.home_score / P, d: 100 * g.away_score / P, poss: P, h: hadj });
          log.push({ team: g.away_id, opp: g.home_id, o: 100 * g.away_score / P, d: 100 * g.home_score / P, poss: P, h: -hadj });
          [['home', 'away', H], ['away', 'home', A]].forEach(([s, o, X]) => { const f = X.ff;
            f.efgN += b[s + '_fgm'] + 0.5 * b[s + '_fg3m']; f.efgD += b[s + '_fga']; f.tov += b[s + '_tov']; f.poss += P;
            f.oreb += b[s + '_oreb']; f.orebD += b[s + '_oreb'] + b[o + '_dreb']; f.fta += b[s + '_fta']; f.fga += b[s + '_fga']; });
        }
        // minutes
        const byTeam = {}; g.players.forEach(p => (byTeam[p.team_id] = byTeam[p.team_id] || []).push(p));
        [[H, g.home_id], [A, g.away_id]].forEach(([X, id]) => { const L = byTeam[id]; if (!L) return;
          X.lastPlayed = new Set(L.filter(p => !+p.dnp && +p.min > 0).map(p => String(p.athlete_id)));
          L.forEach(p => { const mn = +p.min || 0; if (mn > 0) X.mins[p.athlete_id] = (X.mins[p.athlete_id] || 0) + mn; }); });
      }
    }
    if (upcoming && si === seasons.length - 1) { fit(); for (const g of upcoming) live.push(featOf(g, day(g.tipoff_utc))); }
    eloPrev = elo; effPrev = {}; for (const id in R.off) effPrev[id] = { off: R.off[id], def: R.def[id] };
  });
  return upcoming ? { rows, live } : rows;
}
function topVenue(c) { return Object.entries(c).sort((a, b) => b[1] - a[1])[0][0]; }


// ---- the frozen model ----
const MODEL = JSON.parse(fs.readFileSync(path.join(DATA, 'model-v2.json'), 'utf8'));
const z = f => [1, ...MODEL.features.map((k, j) => (f[k] - MODEL.mu[j + 1]) / MODEL.sd[j + 1])];
const pV2 = f => logistic(z(f).reduce((a, v, j) => a + v * MODEL.weights[j], 0));
const marginV2 = f => z(f).reduce((a, v, j) => a + v * MODEL.margin_weights[j], 0);
const blendV2 = (market, p) => logistic(MODEL.blend_market_weight * logit(clip(market)) + (1 - MODEL.blend_market_weight) * logit(clip(p)));

// ---- season files ----
const ok = r => r.home_score != null && r.away_score != null && r.home_win != null;
function attach(games, boxFile, plFile) {
  const box = new Map(fs.existsSync(path.join(DATA, boxFile)) ? readCSV(boxFile).map(b => [String(b.game_id), b]) : []);
  const pl = new Map();
  if (fs.existsSync(path.join(DATA, plFile))) for (const p of readCSV(plFile)) { const k = String(p.game_id); (pl.get(k) || pl.set(k, []).get(k)).push(p); }
  return games.map(g => ({ ...g, game_id: String(g.game_id), box: box.get(String(g.game_id)), players: pl.get(String(g.game_id)) || [] }))
    .sort((a, b) => a.tipoff_utc.localeCompare(b.tipoff_utc));
}
const loadPast = name => attach(readCSV(`history/${name}.csv`).filter(ok), `history/box-${name}.csv`, `history/players-${name}.csv`);
// this season = rebuilt games (backfill) + finished games from the live log, one row per game
const seasonOf = d => d.getUTCMonth() >= 6 ? d.getUTCFullYear() + 1 : d.getUTCFullYear();   // 2026-27 -> 2027, like espn
function thisSeason(log, back, season = 2027) {
  const m = new Map();
  for (const r of back.concat(log)) if (r.league === 'ncaam' && ok(r) && r.season === season) m.set(String(r.game_id), r);
  return [...m.values()];
}

// V2 for upcoming games. upcoming rows: forecast-log rows (+ venue_id). now: Date.
function live(upcoming, now, log, back) {
  const cut = day(now.toISOString().slice(0, 16) + 'Z');
  // the season in progress, and the one before it for Elo / rating carryover. works for 2027-28 (Test C) with no changes
  const S = seasonOf(now), files = y => [`history/box-ncaam-${y}.csv`, `history/players-ncaam-${y}.csv`];
  const done = attach(thisSeason(log, back, S).filter(r => day(r.tipoff_utc) < cut), ...files(S));
  const prev = S === 2027 ? loadPast('ncaam-2026') : attach(thisSeason(log, back, S - 1), ...files(S - 1));
  const games = upcoming.map(r => ({ game_id: String(r.game_id), home_id: r.home_id, away_id: r.away_id, tipoff_utc: r.tipoff_utc, neutral: !!r.neutral,
    box: { neutral: r.neutral ? 1 : 0, conf_game: r.conf_game ? 1 : 0, venue_id: r.venue_id ?? null }, players: [] }));
  const out = walk([prev, done], games).live;
  return { games_used: done.length, rows: out.map(o => ({ game_id: o.game_id, f: o.f, p: pV2(o.f), margin: marginV2(o.f), gamesMin: o.gamesMin })) };
}

module.exports = { seasonOf, walk, live, pV2, marginV2, blendV2, MODEL, readCSV, day, loadPast, attach, thisSeason };
