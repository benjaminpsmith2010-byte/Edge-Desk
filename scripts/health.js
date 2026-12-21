// is the live data good enough to test on? used two ways:
//   summary.js puts report() on the V2 tab
//   node scripts/health.js   (last step of each refresh) lists problems, and the workflow opens one github issue
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA = path.join(__dirname, '..', 'data');
const V2_SHA = '884e9b6bfd15d1f28d29948aa421d6ebe5f9a678cb7cc5263981a230af97f136'; // the file frozen dec 20, 2026
const HOURLY_FROM = '2026-12-23';   // first full day of hourly refreshes
const H = 36e5, ms = t => Date.parse(t.length === 17 ? t.replace('Z', ':00Z') : t);
const median = xs => { if (!xs.length) return null; const s = xs.slice().sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// division I = teams with 20+ games last season (non-D-I opponents only show up once or twice)
function divisionOne(lastSeason) {
  const n = new Map();
  for (const r of lastSeason) for (const id of [r.home_id, r.away_id]) n.set(String(id), (n.get(String(id)) || 0) + 1);
  return id => (n.get(String(id)) || 0) >= 20;
}

function report(live, lastSeason, now = Date.now(), modelText = fs.readFileSync(path.join(DATA, 'model-v2.json'))) {
  const d1 = divisionOne(lastSeason), both = r => d1(r.home_id) && d1(r.away_id);
  const L = live.filter(r => r.league === 'ncaam'), fin = L.filter(r => r.home_win != null);
  const noLine = fin.filter(r => r.close_home_ml == null || r.close_away_ml == null);
  const lead = L => median(L.map(r => (ms(r.tipoff_utc) - ms(r.snapshot_utc)) / H));
  const recent = fin.filter(r => ms(r.tipoff_utc) > now - 3 * 24 * H);
  const next = L.filter(r => r.status === 'scheduled' && ms(r.tipoff_utc) > now);
  const out = {
    finished: fin.length, scoreable: fin.length - noLine.length,
    no_line_non_d1: noLine.filter(r => !both(r)).length,
    no_line_blowout: noLine.filter(r => both(r) && Math.abs(r.close_home_spread ?? 0) >= 20).length,
    no_line_other: noLine.filter(r => both(r) && !(Math.abs(r.close_home_spread ?? 0) >= 20)).length,
    lead_hours: lead(recent), lead_games: recent.length,
    late_snapshots: L.filter(r => ms(r.snapshot_utc) >= ms(r.tipoff_utc)).length,
    ungraded: L.filter(r => r.home_win == null && !['canceled', 'postponed'].includes(r.status) && ms(r.tipoff_utc) < now - 36 * H).length,
    upcoming: next.length, upcoming_v2: next.filter(r => r.p_v2_home != null).length,
    model_unchanged: crypto.createHash('sha256').update(modelText).digest('hex') === V2_SHA,
  };
  const P = [];
  if (!out.model_unchanged) P.push('data/model-v2.json is not the file frozen on Dec 20, 2026.');
  if (out.late_snapshots) P.push(`${out.late_snapshots} games have a forecast saved at or after tipoff.`);
  if (out.ungraded) P.push(`${out.ungraded} games are 36+ hours old with no result.`);
  if (out.upcoming >= 5 && out.upcoming_v2 / out.upcoming < 0.9) P.push(`Only ${out.upcoming_v2} of ${out.upcoming} upcoming games have a V2 forecast.`);
  const lost = noLine.filter(r => both(r) && !(Math.abs(r.close_home_spread ?? 0) >= 20) && ms(r.tipoff_utc) > now - 7 * 24 * H);
  if (lost.length > 3) P.push(`${lost.length} Division I games in the last 7 days have no closing moneyline and weren't blowouts: ${lost.slice(0, 5).map(r => r.away + ' at ' + r.home).join('; ')}.`);
  const hourly = recent.filter(r => r.tipoff_utc >= HOURLY_FROM);
  if (hourly.length >= 10 && lead(hourly) > 4) P.push(`Refreshes are running late: the median game was last updated ${lead(hourly).toFixed(1)} hours before tipoff over the last 3 days.`);
  out.problems = P;
  return out;
}

module.exports = { report, divisionOne, median, ms };

if (require.main === module) {
  const read = f => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
  const r = report(read('forecast-log.json'), read('history/ncaam-2026.json'));
  console.log(JSON.stringify(r, null, 1));
  if (process.env.HEALTH_FILE) fs.writeFileSync(process.env.HEALTH_FILE, r.problems.map(p => '- ' + p + '\n').join(''));
}
