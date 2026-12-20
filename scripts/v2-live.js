// model V2 forecasts for upcoming college basketball games, saved before tipoff.
// runs after refresh.js and boxscores.js current. rows keep updating until tipoff, then freeze
// (the same rule as every other pre-game column). the pre-registered live test counts games from
// Feb 15, 2027; earlier rows are a pilot that checks the pipeline.
//
// writes: p_v2_home, margin_v2_home, p_v2_blend_home (pre-game market + V2), v2_version in the
// forecast log, and every feature value to data/v2-features.csv so each forecast can be audited.

const fs = require('fs');
const path = require('path');
const FLOG = require('./forecast-log.js');
const V2 = require('./v2.js');

const DIR = path.join(__dirname, '..', 'data'), FEAT = path.join(DIR, 'v2-features.csv');
const r4 = x => x == null || !isFinite(x) ? null : Math.round(x * 1e4) / 1e4;
const ok = p => p != null && p > 0 && p < 1;

const now = new Date(process.env.NOW || Date.now());
const log = FLOG.load();
const back = (() => { try { return JSON.parse(fs.readFileSync(FLOG.P.back, 'utf8')); } catch (e) { return []; } })();

// fill the closing blend for finished games that have a V2 forecast (applyLines also does this)
let closed = 0;
for (const r of log) if (r.p_v2_blend_close_home == null && ok(r.p_v2_home) && ok(r.p_market_close_home)) {
  r.p_v2_blend_close_home = r4(FLOG.v2Blend(r.p_market_close_home, r.p_v2_home)); closed++;
}

const upcoming = log.filter(r => r.league === 'ncaam' && r.status === 'scheduled' && new Date(r.tipoff_utc) > now && r.home_id && r.away_id);
if (!upcoming.length) { FLOG.save(log); console.log(`v2: no upcoming games (${closed} closing blends filled)`); process.exit(0); }

const t = Date.now();
const { games_used, rows } = V2.live(upcoming, now, log, back);
const byId = new Map(rows.map(x => [x.game_id, x]));
const stamp = now.toISOString().slice(0, 16) + 'Z', feats = V2.MODEL.features, out = [];
for (const r of upcoming) {
  const x = byId.get(String(r.game_id)); if (!x || !ok(x.p)) continue;
  r.v2_version = V2.MODEL.frozen_on;
  r.p_v2_home = r4(x.p);
  r.margin_v2_home = Math.round(x.margin * 10) / 10;
  r.p_v2_blend_home = ok(r.p_market_home) ? r4(V2.blendV2(r.p_market_home, x.p)) : null;
  out.push([stamp, r.game_id, r.tipoff_utc, games_used, x.gamesMin, ...feats.map(k => r4(x.f[k])), r.p_v2_home, r.margin_v2_home].join(','));
}
FLOG.save(log);
if (!fs.existsSync(FEAT)) fs.writeFileSync(FEAT, ['snapshot_utc', 'game_id', 'tipoff_utc', 'season_games_used', 'min_team_games', ...feats, 'p_v2_home', 'margin_v2_home'].join(',') + '\n');
if (out.length) fs.appendFileSync(FEAT, out.join('\n') + '\n');
console.log(`v2: ${out.length} of ${upcoming.length} upcoming games forecast from ${games_used} finished games this season (${((Date.now() - t) / 1000).toFixed(0)}s); ${closed} closing blends filled`);
