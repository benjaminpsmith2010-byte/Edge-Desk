// collects team box scores, ESPN's own pre-game win probability, venue, and player minutes
// for every finished game in a season file, so richer models can be built from public data.
// run: node scripts/boxscores.js <season name>   e.g. ncaam-2025 (reads data/history/ncaam-2025.json)
//      node scripts/boxscores.js backfill          (this season, reads data/backfill.json)
// writes data/history/box-<name>.csv and data/history/players-<name>.csv

const fs = require('fs');
const path = require('path');
const E = require('./espn');

const P = 'basketball/mens-college-basketball';
const name = process.argv[2];
const src = name === 'backfill' ? path.join(__dirname, '..', 'data', 'backfill.json') : path.join(__dirname, '..', 'data', 'history', name + '.json');
const games = JSON.parse(fs.readFileSync(src, 'utf8')).filter(g => g.home_win != null);
const outBox = path.join(__dirname, '..', 'data', 'history', 'box-' + (name === 'backfill' ? 'ncaam-2027' : name) + '.csv');
const outPl = outBox.replace('box-', 'players-');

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
    const side = {}; (s.boxscore.teams || []).forEach(t => { const c = comp.competitors.find(x => x.team.id === t.team.id); if (c) side[c.homeAway] = teamStats(t); });
    if (!side.home || !side.away) { fail++; return; }
    const wp = s.winprobability && s.winprobability.length ? s.winprobability[0].homeWinPercentage : null;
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
  fs.writeFileSync(outBox, COLS.join(',') + '\n' + box.map(r => COLS.map(c => csv(r[c])).join(',')).join('\n') + '\n');
  fs.writeFileSync(outPl, 'game_id,team_id,athlete_id,starter,dnp,min,pts\n' + players.join('\n') + '\n');
  console.log(`wrote ${box.length} games (${fail} failed) and ${players.length} player lines -> ${path.basename(outBox)}`);
})();
