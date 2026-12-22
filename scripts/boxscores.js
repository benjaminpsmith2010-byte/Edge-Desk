// collects team box scores, ESPN's own pre-game win probability, venue, and player minutes
// for every finished game in a season file, so richer models can be built from public data.
// run: node scripts/boxscores.js <season name>   e.g. ncaam-2025 (reads data/history/ncaam-2025.json)
//      node scripts/boxscores.js backfill          (this season, reads data/backfill.json)
//      node scripts/boxscores.js current           (this season, backfill + finished live games;
//                                                   only fetches games not collected yet. runs with each refresh)
// writes data/history/box-<name>.csv and data/history/players-<name>.csv

const fs = require('fs');
const path = require('path');
const E = require('./espn');

const P = 'basketball/mens-college-basketball';
const name = process.argv[2];
const D = path.join(__dirname, '..', 'data'), rd = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const cur = name === 'backfill' || name === 'current';
const NOW = new Date(), SEASON = name === 'current' ? (NOW.getUTCMonth() >= 6 ? NOW.getUTCFullYear() + 1 : NOW.getUTCFullYear()) : 2027;
let games = name === 'current'
  ? rd(path.join(D, 'backfill.json')).concat(rd(path.join(D, 'forecast-log.json'))).filter(g => g.league === 'ncaam' && g.season === SEASON)
  : rd(name === 'backfill' ? path.join(D, 'backfill.json') : path.join(D, 'history', name + '.json'));
games = games.filter(g => g.home_win != null);
const outBox = path.join(D, 'history', 'box-' + (cur ? 'ncaam-' + SEASON : name) + '.csv');
const outPl = outBox.replace('box-', 'players-');
// incremental: keep what's already collected, fetch only the rest
const oldBox = name === 'current' && fs.existsSync(outBox) ? fs.readFileSync(outBox, 'utf8').trim().split('\n').slice(1) : [];
const oldPl = name === 'current' && fs.existsSync(outPl) ? fs.readFileSync(outPl, 'utf8').trim().split('\n').slice(1) : [];
const have = new Set(oldBox.map(l => l.split(',')[0]));
if (name === 'current') { const seen = new Set(); games = games.filter(g => !have.has(String(g.game_id)) && !seen.has(String(g.game_id)) && seen.add(String(g.game_id))); }

const STAT = { fg: 'fieldGoalsMade-fieldGoalsAttempted', fg3: 'threePointFieldGoalsMade-threePointFieldGoalsAttempted', ft: 'freeThrowsMade-freeThrowsAttempted',
  oreb: 'offensiveRebounds', dreb: 'defensiveRebounds', ast: 'assists', stl: 'steals', blk: 'blocks', tov: 'totalTurnovers', pf: 'fouls' };
const SIDE = ['fgm', 'fga', 'fg3m', 'fg3a', 'ftm', 'fta', 'oreb', 'dreb', 'ast', 'stl', 'blk', 'tov', 'pf'];
const COLS = ['game_id', 'tipoff_utc', 'home_id', 'away_id', 'neutral', 'conf_game', 'venue_id', 'venue_city', 'venue_state', 'espn_pregame_home',
  ...SIDE.map(s => 'home_' + s), ...SIDE.map(s => 'away_' + s)];

function teamStats(t) {
  const m = {}; (t.statistics || []).forEach(s => { m[s.name] = s.displayValue; });
  const pair = k => String(m[k] || '').split('-').map(Number);
  const [fgm, fga] = pair(STAT.fg), [fg3m, fg3a] = pair(STAT.fg3), [ftm, fta] = pair(STAT.ft);
  const n = k => m[k] == null || m[k] === '' ? null : Number(m[k]);
  return { fgm, fga, fg3m, fg3a, ftm, fta, oreb: n(STAT.oreb), dreb: n(STAT.dreb), ast: n(STAT.ast), stl: n(STAT.stl), blk: n(STAT.blk), tov: n(STAT.tov) ?? n('turnovers'), pf: n(STAT.pf) };
}
const csv = v => v == null || Number.isNaN(v) ? '' : /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);

(async () => {
  const box = [], players = []; let done = 0, fail = 0;
  await E.pool(games, 10, async g => {
    const s = await E.get(E.SITE + P + '/summary?event=' + g.game_id);
    if (!s || !s.boxscore || !s.header) { fail++; return; }
    const comp = s.header.competitions[0], venue = (s.gameInfo && s.gameInfo.venue) || {}, addr = venue.address || {};
    // sides follow the game row's team ids, not espn's home/away flag, which can flip at neutral sites (dec 22, 2026)
    const sideOf = id => String(id) === String(g.home_id) ? 'home' : String(id) === String(g.away_id) ? 'away' : null;
    const side = {}; (s.boxscore.teams || []).forEach(t => { const k = sideOf(t.team.id); if (k) side[k] = teamStats(t); });
    if (!side.home || !side.away) { fail++; return; }
    const espnHome = comp.competitors.find(x => x.homeAway === 'home'), flipped = espnHome && sideOf(espnHome.team.id) === 'away';
    let wp = s.winprobability && s.winprobability.length ? s.winprobability[0].homeWinPercentage : null;
    if (wp != null && flipped) wp = 1 - wp;
    const row = { game_id: g.game_id, tipoff_utc: g.tipoff_utc, home_id: g.home_id, away_id: g.away_id, neutral: comp.neutralSite ? 1 : 0, conf_game: comp.conferenceCompetition ? 1 : 0,
      venue_id: venue.id, venue_city: addr.city, venue_state: addr.state, espn_pregame_home: wp };
    SIDE.forEach(k => { row['home_' + k] = side.home[k]; row['away_' + k] = side.away[k]; });
    box.push(row);
    (s.boxscore.players || []).forEach(t => { const c = comp.competitors.find(x => x.team.id === t.team.id); const st = t.statistics && t.statistics[0]; if (!c || !st) return;
      const iMin = st.labels.indexOf('MIN'), iPts = st.labels.indexOf('PTS');
      (st.athletes || []).forEach(a => { if (!a.athlete) return; players.push([g.game_id, t.team.id, a.athlete.id, a.starter ? 1 : 0, a.didNotPlay ? 1 : 0, a.stats && a.stats[iMin] || '', a.stats && a.stats[iPts] || ''].map(csv).join(',')); }); });
    if (++done % 500 === 0) console.log(done + ' / ' + games.length);
  });
  box.sort((a, b) => a.tipoff_utc.localeCompare(b.tipoff_utc));
  const lines = oldBox.concat(box.map(r => COLS.map(c => csv(r[c])).join(','))), tip = l => (l.match(/\d{4}-\d\d-\d\dT\d\d:\d\dZ/) || [''])[0];
  lines.sort((a, b) => tip(a).localeCompare(tip(b)));
  fs.writeFileSync(outBox, COLS.join(',') + '\n' + lines.join('\n') + '\n');
  fs.writeFileSync(outPl, 'game_id,team_id,athlete_id,starter,dnp,min,pts\n' + oldPl.concat(players).join('\n') + '\n');
  console.log(`wrote ${box.length} games (${fail} failed) and ${players.length} player lines -> ${path.basename(outBox)}`);
})();
