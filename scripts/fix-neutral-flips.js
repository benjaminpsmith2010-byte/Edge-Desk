// one-off repair, Dec 22, 2026. at some neutral-site games espn swapped which team it called home
// between the pre-game slate and the final result, so the log stored the score and the closing line
// the wrong way round for the teams in that row, and boxscores.js stored the box stats the wrong way round.
// the truth used here: each player's points, which espn files under his own team id.
// it only touches games where both teams' player points equal the stored score reversed.
// pre-game columns (snapshots, forecasts, records, V2) are not changed.
// run: node scripts/fix-neutral-flips.js        (prints what it would change)
//      node scripts/fix-neutral-flips.js --write
const fs = require('fs');
const path = require('path');
const FLOG = require('./forecast-log.js');

const D = path.join(__dirname, '..', 'data'), WRITE = process.argv.includes('--write');
function parse(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; } else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const cell = v => v == null ? '' : /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);

// points by game and team, from the player file
const pts = {};
const pl = parse(fs.readFileSync(path.join(D, 'history', 'players-ncaam-2027.csv'), 'utf8'));
const ph = pl[0];
for (const r of pl.slice(1)) {
  const o = Object.fromEntries(ph.map((h, i) => [h, r[i]]));
  if (!o.game_id) continue;
  (pts[o.game_id] = pts[o.game_id] || {})[o.team_id] = ((pts[o.game_id] || {})[o.team_id] || 0) + (Number(o.pts) || 0);
}

const log = FLOG.load(), fixed = [];
for (const r of log) {
  if (r.status !== 'final' || r.home_score == null) continue;
  const t = pts[r.game_id];
  if (!t || t[r.home_id] == null || t[r.away_id] == null) continue;
  if (t[r.home_id] === r.away_score && t[r.away_id] === r.home_score && r.away_score !== r.home_score) {
    const lines = r.close_book == null && r.close_home_ml == null && r.open_home_ml == null ? null : FLOG.flipLines({
      book: r.close_book, open: r.open_home_ml != null ? [r.open_away_ml, r.open_home_ml] : null,
      close: r.close_home_ml != null ? [r.close_away_ml, r.close_home_ml] : null,
      spread: r.close_home_spread == null ? null : Number(r.close_home_spread), total: r.close_total });
    const before = [r.away_score, r.home_score, r.home_win, r.close_home_ml];
    [r.away_score, r.home_score] = [r.home_score, r.away_score];
    r.home_win = r.home_score > r.away_score ? 1 : 0;
    if (lines) FLOG.applyLines(r, lines);
    fixed.push(r.game_id);
    console.log(`${r.game_id} ${r.tipoff_utc.slice(0, 10)} ${r.away} at ${r.home}: score ${before[0]}-${before[1]} -> ${r.away_score}-${r.home_score}, home_win ${before[2]} -> ${r.home_win}, close home ML ${before[3]} -> ${r.close_home_ml}`);
  }
}

// box scores for the same games: swap the home_/away_ stat columns and espn's pre-game home %
const boxFile = path.join(D, 'history', 'box-ncaam-2027.csv');
const bx = parse(fs.readFileSync(boxFile, 'utf8')), bh = bx[0];
let boxFixed = 0;
const out = bx.slice(1).filter(r => r.length > 1).map(r => {
  if (!fixed.includes(r[0])) return r;
  const o = Object.fromEntries(bh.map((h, i) => [h, r[i]]));
  for (const h of bh) if (h.startsWith('home_') && h !== 'home_id') { const a = 'away_' + h.slice(5); [o[h], o[a]] = [o[a], o[h]]; }
  if (o.espn_pregame_home !== '' && o.espn_pregame_home != null) o.espn_pregame_home = String(Math.round((1 - Number(o.espn_pregame_home)) * 1e4) / 1e4);
  boxFixed++;
  return bh.map(h => o[h]);
});
console.log(`${fixed.length} log rows and ${boxFixed} box score rows to fix`);
if (WRITE && fixed.length) {
  FLOG.save(log);
  fs.writeFileSync(boxFile, [bh].concat(out).map(r => r.map(cell).join(',')).join('\n') + '\n');
  console.log('written');
}
