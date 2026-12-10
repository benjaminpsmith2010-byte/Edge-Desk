// small ESPN helpers for the research log (refresh.js and backfill.js both use these)
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/';
const CORE = 'https://sports.core.api.espn.com/v2/sports/';

async function get(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': 'edge-desk (student project)' } });
      if (r.ok) return await r.json();
      if (r.status === 404) return null;
    } catch (e) { /* retry */ }
    await new Promise(res => setTimeout(res, 1000 * (i + 1)));
  }
  return null;
}

const am = v => {
  if (v == null) return null;
  if (typeof v === 'object') v = v.american ?? v.alternateDisplayValue ?? v.value;
  if (v == null) return null;
  const s = String(v).trim().toUpperCase();
  if (s === 'EVEN' || s === 'EV') return '+100';
  const n = parseFloat(s);
  if (!isFinite(n) || Math.abs(n) < 100) return null;
  return (n > 0 ? '+' : '') + Math.round(n);
};
const num = v => { if (v == null) return null; if (typeof v === 'object') v = v.american ?? v.value; const n = parseFloat(String(v).replace(/^[OU]/i, '')); return isFinite(n) ? n : null; };

// pure: one core-api odds item -> { book, open:[away,home], close:[away,home], spread, total }
function parseLines(it) {
  if (!it) return null;
  const a = it.awayTeamOdds || {}, h = it.homeTeamOdds || {};
  const pair = (x, y) => (x && y ? [x, y] : null);
  const open = pair(am(a.open && a.open.moneyLine), am(h.open && h.open.moneyLine));
  const close = pair(am(a.close && a.close.moneyLine), am(h.close && h.close.moneyLine)) || pair(am(a.moneyLine), am(h.moneyLine));
  const spread = num(h.close && h.close.pointSpread) ?? num(it.spread);
  const total = num(it.close && it.close.total) ?? num(it.overUnder);
  if (!open && !close && spread == null && total == null) return null;
  return { book: it.provider && it.provider.name || null, open, close, spread, total };
}
// prefer DraftKings (espn provider 100), then anything with a closing moneyline
function pickItem(items) {
  const good = (items || []).filter(it => it && (it.awayTeamOdds || it.homeTeamOdds));
  return good.find(it => it.provider && String(it.provider.id) === '100' && parseLines(it) && parseLines(it).close)
    || good.find(it => parseLines(it) && parseLines(it).close) || good.find(it => parseLines(it)) || null;
}

async function lines(leaguePath, id) {
  const d = await get(CORE + leaguePath + '/events/' + id + '/competitions/' + id + '/odds');
  if (!d || !d.items) return null;
  const items = [];
  for (const it of d.items) {
    if (it.awayTeamOdds || it.homeTeamOdds || !it.$ref) items.push(it);
    else items.push(await get(it.$ref.replace('http://', 'https://').replace('.espn.pvt', '.espn.com')));
  }
  return parseLines(pickItem(items));
}

// run fn over xs, n at a time (be polite to espn)
async function pool(xs, n, fn) {
  const out = new Array(xs.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => {
    while (i < xs.length) { const k = i++; out[k] = await fn(xs[k], k); }
  }));
  return out;
}

// pure: a scoreboard event -> game summary (scores, ids, status)
function eventInfo(ev) {
  const comp = (ev.competitions || [])[0];
  if (!comp) return null;
  const cs = comp.competitors || [];
  const home = cs.find(c => c.homeAway === 'home'), away = cs.find(c => c.homeAway === 'away');
  if (!home || !away || !home.team || !away.team) return null;
  const st = (comp.status && comp.status.type) || {};
  const status = st.completed ? 'final' : /CANCEL/.test(st.name || '') ? 'canceled' : /POSTPON/.test(st.name || '') ? 'postponed' : null;
  const t = new Date(comp.date || ev.date);
  return { id: String(ev.id), tipoff: t.toISOString().slice(0, 16) + 'Z', status,
    names: [away.team.displayName, home.team.displayName], teamIds: [String(away.team.id), String(home.team.id)],
    neutral: !!comp.neutralSite, conf: comp.conferenceCompetition ?? null,
    away: +away.score, home: +home.score };
}

// scoreboards for a list of yyyymmdd dates -> finished (or canceled) games, with lines if asked
async function finals(sitePath, corePath, qs, dates, withLines = true) {
  const out = [];
  for (const d of dates) {
    const data = await get(SITE + sitePath + '/scoreboard?dates=' + d + (qs || ''));
    for (const ev of (data && data.events) || []) {
      const g = eventInfo(ev);
      if (g && g.status) out.push(g);
    }
  }
  if (withLines) await pool(out.filter(g => g.status === 'final'), 6, async g => { g.lines = await lines(corePath, g.id); });
  return out;
}

module.exports = { get, parseLines, pickItem, lines, pool, eventInfo, finals, SITE, CORE };
