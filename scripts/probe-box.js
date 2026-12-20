// one-off: what does ESPN keep for past college basketball games?
const E = require('./espn');
const P = 'basketball/mens-college-basketball';
const keys = o => o && typeof o === 'object' ? Object.keys(o).join(',') : String(o);
(async () => {
  for (const d of ['20240120', '20250215', '20260117', '20261212']) {
    const sb = await E.get(E.SITE + P + '/scoreboard?dates=' + d + '&groups=50&limit=5');
    const ev = sb && sb.events && sb.events[0]; if (!ev) { console.log('PB', d, 'no events'); continue; }
    const s = await E.get(E.SITE + P + '/summary?event=' + ev.id);
    console.log('PB', d, ev.id, ev.name, '| top keys:', keys(s));
    const bt = s.boxscore && s.boxscore.teams; if (bt) console.log('PB  box team stats:', bt[0].statistics.map(x => x.name + '=' + x.displayValue).join(' '));
    const pl = s.boxscore && s.boxscore.players; console.log('PB  players:', pl ? pl.length + ' teams, ' + (pl[0].statistics[0].athletes || []).length + ' athletes, labels ' + pl[0].statistics[0].labels.join('/') : 'none');
    console.log('PB  predictor:', s.predictor ? JSON.stringify(s.predictor).slice(0, 200) : 'none');
    console.log('PB  winprobability:', s.winprobability ? s.winprobability.length + ' points, first ' + JSON.stringify(s.winprobability[0]) : 'none');
    console.log('PB  injuries:', s.injuries ? JSON.stringify(s.injuries).slice(0, 200) : 'none');
    console.log('PB  gameInfo:', s.gameInfo ? JSON.stringify(s.gameInfo).slice(0, 300) : 'none');
    console.log('PB  header comps:', s.header ? keys(s.header.competitions[0]) : 'none');
    console.log('PB  rankings/standings:', keys(s.standings), '| againstTheSpread:', s.againstTheSpread ? 'yes' : 'no', '| odds:', s.odds ? 'yes' : 'no');
    const tm = s.header && s.header.competitions[0].competitors[0];
    console.log('PB  competitor:', tm ? keys(tm) + ' rank=' + (tm.curatedRank && tm.curatedRank.current) + ' record=' + JSON.stringify(tm.record).slice(0, 150) : 'none');
  }
  // team info: venue location
  const t = await E.get(E.SITE + P + '/teams/150');
  console.log('PB team keys:', keys(t && t.team), '| venue:', JSON.stringify(t && t.team && t.team.franchise && t.team.franchise.venue || t && t.team && t.team.venue || {}).slice(0, 300));
  // BPI / power index core endpoint
  const bpi = await E.get(E.CORE + 'basketball/leagues/mens-college-basketball/seasons/2025/powerindex?limit=2');
  console.log('PB powerindex 2025:', bpi ? JSON.stringify(bpi).slice(0, 400) : 'none');
  const pred = await E.get(E.CORE + 'basketball/leagues/mens-college-basketball/events/401703422/competitions/401703422/predictor');
  console.log('PB core predictor sample:', pred ? JSON.stringify(pred).slice(0, 400) : 'none');
})();
