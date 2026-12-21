const MODEL = Core.MODEL;
const LEAGUES = [["ncaam","Men’s college basketball"],["nfl","NFL"],["nba","NBA"],["wnba","WNBA"],["nhl","NHL"],["epl","Premier League"],["mine","Mine"]];
const ts = t => Date.parse(t.length === 17 ? t.replace("Z", ":00Z") : t);

// ---- state ----
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const KEY = 'edge-desk-v1';
let S = { bank:1000, kelly:0.25, max:3, cap:15, feed:Core.DEFAULT_MARKET_WEIGHT * 100, league:'ncaam', prices:{}, ov:{}, custom:[], log:[], lab:null };
try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s) S = Object.assign(S, s); } catch (e) {}
S.league = 'ncaam';   // every visit opens on men's college basketball
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };
const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
const pct = (p, d = 1) => (p * 100).toFixed(d) + '%';
const money = v => (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString(undefined, { maximumFractionDigits: Math.abs(v) < 100 ? 2 : 0 });
const signed = (p, d = 1) => (p >= 0 ? '+' : '−') + Math.abs(p * 100).toFixed(d) + '%';

let started = {};
var RS = null, RS_LOADING = false, HOV = {}, GEO = {}, HIDE = {}, ZOOM = null;   // research tab data, loaded the first time the tab opens
function events() {
  const all = DATA.events.map(r => ({ id:[r[0], r[1], r[3] || r[2], r[5] || r[4]].join("|"), lg:r[0], t:r[1], names:[r[2], r[4]], ab:[r[3], r[5]],
    feed: r[6] != null ? [r[6], r[7], r[8]].filter(x => x != null).map(x => x / 100) : null,
    neutral: /^neutral/.test(r[9] || ""), site: (r[9] || "").split(":")[1] || "", px: r[10] || null, cons: r[11] || null }));
  const base = all.filter(e => ts(e.t) > Date.now()); started = {}; all.forEach(e => { if (ts(e.t) <= Date.now()) started[e.lg] = (started[e.lg] || 0) + 1; });
  return base.concat(S.custom.map(c => ({ id:c.id, lg:'mine', t:null, names:[c.a, c.b], ab:['', ''], feed:null, neutral:true, custom:true })));
}
// use the price I typed if there is one, otherwise the stored fanduel price
function priceOf(e, i) {
  const raw = ((S.prices[e.id] || [])[i] || "").trim();
  if (raw) return { raw, dec: Core.parseOdds(raw), typed: true };
  const b = e.px && e.px[i]; return b ? { raw: b, dec: Core.parseOdds(b), typed: false } : { raw: "", dec: null, typed: false };
}
const BOOK = (DATA.prices && DATA.prices.book) || "Book";
// only call it value if fair % beats break-even by 2+ pts (anything less is noise)
const MARGIN = 0.02, isValue = (p, dec) => p - 1 / dec >= MARGIN, floorPrice = p => p > MARGIN + 0.01 ? Core.toAmerican(1 / (p - MARGIN)) : '—';
function stakeFor(p, dec) {
  const f = Math.min(S.max / 100, S.kelly * Core.kelly(p, dec));
  return Math.max(0, Math.min(f * S.bank, S.cap));
}
// returns { p:[away, home] or [away, home, draw], ...pieces for the show-the-math box }, null if we have nothing
function fair(e) {
  const three = e.feed && e.feed.length === 3;
  const ov = num(S.ov[e.id], NaN);
  if (!three && ov > 0 && ov < 100) return { p:[ov / 100, 1 - ov / 100], src:'Your number' };
  const R = MODEL[e.lg], T = (DATA.rec[e.lg] || {}); let model = null, mp = null;
  if (R && T[e.ab[0]] && T[e.ab[1]]) {
    const ra = T[e.ab[0]], rh = T[e.ab[1]], edge = e.neutral ? 0 : R.home;
    const sA = Core.strength(ra[0], ra[1], ra[2] || 0, R.prior), sH = Core.strength(rh[0], rh[1], rh[2] || 0, R.prior);
    model = Core.matchup(sH, sA, edge); mp = { ra, rh, sA, sH, edge, prior:R.prior };
  }
  if (three) { const t = e.feed.reduce((a, b) => a + b, 0); return { p:e.feed.map(x => x / t), src:'Market', three:t }; }
  // market % for home = average of feed prob + devigged book prices
  const sigs = [];
  if (e.feed) sigs.push({ k:'ESPN', p:e.feed[1] / (e.feed[0] + e.feed[1]) });
  [[e.px, BOOK], [e.cons, 'Consensus']].forEach(([pr, k]) => { if (pr) { const ds = pr.map(Core.parseOdds); if (ds.every(Boolean)) sigs.push({ k, p:Core.devigShin(ds)[1], pr, ds }); } });
  // market = de-vigged book price(s), shin method, same as the research. espn only when there's no price
  const books = sigs.filter(x => x.k !== 'ESPN');
  const use = books.length ? books : sigs;
  const market = use.length ? use.reduce((a, s) => a + s.p, 0) / use.length : null;
  const base = { model, mp, sigs, feedH:market, n:sigs.length };
  if (market != null && model != null) { const h = Core.blend(market, model, S.feed / 100); return Object.assign(base, { p:[1 - h, h], src:'Market + model' }); }
  if (market != null) return Object.assign(base, { p:[1 - market, market], src:'Market' });
  if (model != null) return Object.assign(base, { p:[1 - model, model], src:'Model only' });
  return null;
}
const SRC_WORDS = { 'Market + model':'market + model', 'Market':'market', 'Model only':'model only', 'Your number':'your %' };
const wide = f => f && f.model != null && f.feedH != null && Math.abs(f.feedH - f.model) > 0.1;
const p1 = p => (p * 100).toFixed(1);
const short = n => n; // full names read better than guessing nicknames

// the number line: dot at the fair chance, tick at break-even, gap colored by verdict
function numberLine(p, be, marks) {
  const at = v => (v * 100).toFixed(2) + '%', lab = v => Math.min(93, Math.max(7, v * 100)).toFixed(2) + '%';
  const ticks = (marks || []).map(m => `<i class="mk" style="left:${at(m)}"></i>`).join('');
  const ends = '<span class="end" style="left:0">0</span><span class="end" style="right:0">100</span>';
  if (be == null) return `<div class="nl">${ticks}<i class="dot" style="left:${at(p)}"></i><span class="lab up" style="left:${lab(p)}">fair ${p1(p)}</span>${ends}</div>`;
  const cls = isValue(p, 1 / be) ? 'good' : p >= be ? 'thin' : 'bad', lo = Math.min(p, be);
  return `<div class="nl ${cls}">${ticks}<i class="gap" style="left:${at(lo)};width:${at(Math.abs(p - be))}"></i><i class="be" style="left:${at(be)}"></i><i class="dot" style="left:${at(p)}"></i>`
    + `<span class="lab up" style="left:${lab(p)}">have ${p1(p)}</span><span class="lab down" style="left:${lab(be)}">need ${p1(be)}</span></div>`;
}
function verdictText(e, i, p, pr) {
  const who = i === 2 ? 'draw' : e.names[i];
  if (!pr.dec) return pr.raw ? 'can’t read that price' : `fair ${Core.toAmerican(1 / p)} · value at ${floorPrice(p)} or better`;
  const be = 1 / pr.dec, gap = (p - be) * 100, src = pr.typed ? '' : `${esc(BOOK)} ${esc(pr.raw)} · `;
  if (isValue(p, pr.dec)) return `${src}+${gap.toFixed(1)} pts → <b class="bet">value</b>`;
  return `${src}${gap >= 0 ? '+' : '−'}${Math.abs(gap).toFixed(1)} pts → <b class="pass">no value</b>`;
}

// "show the math": every number on the card, written out with the real values plugged in
function workHTML(e, f) {
  if (!f) return '<li>No market or record data. Enter your own %.</li>';
  const m = s => `<span class="m">${s}</span>`, A = esc(e.names[0]), H = esc(e.names[1]), out = [];
  if (f.src === 'Your number') out.push(`your number: ${A} ${m(p1(f.p[0]) + '%')}`);
  if (f.three) out.push(`ESPN ${e.feed.map(x => x.toFixed(1)).join(' / ')} (sum ${f.three.toFixed(1)}) → ${m(f.p.map(p1).join(' / '))}`);
  if (f.mp) {
    const { ra, rh, sA, sH, edge, prior } = f.mp, g = r => r[0] + r[1] + (r[2] || 0), w = r => r[0] + 0.5 * (r[2] || 0);
    const rate = r => (w(r) + prior / 2) / (g(r) + prior);
    out.push(`${A} ${ra[0]}–${ra[1]}${ra[2] ? '–' + ra[2] : ''}: ${m(`(${w(ra)} + ${prior / 2}) / (${g(ra)} + ${prior}) = ${rate(ra).toFixed(3)} → s = ${sA.toFixed(3)}`)}`);
    out.push(`${H} ${rh[0]}–${rh[1]}${rh[2] ? '–' + rh[2] : ''}: ${m(`(${w(rh)} + ${prior / 2}) / (${g(rh)} + ${prior}) = ${rate(rh).toFixed(3)} → s = ${sH.toFixed(3)}`)}`);
    out.push(`model: ${m(`1 / (1 + e^−(${sH.toFixed(3)} − ${sA.toFixed(3)} + ${edge})) = ${p1(f.model)}%`)} ${H}`);
  }
  (f.sigs || []).forEach(s => out.push(s.k === 'ESPN' ? `ESPN: ${m(p1(s.p) + '%')} ${H}`
    : `${esc(s.k)} ${m(esc(s.pr[0]) + ' / ' + esc(s.pr[1]))}: ${m(`${p1(1 / s.ds[0])} + ${p1(1 / s.ds[1])} = ${p1(1 / s.ds[0] + 1 / s.ds[1])}%`)}, remove cut → ${m(p1(s.p) + '%')} ${H}`));
  if (f.sigs && f.sigs.length > 1) out.push(`market avg: ${m(p1(f.feedH) + '%')}`);
  if (f.src === 'Market + model') out.push(`blend ${S.feed}/${100 - S.feed} in log-odds: ${m(p1(f.p[1]) + '%')} ${H}, ${m(p1(f.p[0]) + '%')} ${A}`);
  f.p.forEach((p, i) => {
    const pr = priceOf(e, i); if (!pr.dec) return;
    const n = i === 2 ? 'Draw' : esc(e.names[i]), d = pr.dec, ev = Core.ev(p, d);
    let s = `${n} ${esc(pr.raw)}: ${m(`d = ${d.toFixed(3)}, need ${p1(1 / d)}%, EV = ${p.toFixed(3)}×${d.toFixed(3)} − 1 = ${ev >= 0 ? '+' : '−'}${Math.abs(ev * 100).toFixed(1)}¢`)}`;
    out.push(s);
  });
  return out.map(x => `<li>${x}</li>`).join('');
}

// ---- slate ----
function renderLeagues() {
  const evs = events(), has = l => l === "mine" || evs.some(e => e.lg === l);
  if (!has(S.league)) S.league = (LEAGUES.find(l => l[0] !== "mine" && has(l[0])) || ["mine"])[0];
  $('#leagues').innerHTML = LEAGUES.filter(l => has(l[0])).map(l => `<button type="button" data-lg="${l[0]}" aria-pressed="${S.league === l[0]}">${l[1]}<span class="ct">${evs.filter(e => e.lg === l[0]).length}</span></button>`).join('');
  const mine = evs.filter(e => e.lg === S.league), c = { both:0, feed:0, model:0, none:0 };
  mine.forEach(e => { const saved = S.ov[e.id]; delete S.ov[e.id]; const f = fair(e); if (saved != null) S.ov[e.id] = saved;
    c[!f ? "none" : f.src === "Market + model" ? "both" : f.src === "Market" ? "feed" : "model"]++; });
  const parts = [[c.both, "use the market and my record model"], [c.feed, "use the market only"], [c.model, "use the record model only"], [c.none, "have no number yet"]].filter(p => p[0]).map(p => p[0] + " " + p[1]);
  $('#lgnote').textContent = S.league === "mine" ? "" : mine.length + " games" + (c.none ? ", " + c.none + " with no data" : "") + (started[S.league] ? " · " + started[S.league] + " already started" : "");
}
function recText(e, i) {
  const r = (DATA.rec[e.lg] || {})[e.ab[i]];
  const where = e.neutral ? '' : (i ? 'home' : 'away');
  return [r ? r[0] + '–' + r[1] + (r[2] ? '–' + r[2] : '') : '', where].filter(Boolean).join(' · ');
}
function renderSlate() {
  renderLeagues();
  const list = events().filter(e => e.lg === S.league);
  $('#events').innerHTML = list.length ? list.map(e => {
    const three = e.feed && e.feed.length === 3;
    const labels = three ? [e.names[0], e.names[1], 'Draw'] : e.names;
    const when = e.t ? new Date(ts(e.t)).toLocaleString([], { weekday:'short', month:'short', day:'numeric', hour:'numeric', minute:'2-digit' }) : 'Your game';
    return `<article class="game" data-id="${e.id}">
      <div class="g-head"><span class="when">${esc(when)}</span><span class="src" data-src></span>${e.site ? `<span class="small muted">at ${esc(e.site)}, neutral site</span>` : ''}
        ${three ? '' : `<label class="mine" for="ov-${e.id}">your % for ${esc(short(e.names[0]))}<input id="ov-${e.id}" class="ov" inputmode="decimal" value="${esc(S.ov[e.id] || '')}" placeholder="—"></label>`}
        ${e.custom ? `<button type="button" class="ghost" data-del="${e.id}">Remove</button>` : ''}</div>
      ${labels.map((n, i) => `<div class="side" data-i="${i}">
        <div class="nm">${esc(n)}<small>${i < 2 ? esc(recText(e, i)) : ''}</small></div>
        <div data-nl></div>
        <label class="pxw" for="px-${e.id}-${i}">price<input id="px-${e.id}-${i}" class="px" placeholder="${e.px && e.px[i] ? esc(e.px[i]) : '—'}" value="${esc((S.prices[e.id] || [])[i] || '')}"></label>
        <p class="say" data-say></p></div>`).join('')}
      <p class="g-note" data-note hidden></p>
      <details><summary>math</summary><ol class="work" data-work></ol></details></article>`;
  }).join('') : '<div class="panel muted">No games.</div>';
  $$('#events .game').forEach(updateCard); renderPicks();
}
function updateCard(card) {
  const e = events().find(x => x.id === card.dataset.id); if (!e) return;
  const f = fair(e);
  card.querySelector('[data-src]').textContent = f ? SRC_WORDS[f.src] : 'no data';
  card.querySelectorAll('.side').forEach((row, i) => {
    const pr = priceOf(e, i), nl = row.querySelector('[data-nl]'), say = row.querySelector('[data-say]');
    if (!f) { nl.innerHTML = ''; say.textContent = 'enter your own %'; return; }
    const p = f.p[i], marks = i < 2 && f.model != null && f.feedH != null ? [i ? f.feedH : 1 - f.feedH, i ? f.model : 1 - f.model] : [];
    nl.innerHTML = numberLine(p, pr.dec ? 1 / pr.dec : null, marks);
    say.innerHTML = verdictText(e, i, p, pr);
  });
  const note = card.querySelector('[data-note]');
  note.hidden = !wide(f);
  if (wide(f)) note.textContent = `market ${p1(f.feedH)} vs model ${p1(f.model)} for ${e.names[1]}.`;
  const box = card.querySelector('details');
  if (box.open || !box.dataset.done) { card.querySelector('[data-work]').innerHTML = workHTML(e, f); box.dataset.done = box.open ? '' : '1'; }
}
$('#events').addEventListener('toggle', ev => { const c = ev.target.closest && ev.target.closest('.game'); if (c && ev.target.open) updateCard(c); }, true);
$('#leagues').addEventListener('click', ev => { const b = ev.target.closest('button[data-lg]'); if (!b) return; S.league = b.dataset.lg; save(); renderSlate(); });
$('#events').addEventListener('input', ev => {
  const card = ev.target.closest('.game'); if (!card) return; const id = card.dataset.id;
  if (ev.target.classList.contains('ov')) S.ov[id] = ev.target.value;
  if (ev.target.classList.contains('px')) S.prices[id] = [...card.querySelectorAll('.px')].map(x => x.value);
  save(); updateCard(card); renderPicks();
});
$('#events').addEventListener('click', ev => {
  const del = ev.target.closest('[data-del]');
  if (del) { S.custom = S.custom.filter(c => c.id !== del.dataset.del); save(); renderSlate(); }
});
$('#addev').addEventListener('submit', ev => {
  ev.preventDefault(); const a = $('#ae-a').value.trim(), b = $('#ae-b').value.trim(); if (!a || !b) return;
  const id = 'c' + Date.now(); S.custom.push({ id, a, b }); if ($('#ae-p').value.trim()) S.ov[id] = $('#ae-p').value.trim();
  S.league = 'mine'; save(); ev.target.reset(); renderSlate();
});

// ---- where the model and the market disagree most (no stakes, just the comparison) ----
function gaps() {
  const out = [];
  events().forEach(e => {
    const f = fair(e);
    if (e.lg !== 'ncaam' || !f || f.model == null || f.feedH == null || (e.feed && e.feed.length === 3)) return;
    out.push({ e, f, d: f.model - f.feedH });
  });
  return out.sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 3);
}
// ---- old top picks (kept for reference, not shown) ----
function picks() {
  const out = [];
  events().forEach(e => {
    const f = fair(e); if (!f) return; let best = null;
    f.p.forEach((p, i) => {
      const pr = priceOf(e, i), dec = pr.dec, typed = pr.typed;
      if (!dec) return; const edge = Core.ev(p, dec);
      // skip sketchy ones: model-only, big longshots, or model/market way apart
      if (!typed && (f.src === 'Model only' || p < 0.2 || wide(f))) return;
      const gap = p - 1 / dec;
      if (!best || gap > best.gap) best = { e, i, p, dec, edge, gap, typed, f, raw: pr.raw };
    });
    if (best) out.push(best);
  });
  return out.sort((a, b) => b.gap - a.gap).slice(0, 3);
}
// number line for the comparison: dot = model, tick = market, no value colours
function gapLine(m, k) {
  const at = v => (v * 100).toFixed(2) + '%', lab = v => Math.min(93, Math.max(7, v * 100)).toFixed(2) + '%', lo = Math.min(m, k);
  return `<div class="nl"><i class="gap" style="left:${at(lo)};width:${at(Math.abs(m - k))}"></i><i class="be" style="left:${at(k)}"></i><i class="dot" style="left:${at(m)}"></i>`
    + `<span class="lab up" style="left:${lab(m)}">model ${p1(m)}</span><span class="lab down" style="left:${lab(k)}">market ${p1(k)}</span>`
    + '</div>';
}
function renderPicks() {
  { const ev = events().filter(e => e.lg === 'ncaam'), fs = ev.map(fair).filter(Boolean);
    const both = fs.filter(f => f.model != null && f.feedH != null), gap = both.length ? both.reduce((a, f) => a + Math.abs(f.model - f.feedH), 0) / both.length : null;
    const priced = ev.filter(e => priceOf(e, 0).dec && priceOf(e, 1).dec).length;
    const tile = (l, v, sub) => `<div class="tile"><span>${l}</span><b>${v}</b><div class="small muted">${sub}</div></div>`;
    $('#today-strip').innerHTML = tile('Upcoming games', ev.length, 'men’s D-I, next 24 h') + tile('With a price', priced, BOOK + ' moneyline')
      + tile('Model + market', both.length, 'market = price, or ESPN if none') + tile('Avg |model − market|', gap == null ? '—' : (gap * 100).toFixed(1) + ' pts', 'home win probability')
      + tile('Logged', RS ? RS.live_logged : '…', 'frozen at tipoff'); }
  const G = gaps(), lg = k => (LEAGUES.find(l => l[0] === k) || [0, k])[1], pc = p => (p * 100).toFixed(0) + '%';
  $('#picks').innerHTML = G.length ? G.map((g, n) => {
    const e = g.e, when = e.t ? new Date(ts(e.t)).toLocaleString([], { weekday:"short", hour:"numeric", minute:"2-digit" }) : "";
    const side = g.d >= 0 ? e.names[1] : e.names[0], more = Math.abs(g.d * 100).toFixed(0);
    return `<li class="pk"><span class="n">${n + 1}.</span><div>
        <p class="what">${esc(e.names[0])} at ${esc(e.names[1])}</p>
        <p class="ctx">${esc(lg(e.lg))}${when ? ' · ' + esc(when) : ''} · ${esc(e.names[1])}: market ${pc(g.f.feedH)}, model ${pc(g.f.model)} · model likes ${esc(side)} ${more} pts more</p></div>
      ${gapLine(g.f.model, g.f.feedH)}</li>`;
  }).join("") : '<li class="pk"><span class="n"></span><p class="muted">No games with both a market price and a model number yet.</p></li>';
  $('#pk-note').textContent = !G.length ? "" : "Home win probability. Dot: model. Line: market.";
  renderWorked();
}
function renderPicksOld() {
  const P = picks(), lg = k => (LEAGUES.find(l => l[0] === k) || [0, k])[1];
  $('#picks').innerHTML = P.length ? P.map((k, n) => {
    const e = k.e, who = k.i === 2 ? 'the draw' : e.names[k.i], vs = k.i === 2 ? `${e.names[0]} v ${e.names[1]}` : `vs ${e.names[1 - k.i]}`;
    const bet = isValue(k.p, k.dec), amt = bet ? Math.max(1, Math.round(stakeFor(k.p, k.dec))) : 0;
    const when = e.t ? new Date(ts(e.t)).toLocaleString([], { weekday:"short", hour:"numeric", minute:"2-digit" }) : "";
    const gap = (k.gap * 100).toFixed(1);
    return `<li class="pk"><span class="n">${n + 1}.</span><div>
        <p class="what">${esc(who)} ${esc(k.raw)} ${bet ? `<b class="bet">→ ${money(amt)}</b>` : `<span class="muted">→ pass</span>`}</p>
        <p class="ctx">${esc(vs)} · ${esc(lg(e.lg))}${when ? ' · ' + esc(when) : ''} · ${k.gap >= 0 ? '+' : '−'}${Math.abs(gap)} pts${bet ? '' : ' · needs ' + floorPrice(k.p)}</p></div>
      ${numberLine(k.p, 1 / k.dec)}</li>`;
  }).join("") : '<li class="pk"><span class="n"></span><p class="muted">No prices yet.</p></li>';
  const nb = P.filter(k => isValue(k.p, k.dec)).length;
  $('#pk-note').textContent = !P.length ? "" : (nb ? "" : "Nothing clears 2 pts today. ") + BOOK + " prices from this morning, check the live line. Skips long shots under 20% and games where market and model are 10+ pts apart.";
  renderWorked();
}
// the How it works page walks through one real game from today's data
function renderWorked() {
  const box = $('#worked'); if (!box) return;
  const e = events().find(x => { const f = fair(x); return f && f.src === 'Market + model' && priceOf(x, 0).dec && priceOf(x, 1).dec; })
    || events().find(x => fair(x) && priceOf(x, 0).dec);
  if (!e) { box.innerHTML = '<p class="muted">No priced games today.</p>'; return; }
  const when = new Date(ts(e.t)).toLocaleString([], { weekday:'long', hour:'numeric', minute:'2-digit' });
  box.innerHTML = `<h3>${esc(e.names[0])} at ${esc(e.names[1])}</h3><p class="small muted">${esc((LEAGUES.find(l => l[0] === e.lg) || [0, ''])[1])} · ${esc(when)}</p><ol class="work">${workHTML(e, fair(e))}</ol>`;
}
// ---- settings ----
[['#s-feed','feed',0,100]].forEach(([sel, k, lo, hi]) => {
  const el = $(sel); el.value = S[k];
  el.addEventListener('input', () => { const v = num(el.value, NaN); if (!(v >= lo && v <= hi)) return; S[k] = v; save(); $$('#events .game').forEach(updateCard); renderPicks(); renderLab(); });
});

// ---- odds lab ----
const LABDEF = { books:['Book A','Book B','Book C','Book D'], outs:['Favorite','Underdog',''], px:[['-150','-142','-158','-135'],['+130','+122','+138','+128'],['','','','']], example:true };
if (!S.lab) S.lab = JSON.parse(JSON.stringify(LABDEF));
function renderLabTable() {
  const L = S.lab;
  $('#labtbl').innerHTML = `<thead><tr><th>Outcome</th>${L.books.map((b, j) => `<th><input id="lb-${j}" data-book="${j}" value="${esc(b)}" aria-label="Book ${j + 1} name" style="font-family:var(--sans)"></th>`).join('')}</tr></thead>
   <tbody>${L.outs.map((o, i) => `<tr><td><input id="lo-${i}" data-out="${i}" value="${esc(o)}" placeholder="${i === 2 ? 'third outcome (optional)' : 'outcome'}" aria-label="Outcome ${i + 1} name" style="font-family:var(--sans);min-width:130px"></td>${L.books.map((b, j) => `<td><input id="lp-${i}-${j}" data-px="${i},${j}" value="${esc(L.px[i][j])}" aria-label="Price, outcome ${i + 1}, book ${j + 1}" placeholder="—"></td>`).join('')}</tr>`).join('')}</tbody>`;
}
function renderLab() {
  const L = S.lab; $('#labex').style.display = L.example ? '' : 'none';
  const rows = L.px.map((r, i) => i).filter(i => L.px[i].some(v => Core.parseOdds(v)));
  const dec = (i, j) => Core.parseOdds(L.px[i][j]);
  const method = $('#lab-method').value === 'mult' ? Core.devigMultiplicative : Core.devigPower;
  if (rows.length < 2) { $('#labout').innerHTML = '<div class="panel muted">Enter prices for at least two outcomes from one book.</div>'; return; }
  const full = L.books.map((b, j) => j).filter(j => rows.every(i => dec(i, j)));
  const novig = full.map(j => method(rows.map(i => dec(i, j))));
  const cons = rows.map((_, k) => novig.reduce((a, v) => a + v[k], 0) / (novig.length || 1));
  const best = rows.map(i => { let bj = -1, bd = 0; L.books.forEach((b, j) => { const d = dec(i, j); if (d && d > bd) { bd = d; bj = j; } }); return { d:bd, j:bj }; });
  const total = num($('#lab-total').value, 100), arb = best.every(b => b.d) ? Core.arbitrage(best.map(b => b.d), total) : null;
  let html = '';
  if (full.length) {
    html += `<div class="panel tblwrap"><h3>Consensus and best price</h3><table style="margin-top:8px"><thead><tr><th>Outcome</th><th>No-vig chance</th><th>Fair price</th><th>Best price</th><th>At</th><th>Edge at best</th></tr></thead><tbody>
      ${rows.map((i, k) => { const p = cons[k], b = best[k], e = Core.ev(p, b.d);
        return `<tr><td class="txt">${esc(L.outs[i] || 'Outcome ' + (i + 1))}</td><td>${pct(p)}</td><td>${Core.toAmerican(1 / p)}</td><td>${Core.toAmerican(b.d)}</td><td class="txt">${esc(L.books[b.j])}</td>
          <td><span class="pill ${isValue(p, b.d) ? 'good' : e >= 0 ? 'warn' : 'bad'}">${signed(e)}</span></td></tr>`; }).join('')}
      </tbody></table><p class="small muted" style="margin-top:8px">Average of ${full.length} book${full.length > 1 ? 's' : ''}.</p></div>`;
    html += `<div class="panel tblwrap"><h3>Each book’s margin</h3><table style="margin-top:8px"><thead><tr><th>Book</th><th>Hold</th>${rows.map(i => `<th>${esc(L.outs[i] || 'Outcome ' + (i + 1))} no-vig</th>`).join('')}</tr></thead><tbody>
      ${full.map((j, n) => `<tr><td class="txt">${esc(L.books[j])}</td><td>${pct(Core.hold(rows.map(i => dec(i, j))), 2)}</td>${novig[n].map(p => `<td>${pct(p)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  if (arb) html += arb.exists
    ? `<div class="verdict good"><b>Arbitrage found: ${signed(arb.profitPct, 2)} locked in.</b> Split ${money(total)} as ${rows.map((i, k) => `${money(arb.stakes[k])} on ${esc(L.outs[i] || 'outcome ' + (i + 1))} at ${esc(L.books[best[k].j])}`).join(', ')}. Returns ${money(total * (1 + arb.profitPct))} either way. Check both prices are still live.</div>`
    : `<div class="verdict"><b>No arbitrage.</b> Best prices sum to ${pct(arb.sum, 2)}.</div>`;
  $('#labout').innerHTML = html;
}
$('#labtbl').addEventListener('input', ev => {
  const t = ev.target, L = S.lab;
  if (t.dataset.book) L.books[+t.dataset.book] = t.value;
  if (t.dataset.out) L.outs[+t.dataset.out] = t.value;
  if (t.dataset.px) { const [i, j] = t.dataset.px.split(',').map(Number); L.px[i][j] = t.value; L.example = false; }
  save(); renderLab();
});
$('#lab-method').addEventListener('change', renderLab); $('#lab-total').addEventListener('input', renderLab);
$('#lab-clear').addEventListener('click', () => { S.lab.px = S.lab.px.map(r => r.map(() => '')); S.lab.example = false; save(); renderLabTable(); renderLab(); });

// ---- bankroll ----
let lastSim = null;
function css(v) { return getComputedStyle(document.documentElement).getPropertyValue(v).trim(); }
function renderBank() {
  const start = num($('#bk-start').value, 1000), n = Math.min(5000, Math.max(10, Math.round(num($('#bk-n').value, 500))));
  const dec = Core.parseOdds($('#bk-odds').value), pb = num($('#bk-bel').value, NaN) / 100, pt = num($('#bk-true').value, NaN) / 100, k = num($('#bk-k').value, NaN);
  const V = $('#bkverdict');
  if (!dec || !(pb > 0 && pb < 1 && pt > 0 && pt < 1) || !(k >= 0 && k <= 2) || !(start > 0)) { V.className = 'verdict'; V.textContent = 'Check the inputs: a price like -110, win rates between 0 and 100, Kelly multiple between 0 and 2.'; return; }
  const be = 1 / dec, sim = Core.simulate({ start, bets:n, dec, pBelieved:pb, pTrue:pt, kellyMult:k });
  lastSim = { sim, start, n };
  if (sim.frac === 0) { V.className = 'verdict'; V.innerHTML = `<b>No bet.</b> Need ${pct(be)}, you think ${pct(pb)}.`; }
  else { V.className = 'verdict' + (sim.median > start ? ' good' : '');
    V.innerHTML = `Stake ${pct(sim.frac, 2)} per bet → median finish <b>${money(sim.median)}</b>. Break-even ${pct(be)}, real edge ${signed(Core.ev(pt, dec))}${pt < pb ? ', staking as if ' + signed(Core.ev(pb, dec)) : ''}.`; }
  const tile = (l, v, s, c = '') => `<div class="tile"><span>${l}</span><b class="${c}">${v}</b><div class="small muted">${s}</div></div>`;
  $('#bktiles').innerHTML = tile('Median finish', money(sim.median), 'half of runs end above this', sim.median >= start ? 'pos' : 'neg')
    + tile('Bad run (5th pct)', money(sim.p5), '1 run in 20 ends below this') + tile('Good run (95th pct)', money(sim.p95), '1 run in 20 ends above this')
    + tile('Finish in the red', pct(sim.pBelow, 0), 'share of runs below the start', sim.pBelow > 0.5 ? 'neg' : '') + tile('Bankroll halved', pct(sim.pHalved, 0), 'share of runs with a 50% drawdown');
  $('#bktitle').textContent = `Bankroll over ${n.toLocaleString()} bets`;
  drawBank();
}
function drawBank() {
  if (!lastSim) return; const { sim, start, n } = lastSim, c = $('#bkchart'), dpr = window.devicePixelRatio || 1;
  const W = c.clientWidth, H = c.clientHeight; if (!W) return; c.width = W * dpr; c.height = H * dpr;
  const x = c.getContext('2d'); x.scale(dpr, dpr); x.clearRect(0, 0, W, H);
  const m = { l:58, r:64, t:12, b:30 }, ink = css('--ink'), muted = css('--muted'), line = css('--line'), acc = css('--pen');
  const ymax = Math.max(start * 1.1, ...sim.bands[4]) * 1.04, X = i => m.l + (W - m.l - m.r) * sim.marks[i] / n, Y = v => H - m.b - (H - m.t - m.b) * v / ymax;
  x.font = '12px ' + css('--mono'); x.textBaseline = 'middle';
  const step = (() => { const raw = ymax / 4, p = Math.pow(10, Math.floor(Math.log10(raw))); return [1, 2, 5, 10].map(f => f * p).find(s => s >= raw); })();
  for (let v = 0; v <= ymax; v += step) { x.strokeStyle = line; x.lineWidth = 1; x.beginPath(); x.moveTo(m.l, Y(v)); x.lineTo(W - m.r, Y(v)); x.stroke(); x.fillStyle = muted; x.textAlign = 'right'; x.fillText('$' + v.toLocaleString(), m.l - 8, Y(v)); }
  x.textAlign = 'center'; x.textBaseline = 'top'; [0, .25, .5, .75, 1].forEach(f => x.fillText(Math.round(n * f).toLocaleString() + (f === 1 ? ' bets' : ''), m.l + (W - m.l - m.r) * f, H - m.b + 8));
  const band = (lo, hi, alpha) => { x.globalAlpha = alpha; x.fillStyle = acc; x.beginPath(); sim.marks.forEach((_, i) => x[i ? 'lineTo' : 'moveTo'](X(i), Y(sim.bands[hi][i])));
    for (let i = sim.marks.length - 1; i >= 0; i--) x.lineTo(X(i), Y(sim.bands[lo][i])); x.closePath(); x.fill(); x.globalAlpha = 1; };
  band(0, 4, 0.14); band(1, 3, 0.24);
  x.setLineDash([4, 4]); x.strokeStyle = muted; x.beginPath(); x.moveTo(m.l, Y(start)); x.lineTo(W - m.r, Y(start)); x.stroke(); x.setLineDash([]);
  x.strokeStyle = acc; x.lineWidth = 2.5; x.lineJoin = 'round'; x.beginPath(); sim.marks.forEach((_, i) => x[i ? 'lineTo' : 'moveTo'](X(i), Y(sim.bands[2][i]))); x.stroke();
  const L = sim.marks.length - 1; x.fillStyle = acc; x.beginPath(); x.arc(X(L), Y(sim.bands[2][L]), 4, 0, 7); x.fill();
  x.textAlign = 'left'; x.textBaseline = 'middle';
  const labs = [['95th', sim.bands[4][L], muted], ['median', sim.bands[2][L], ink], ['5th', sim.bands[0][L], muted]]; let prev = -99;
  labs.forEach(([t, v, col]) => { let y = Y(v); if (y - prev < 14) y = prev + 14; prev = y; x.fillStyle = col; x.fillText(t, W - m.r + 8, y); });
  const hv = HOV.bkchart;
  if (hv != null) { x.strokeStyle = muted; x.setLineDash([2, 3]); x.beginPath(); x.moveTo(X(hv), m.t); x.lineTo(X(hv), H - m.b); x.stroke(); x.setLineDash([]);
    x.fillStyle = acc; x.beginPath(); x.arc(X(hv), Y(sim.bands[2][hv]), 4.5, 0, 7); x.fill(); }
  GEO.bkchart = { hit: mx => { let bi = 0, bd = 1e9; sim.marks.forEach((_, i) => { const d = Math.abs(X(i) - mx); if (d < bd) { bd = d; bi = i; } }); return bi; },
    tip: i => ({ x: X(i), y: Y(sim.bands[2][i]), html: `<b>After ${sim.marks[i].toLocaleString()} bets</b><span>95th pct</span>${money(sim.bands[4][i])}<span>75th pct</span>${money(sim.bands[3][i])}<span>median</span>${money(sim.bands[2][i])}<span>25th pct</span>${money(sim.bands[1][i])}<span>5th pct</span>${money(sim.bands[0][i])}` }) };
}
$('#v-bankroll').addEventListener('input', renderBank);
window.addEventListener('resize', drawBank);
new MutationObserver(drawBank).observe(document.documentElement, { attributes:true, attributeFilter:['data-theme'] });

// ---- routing ----
const VIEWS = ['slate', 'mission', 'v1', 'v2', 'research', 'bankroll', 'how', 'tools'];
function route() {
  let v = location.hash.slice(1); if (v === 'odds-lab') v = 'tools';
  if (!VIEWS.includes(v)) v = 'slate';
  VIEWS.forEach(n => $('#v-' + (n === 'tools' ? 'odds-lab' : n)).classList.toggle('on', n === v));
  $$('nav.tabs a').forEach(a => a.getAttribute('href') === '#' + v ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (v === 'bankroll') { drawBank(); loadResearch(); }
  if (v === 'research' || v === 'v1') loadResearch();
  if (v === 'v2') loadV2();
}
window.addEventListener('hashchange', route);
{ const p = ts(DATA.pulled), nx = new Date(); nx.setUTCSeconds(0, 0);
  const runs = [[11, 17], [16, 47], [21, 17], [23, 37]].map(([h, mi]) => { const d = new Date(nx); d.setUTCHours(h, mi); if (d <= nx) d.setUTCDate(d.getUTCDate() + 1); return d; }).sort((a, b) => a - b)[0];
  const f = d => d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const stale = Date.now() - p > 36 * 3600e3; if (stale) document.querySelector('.live').style.background = 'var(--warn)';
  $('#st-refresh').textContent = (stale ? 'PIPELINE STALE' : 'PIPELINE OK') + ' · LAST ' + f(new Date(p)).toUpperCase() + ' · NEXT ' + f(runs).toUpperCase(); }
{ const p = ts(DATA.pulled), old = Date.now() - p > 36 * 3600e3;
  $('#pulled').textContent = "Data pulled " + new Date(p).toLocaleString([], { weekday:"short", month:"short", day:"numeric", hour:"numeric", minute:"2-digit" }) + "." + (old ? " That is more than a day old, so prices and records may have moved." : ""); }
if (DATA.prices) $('#pxsrc').textContent = "Stored " + BOOK + " prices: " + ["ncaam","nfl","nba","wnba","nhl","epl"].filter(k => DATA.prices[k]).map(k => (LEAGUES.find(l => l[0] === k) || [0, k])[1] + " from " + DATA.prices[k]).join("; ") + ".";
setInterval(() => { if (!document.activeElement || !document.activeElement.closest("#events")) renderSlate(); }, 5 * 60e3);
$('#bk-start').value = S.bank;
renderSlate(); renderLabTable(); renderLab(); renderBank(); route(); loadResearch();

// ---- headline numbers for the top panel ----
fetch('data/research-summary.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(d => {
  if (!d) return; const T = d.total, f3 = x => x.toFixed(3);
  if ($('#ms-n')) $('#ms-n').textContent = T.games.toLocaleString();
  $('#rq-result').innerHTML = `n = ${T.games.toLocaleString()} games · Brier: market <b>${f3(T.market)}</b> · model <b>${f3(T.model)}</b> · blend <b>${f3(T.blend)}</b>`;
}).catch(() => {});

// ---- research data tab (men's college basketball). reads data/research-summary.json ----
function loadResearch() {
  if (RS) { drawCal(); drawWeek(); drawGap(); drawBT(); return; }
  if (RS_LOADING) return; RS_LOADING = true;
  fetch('data/research-summary.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(d => {
    RS = d; RS_LOADING = false; renderPicks();
    if (!d) { $('#rs-tiles').innerHTML = '<div class="panel muted">Research data not built yet.</div>'; return; }
    renderResearch();
  }).catch(() => { RS_LOADING = false; $('#rs-tiles').innerHTML = '<div class="panel muted">Couldn’t load the research data.</div>'; });
}
function renderResearch() {
  const d = RS, T = d.total, f3 = x => x == null ? '—' : x.toFixed(3);
  const tile = (l, v, s, c = '') => `<div class="tile"><span>${l}</span><b class="${c}">${v}</b><div class="small muted">${s}</div></div>`;
  const dB = T.blend - T.market, skill = 1 - T.market / 0.25, mskill = 1 - T.model / 0.25;
  $('#rs-tiles').innerHTML = tile('Games (n)', T.games.toLocaleString(), d.seasons.length + ' seasons · D-I')
    + tile('Brier · market', f3(T.market), 'skill ' + (skill * 100).toFixed(1) + '% vs coin flip', 'pos')
    + tile('Brier · model V1', f3(T.model), 'skill ' + (mskill * 100).toFixed(1) + '% vs coin flip')
    + tile('Brier · blend', f3(T.blend), Math.round(Core.DEFAULT_MARKET_WEIGHT * 100) + '/' + Math.round((1 - Core.DEFAULT_MARKET_WEIGHT) * 100) + ' log-odds')
    + tile('Δ blend − market', (dB >= 0 ? '+' : '−') + Math.abs(dB).toFixed(4), T.blend_vs_market ? '95% CI ' + ci(T.blend_vs_market, true) : '', dB >= 0 ? 'neg' : 'pos')
    + tile('Live log', d.live_logged.toLocaleString(), d.v2_live && d.v2_live.logged ? 'V2 live · ' + d.v2_live.logged.toLocaleString() + ' forecasts' : 'pre-game forecasts');
  $('#rs-spec').innerHTML = [['Source', 'ESPN scoreboard + odds API'], ['Market', 'closing moneyline'], ['De-vig', 'Shin (1993)'], ['Model', 'record, k=10, h=0.40'], ['Blend', 'w = ' + Core.DEFAULT_MARKET_WEIGHT + ', log-odds'], ['Metric', 'Brier score']]
    .map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
  $('#rs-ncount').textContent = d.tonight.length + ' pending';
  $('#rs-seasons').innerHTML = `<thead><tr><th>Season</th><th>n</th><th>Mkt</th><th>V1</th><th>Blend</th><th>Δ blend ±95%</th></tr></thead><tbody>${d.seasons.map(s => { const c = s.blend_vs_market;
    return `<tr><td class="txt">${esc(s.label)}</td><td>${s.games.toLocaleString()}</td><td>${f3(s.market)}</td><td>${f3(s.model)}</td><td>${f3(s.blend)}</td><td class="${c && c.lo > 0 ? 'neg' : c && c.hi < 0 ? 'pos' : 'muted'}">${c ? ci(c) : '—'}</td></tr>`; }).join('')}</tbody>`;
  $('#rs-quality').innerHTML = `<thead><tr><th>Season</th><th>Final</th><th>No line</th><th>Excluded</th><th>Usable</th><th>Coverage</th><th>Main book</th></tr></thead><tbody>${d.seasons.map(s => { const q = s.quality; if (!q) return '';
    return `<tr><td class="txt">${esc(s.label)}</td><td>${q.final.toLocaleString()}</td><td>${q.no_line.toLocaleString()}</td><td>${(q.bad_odds + q.not_a_book).toLocaleString()}</td><td>${q.usable.toLocaleString()}</td><td>${(q.usable / q.final * 100).toFixed(0)}%</td><td class="txt">${q.books[0] ? esc(q.books[0].book) + ' ' + Math.round(q.books[0].n / q.usable * 100) + '%' : '—'}</td></tr>`; }).join('')}</tbody>`;
  const p0 = x => x == null ? '<span class="muted">—</span>' : Math.round(x * 100) + '%';
  const when = t => new Date(ts(t)).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  $('#rs-tonight').innerHTML = d.tonight.length ? `<thead><tr><th>Tipoff</th><th>Game</th><th>Mkt</th><th>ESPN</th><th>V1</th><th>V2</th><th>Blend</th></tr></thead><tbody>${d.tonight.map(g =>
    `<tr><td>${when(g.t)}</td><td class="txt">${esc(g.away)} at ${esc(g.home)}</td><td>${g.market == null ? '<span class="muted">—</span>' : p0(g.market)}</td><td>${p0(g.espn)}</td><td>${p0(g.model)}</td><td>${p0(g.v2)}</td><td>${p0(g.v2 != null ? g.v2blend : g.blend)}</td></tr>`).join('')}</tbody>`
    : '<tbody><tr><td class="txt muted">No upcoming games logged right now.</td></tr></tbody>';
  $('#rs-latest').innerHTML = `<thead><tr><th>Date</th><th>Game</th><th>Final</th><th>Mkt</th><th>V1</th><th>Closer</th></tr></thead><tbody>${d.latest.map(g => {
    const em = Math.abs(g.market - g.home_win), ed = Math.abs(g.model - g.home_win);
    return `<tr><td>${new Date(ts(g.t)).toLocaleDateString([], { month: 'short', day: 'numeric' })}</td><td class="txt">${esc(g.away)} at ${esc(g.home)}</td><td>${esc(g.score)}</td><td>${p0(g.market)}</td><td>${p0(g.model)}</td><td class="${ed < em ? 'pos' : 'muted'}">${ed < em ? 'V1' : 'mkt'}</td></tr>`; }).join('')}</tbody>`;
  $('#rs-built').textContent = 'Updated ' + new Date(ts(d.built_utc)).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + '. Market probabilities: closing moneyline, Shin de-vig.';
  if (d.flb) $('#rs-flb').innerHTML = `<thead><tr><th>Method</th><th>n</th><th>Implied</th><th>Observed</th><th>Diff.</th><th>z</th></tr></thead><tbody>${d.flb.map(f => {
    const g = (f.won - f.expected) * 100, sig = Math.abs(f.z) >= 1.96;
    return `<tr><td>${esc(f.method)}</td><td>${f.n.toLocaleString()}</td><td>${(f.expected * 100).toFixed(1)}%</td><td>${(f.won * 100).toFixed(1)}%</td><td class="${sig ? (g > 0 ? 'pos' : 'neg') : ''}">${g >= 0 ? '+' : '−'}${Math.abs(g).toFixed(1)} pts</td><td class="${sig ? 'pos' : 'muted'}">${f.z.toFixed(2)}${sig ? '*' : ''}</td></tr>`; }).join('')}</tbody>`;
  if (d.open_close) { const o = d.open_close, bar = v => `<span class="bar" style="width:${Math.round((v - 0.15) / 0.06 * 100)}%"></span>`;
    $('#rs-ocn').textContent = 'n = ' + o.games.toLocaleString();
    $('#rs-oc').innerHTML = `<thead><tr><th>Forecast</th><th>Brier</th><th></th></tr></thead><tbody>${[['Opening line', o.open], ['Closing line', o.close], ['Blend · opening + V1', o.blend_open], ['Blend · closing + V1', o.blend_close], ['Model V1', o.model]]
      .map(([k, v]) => `<tr><td class="txt">${k}</td><td>${v.toFixed(4)}</td><td class="barc">${bar(v)}</td></tr>`).join('')}<tr><td class="txt muted">Lines that moved 3+ pts</td><td>${o.moved_3pts.toLocaleString()}</td><td></td></tr></tbody>`; }
  if (d.decomposition) { const D = d.decomposition, f5 = v => v.toFixed(4);
    $('#rs-murphy').innerHTML = `<thead><tr><th>Forecast</th><th>Brier</th><th>Reliability</th><th>Resolution</th><th>Uncertainty</th></tr></thead><tbody>${[['Market', D.market], ['Model V1', D.model], ['Blend', D.blend]].map(([k, v]) =>
      `<tr><td class="txt">${k}</td><td>${f5(v.brier)}</td><td>${f5(v.reliability)}</td><td>${f5(v.resolution)}</td><td class="muted">${f5(v.uncertainty)}</td></tr>`).join('')}</tbody>`; }
  if (d.by_book) $('#rs-books').innerHTML = `<thead><tr><th>Book</th><th>Games</th><th>Seasons</th><th>Margin</th><th>Brier</th><th>90%+ gap</th><th>Shin z</th></tr></thead><tbody>${d.by_book.map(b =>
    `<tr><td class="txt">${esc(b.book)}</td><td>${b.games.toLocaleString()}</td><td class="txt small">${b.seasons.map(x => x.replace(' (to date)', '')).join(', ')}</td><td>${(b.hold * 100).toFixed(1)}%</td><td>${b.market.toFixed(3)}</td><td>${b.fav90_gap == null ? '—' : (b.fav90_gap >= 0 ? '+' : '−') + Math.abs(b.fav90_gap * 100).toFixed(1) + ' pts'}</td><td>${(b.z * 100).toFixed(2)}%</td></tr>`).join('')}</tbody>`;
  if (d.shin_z) $('#rs-z').innerHTML = `<thead><tr><th>Season</th><th>Games</th><th>Avg margin</th><th>Avg Shin z</th></tr></thead><tbody>${d.shin_z.map(z =>
    `<tr><td class="txt">${esc(z.label)}</td><td>${z.games.toLocaleString()}</td><td>${(z.hold * 100).toFixed(2)}%</td><td>${(z.z * 100).toFixed(2)}%</td></tr>`).join('')}</tbody>`;
  renderBT();
  drawCal(); drawWeek(); drawGap();
}
// calibration: does a team the market makes an X% favourite really win X% of the time?
function drawCal() {
  if (!RS) return;
  const method = $('#rs-method').value, B = RS.calibration[method] || [], hv = HOV['rs-cal'];
  const c = $('#rs-cal'), dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight; if (!W) return;
  c.width = W * dpr; c.height = H * dpr; const x = c.getContext('2d'); x.scale(dpr, dpr); x.clearRect(0, 0, W, H);
  const m = { l: 52, r: 16, t: 12, b: 34 }, muted = css('--muted'), line = css('--line'), pen = css('--pen');
  const X = p => m.l + (W - m.l - m.r) * (p - 0.5) / 0.5, Y = p => H - m.b - (H - m.t - m.b) * (p - 0.5) / 0.5;
  x.font = '11px ' + css('--mono'); x.fillStyle = muted;
  [0.5, 0.6, 0.7, 0.8, 0.9, 1].forEach(v => {
    x.strokeStyle = line; x.lineWidth = 1; x.beginPath(); x.moveTo(m.l, Y(v)); x.lineTo(W - m.r, Y(v)); x.stroke();
    x.textAlign = 'right'; x.textBaseline = 'middle'; x.fillText(Math.round(v * 100) + '%', m.l - 8, Y(v));
    x.textAlign = 'center'; x.textBaseline = 'top'; x.fillText(Math.round(v * 100) + '%', X(v), H - m.b + 8);
  });
  x.setLineDash([4, 4]); x.strokeStyle = muted; x.beginPath(); x.moveTo(X(0.5), Y(0.5)); x.lineTo(X(1), Y(1)); x.stroke(); x.setLineDash([]);
  if (hv != null && B[hv]) { const b = B[hv]; x.fillStyle = css('--pen-soft'); x.fillRect(X(b.lo), m.t, X(b.hi) - X(b.lo), H - m.t - m.b);
    x.strokeStyle = muted; x.setLineDash([2, 3]); x.beginPath(); x.moveTo(X(b.expected), Y(0.5)); x.lineTo(X(b.expected), Y(b.won)); x.lineTo(m.l, Y(b.won)); x.stroke(); x.setLineDash([]); }
  x.strokeStyle = pen; x.lineWidth = 2; x.lineJoin = 'round'; x.beginPath(); B.forEach((b, i) => x[i ? 'lineTo' : 'moveTo'](X(b.expected), Y(b.won))); x.stroke();
  const maxN = Math.max(...B.map(b => b.n)), rad = b => 3 + 6 * Math.sqrt(b.n / maxN);
  B.forEach((b, i) => { x.fillStyle = pen; x.beginPath(); x.arc(X(b.expected), Y(b.won), rad(b) + (i === hv ? 2 : 0), 0, 7); x.fill();
    if (i === hv) { x.strokeStyle = css('--card'); x.lineWidth = 2; x.stroke(); } });
  x.fillStyle = muted; x.textAlign = 'left'; x.textBaseline = 'top'; x.fillText('y = x', X(0.9), Y(0.86)); x.textAlign = 'right'; x.textBaseline = 'bottom'; x.fillText('implied →', W - m.r, H - m.b - 4); x.textAlign = 'left'; x.textBaseline = 'top'; x.fillText('↑ observed', m.l + 6, m.t);
  GEO['rs-cal'] = { hit: (mx) => { let bi = null, bd = 1e9; B.forEach((b, i) => { const d = Math.abs(X(b.expected) - mx); if (d < bd) { bd = d; bi = i; } }); return bi; },
    tip: i => { const b = B[i], g = (b.won - b.expected) * 100; return { x: X(b.expected), y: Y(b.won),
      html: `<b>${Math.round(b.lo * 100)}–${Math.round(b.hi * 100)}% favorites</b><span>n</span>${b.n.toLocaleString()}<span>implied</span>${(b.expected * 100).toFixed(1)}%<span>observed</span>${(b.won * 100).toFixed(1)}%<span>diff.</span><em class="${g >= 0 ? 'pos' : 'neg'}">${g >= 0 ? '+' : '−'}${Math.abs(g).toFixed(1)} pts</em>` }; } };
  $('#rs-caltbl').innerHTML = `<thead><tr><th>Implied</th><th>n</th><th>Mean implied</th><th>Observed</th><th>Diff.</th></tr></thead><tbody>${B.map((b, i) => {
    const gap = (b.won - b.expected) * 100;
    return `<tr data-i="${i}" class="${i === hv ? 'hl' : ''}"><td>${Math.round(b.lo * 100)}–${Math.round(b.hi * 100)}%</td><td>${b.n.toLocaleString()}</td><td>${(b.expected * 100).toFixed(1)}%</td><td>${(b.won * 100).toFixed(1)}%</td><td class="${Math.abs(gap) >= 1.5 ? (gap > 0 ? 'pos' : 'neg') : ''}">${gap >= 0 ? '+' : '−'}${Math.abs(gap).toFixed(1)} pts</td></tr>`; }).join('')}</tbody>`;
}
$('#rs-method').addEventListener('change', drawCal);
window.addEventListener('resize', () => { drawCal(); drawWeek(); drawGap(); drawBT(); drawV2(); });
// hovering a calibration table row lights up the chart point
$('#rs-caltbl').addEventListener('pointerover', ev => { const tr = ev.target.closest('tr[data-i]'); if (!tr) return; HOV['rs-cal'] = +tr.dataset.i; drawCal(); showTip('rs-cal', +tr.dataset.i); });
$('#rs-caltbl').addEventListener('pointerleave', () => { HOV['rs-cal'] = null; drawCal(); hideTip('rs-cal'); });

// shared chart frame: returns drawing helpers for a canvas with y gridlines
function frame(id, ymin, ymax, ticks, fmt, ml = 46) {
  const c = $(id), dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight; if (!W) return null;
  c.width = W * dpr; c.height = H * dpr; const x = c.getContext('2d'); x.scale(dpr, dpr); x.clearRect(0, 0, W, H);
  const m = { l: ml, r: 10, t: 8, b: 26 }, Y = v => H - m.b - (H - m.t - m.b) * (v - ymin) / (ymax - ymin);
  x.font = '10.5px ' + css('--mono');
  ticks.forEach(v => { x.strokeStyle = css('--line'); x.lineWidth = 1; x.beginPath(); x.moveTo(m.l, Y(v)); x.lineTo(W - m.r, Y(v)); x.stroke();
    x.fillStyle = css('--muted'); x.textAlign = 'right'; x.textBaseline = 'middle'; x.fillText(fmt(v), m.l - 6, Y(v)); });
  return { x, W, H, m, Y };
}
const SERIES = [['model', '--warn'], ['blend', '--good'], ['market', '--pen']];
const f4 = v => v == null ? '—' : v.toFixed(3);
function ci(c, bare) { const f = v => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(4); return bare ? `[${f(c.lo)}, ${f(c.hi)}]` : `${f(c.diff)} ±${((c.hi - c.lo) / 2).toFixed(4)}`; }
function drawWeek() {
  if (!RS || !RS.weekly) return;
  const D = ZOOM ? RS.weekly.filter(w => w.season === ZOOM) : RS.weekly, hv = HOV['rs-week'];
  const F = frame('#rs-week', 0.06, 0.29, [0.10, 0.15, 0.20, 0.25], v => v.toFixed(2)); if (!F) return;
  const { x, W, H, m, Y } = F, X = i => m.l + (W - m.l - m.r) * (D.length > 1 ? i / (D.length - 1) : 0.5);
  const seasons = []; let start = 0;
  D.forEach((w, i) => { if (i === D.length - 1 || D[i + 1].season !== w.season) { seasons.push({ s: w.season, a: start, b: i }); start = i + 1; } });
  seasons.forEach((g, k) => {
    if (k > 0) { x.strokeStyle = css('--rule'); x.setLineDash([2, 3]); x.beginPath(); x.moveTo(X(g.a) - 3, m.t); x.lineTo(X(g.a) - 3, H - m.b); x.stroke(); x.setLineDash([]); }
    x.fillStyle = css('--muted'); x.textAlign = 'center'; x.textBaseline = 'top'; if (!ZOOM) x.fillText(g.s.replace(' (to date)', ''), (X(g.a) + X(g.b)) / 2, H - m.b + 8); });
  if (ZOOM) D.forEach((w, i) => { if (i % 3 === 0) { x.fillStyle = css('--muted'); x.textAlign = 'center'; x.textBaseline = 'top'; x.fillText(w.week.slice(5).replace('-', '/'), X(i), H - m.b + 8); } });
  x.setLineDash([4, 4]); x.strokeStyle = css('--muted'); x.beginPath(); x.moveTo(m.l, Y(0.25)); x.lineTo(W - m.r, Y(0.25)); x.stroke(); x.setLineDash([]);
  x.fillStyle = css('--muted'); x.textAlign = 'right'; x.textBaseline = 'bottom'; x.fillText('coin flip', W - m.r, Y(0.25) - 2);
  if (hv != null && D[hv]) { x.strokeStyle = css('--muted'); x.setLineDash([2, 3]); x.beginPath(); x.moveTo(X(hv), m.t); x.lineTo(X(hv), H - m.b); x.stroke(); x.setLineDash([]); }
  SERIES.forEach(([k, v]) => {
    if (HIDE[k] || D[0][k] == null) return; const col = css(v);
    x.strokeStyle = col; x.lineWidth = ZOOM ? 2.2 : 1.8; x.lineJoin = 'round'; x.beginPath();
    D.forEach((w, i) => { const brk = i > 0 && D[i - 1].season !== w.season; x[i === 0 || brk ? 'moveTo' : 'lineTo'](X(i), Y(w[k])); }); x.stroke();
    D.forEach((w, i) => { x.fillStyle = col; x.beginPath(); x.arc(X(i), Y(w[k]), i === hv ? 4.5 : ZOOM ? 2.6 : 1.8, 0, 7); x.fill(); });
  });
  $('#rs-zoom').textContent = ZOOM ? '← ' + ZOOM.replace(' (to date)', '') + ' · all seasons' : 'click a season to zoom';
  GEO['rs-week'] = { hit: mx => Math.max(0, Math.min(D.length - 1, Math.round((mx - m.l) / ((W - m.l - m.r) / Math.max(1, D.length - 1))))),
    tip: i => { const w = D[i]; const yv = Math.min(...SERIES.filter(([k]) => !HIDE[k]).map(([k]) => Y(w[k])));
      return { x: X(i), y: isFinite(yv) ? yv : m.t, html: `<b>Week of ${new Date(w.week + 'T12:00Z').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}</b><span>season</span>${esc(w.season)}<span>games</span>${w.n}`
        + SERIES.slice().reverse().filter(([k]) => !HIDE[k]).map(([k, v]) => `<span><i class="sw" style="background:var(${v})"></i>${k}</span>${f4(w[k])}`).join('') }; },
    click: i => { ZOOM = ZOOM ? null : D[i].season; HOV['rs-week'] = null; hideTip('rs-week'); drawWeek(); } };
}
function drawGap() {
  if (!RS || !RS.by_gap) return; const B = RS.by_gap, hv = HOV['rs-gap'];
  const F = frame('#rs-gap', 0, 0.25, [0, 0.05, 0.10, 0.15, 0.20, 0.25], v => v.toFixed(2)); if (!F) return;
  const { x, W, H, m, Y } = F, slot = (W - m.l - m.r) / B.length, bw = Math.min(18, slot / 4.2);
  const show = SERIES.slice().reverse().filter(([k]) => !HIDE[k]);
  B.forEach((b, i) => {
    const cx = m.l + slot * (i + 0.5);
    if (i === hv) { x.fillStyle = css('--sunk'); x.fillRect(m.l + slot * i + 2, m.t, slot - 4, H - m.t - m.b); }
    show.forEach(([k, v], j) => { if (b[k] == null) return; x.fillStyle = css(v); x.globalAlpha = hv == null || i === hv ? 0.92 : 0.45;
      x.fillRect(cx + (j - (show.length - 1) / 2) * (bw + 2) - bw / 2, Y(b[k]), bw, Y(0) - Y(b[k])); x.globalAlpha = 1; });
    x.fillStyle = css('--muted'); x.textAlign = 'center'; x.textBaseline = 'top';
    x.fillText(Math.round(b.lo * 100) + (b.hi ? '–' + Math.round(b.hi * 100) : '+') + ' pts', cx, H - m.b + 6);
    x.fillText('n=' + b.n.toLocaleString(), cx, m.t);
  });
  GEO['rs-gap'] = { hit: mx => { const i = Math.floor((mx - m.l) / slot); return i >= 0 && i < B.length ? i : null; },
    tip: i => { const b = B[i], best = show.reduce((a, [k]) => b[k] < b[a] ? k : a, show[0] ? show[0][0] : 'market');
      return { x: m.l + slot * (i + 0.5), y: Y(Math.max(...show.map(([k]) => b[k]))), html: `<b>Model–market gap ${Math.round(b.lo * 100)}${b.hi ? '–' + Math.round(b.hi * 100) : '+'} pts</b><span>games</span>${b.n.toLocaleString()}`
        + show.map(([k, v]) => `<span><i class="sw" style="background:var(${v})"></i>${k}</span>${k === best ? '<em class="pos">' + f4(b[k]) + '</em>' : f4(b[k])}`).join('') }; } };
}

// ---- chart interaction: hover / tap for values, click legend to hide a series ----
function tipEl(id) { const c = document.getElementById(id), p = c.parentElement; let t = p.querySelector('.ctip');
  if (!t) { t = document.createElement('div'); t.className = 'ctip'; t.setAttribute('role', 'status'); p.appendChild(t); } return { c, p, t }; }
function showTip(id, i) {
  const G = GEO[id]; if (!G || i == null) return hideTip(id); const r = G.tip(i); if (!r) return hideTip(id);
  const { c, p, t } = tipEl(id); t.innerHTML = r.html; t.style.display = 'grid';
  const cr = c.getBoundingClientRect(), pr = p.getBoundingClientRect(), px = cr.left - pr.left + r.x, py = cr.top - pr.top + r.y;
  const w = t.offsetWidth, h = t.offsetHeight; let left = px + 14; if (left + w > p.clientWidth - 6) left = px - w - 14; if (left < 6) left = 6;
  t.style.left = left + 'px'; t.style.top = Math.max(6, py - h / 2) + 'px';
}
function hideTip(id) { const t = document.getElementById(id).parentElement.querySelector('.ctip'); if (t) t.style.display = 'none'; }
function interactive(id, redraw) {
  const c = document.getElementById(id); if (!c || c.dataset.ix) return; c.dataset.ix = 1;
  const at = ev => { const r = c.getBoundingClientRect(); return ev.clientX - r.left; };
  const move = ev => { const G = GEO[id]; if (!G) return; const i = G.hit(at(ev)); if (i !== HOV[id]) { HOV[id] = i; redraw(); } showTip(id, i); c.style.cursor = G.click ? 'zoom-in' : 'crosshair'; };
  c.addEventListener('pointermove', move);
  c.addEventListener('pointerdown', ev => { move(ev); const G = GEO[id]; if (G && G.click && HOV[id] != null) G.click(HOV[id]); });
  c.addEventListener('pointerleave', () => { HOV[id] = null; redraw(); hideTip(id); });
}
interactive('bkchart', () => drawBank()); interactive('rs-week', () => drawWeek()); interactive('rs-cal', () => drawCal()); interactive('rs-gap', () => drawGap());
$('#rs-zoom').addEventListener('click', () => { if (ZOOM) { ZOOM = null; drawWeek(); } });
$$('.lgb[data-s]').forEach(b => b.addEventListener('click', () => {
  const k = b.dataset.s; HIDE[k] = !HIDE[k];
  if (SERIES.every(([s]) => HIDE[s])) HIDE[k] = false;   // keep at least one series on
  $$('.lgb[data-s="' + k + '"]').forEach(x => x.setAttribute('aria-pressed', String(!HIDE[k])));
  drawWeek(); drawGap();
}));



// ---- model V2 tab: training seasons (data/v2-training.json, built by the research repo) + live log ----
var V2T = null, V2L = null, V2D = null, V2_LOADING = false, V2HIDE = {};
const V2S = [['v2', '--warn'], ['blend', '--good'], ['market', '--pen']];
const FEAT_NAME = { elo: 'Elo rating gap', eff: 'adjusted efficiency margin', home: 'home court', conf: 'conference game', efg: 'effective FG% gap', tov: 'turnover rate gap',
  oreb: 'offensive rebound gap', ftr: 'free-throw rate gap', form: 'recent form', rest: 'rest days', b2b: 'back-to-back', travel: 'travel distance', missing: 'minutes missing', rec: 'record', early: 'early season × Elo' };
function loadV2() {
  if (V2T && V2L) { renderV2(); return; }
  if (V2_LOADING) return; V2_LOADING = true;
  const j = f => fetch(f, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
  Promise.all([j('data/v2-training.json'), RS ? Promise.resolve(RS) : j('data/research-summary.json')]).then(([t, d]) => {
    V2_LOADING = false; V2T = t; V2D = d; V2L = d && d.v2_live || { logged: 0, scored: 0, pilot: { n: 0 }, test: { n: 0 }, path: [], recent: [] }; renderV2(); });
}
const dlt = g => g ? { d: -g.diff, lo: -g.hi, hi: -g.lo } : null;   // shown as blend − market (negative = blend better), like V1
const sg = (v, k = 4) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(k);
const dcls = x => x && x.hi < 0 ? 'pos' : x && x.lo > 0 ? 'neg' : 'muted';
function renderReady() {
  const h = V2D && V2D.health, l = V2D && V2D.late_season_lines, M = V2D && V2D.line_moves;
  if (h) {
    const row = (k, v, ok) => `<tr><td class="txt">${k}</td><td class="${ok == null ? '' : ok ? 'pos' : 'neg'}">${v}</td></tr>`;
    $('#v2-ready-s').textContent = h.problems.length ? h.problems.length + ' to fix' : 'all checks pass';
    $('#v2-ready').innerHTML = '<tbody>' + row('V2 file unchanged since Dec 20', h.model_unchanged ? 'yes' : 'no', h.model_unchanged)
      + row('Upcoming games with a V2 forecast', h.upcoming_v2 + ' of ' + h.upcoming, h.upcoming ? h.upcoming_v2 / h.upcoming >= 0.9 : null)
      + row('Forecasts saved after tipoff', h.late_snapshots, !h.late_snapshots)
      + row('Finished games waiting for a result', h.ungraded, !h.ungraded)
      + row('Last update before tipoff, median, last 3 days', h.lead_hours == null ? '—' : h.lead_hours.toFixed(1) + ' h')
      + row('Live games with a closing moneyline', h.scoreable.toLocaleString() + ' of ' + h.finished.toLocaleString())
      + row('No line · non-Division I opponent', h.no_line_non_d1) + row('No line · spread of 20+', h.no_line_blowout) + row('No line · other', h.no_line_other, !h.no_line_other)
      + (l ? row('Games with a line from Feb 15 on, last 3 seasons', (l.with_line / l.n * 100).toFixed(1) + '%') : '') + '</tbody>';
  }
  if (M) {
    const c = x => x && x.n ? (x.gap >= 0 ? '+' : '−') + Math.abs(x.gap * 100).toFixed(1) + ' ±' + (x.half * 100).toFixed(1) : '—';
    $('#v2-moves').innerHTML = `<thead><tr><th>Line moved toward</th><th>n</th><th>Through Dec 10</th><th>n</th><th>From Dec 22</th></tr></thead><tbody>${[['Either side', 'all'], ['The underdog', 'underdog'], ['The favorite', 'favorite']]
      .map(([t, k]) => `<tr><td class="txt">${t}</td><td>${M.found[k].n.toLocaleString()}</td><td>${c(M.found[k])}</td><td>${M.forward[k].n.toLocaleString()}</td><td>${c(M.forward[k])}</td></tr>`).join('')}
      <tr><td class="txt muted" colspan="5">Win rate minus closing chance, in points, ±95%</td></tr></tbody>`;
  }
}
function renderV2() {
  if (!V2T) { $('#v2-tiles').innerHTML = '<div class="panel muted">V2 data not available.</div>'; return; }
  const T = V2T.pooled, L = V2L, f3 = x => x == null ? '—' : x.toFixed(3), d = dlt(T.gain);
  const tile = (l, v, s, c = '') => `<div class="tile"><span>${l}</span><b class="${c}">${v}</b><div class="small muted">${s}</div></div>`;
  $('#v2-tiles').innerHTML = tile('Training games', T.n.toLocaleString(), '2023–24 + 2024–25 · out of sample')
    + tile('Brier · market', f3(T.market), 'closing line, Shin', 'pos')
    + tile('Brier · V2', f3(T.v2), 'public data only')
    + tile('Brier · blend', f3(T.blend), Math.round(V2T.model.blend_market_weight * 100) + '/' + Math.round((1 - V2T.model.blend_market_weight) * 100) + ' log-odds')
    + tile('Δ blend − market', sg(d.d), '95% CI [' + sg(d.lo) + ', ' + sg(d.hi) + ']', dcls(d))
    + tile('Live', (L.logged || 0).toLocaleString(), (L.scored || 0).toLocaleString() + ' scored · test from Feb 15');
  $('#v2-seasons').innerHTML = `<thead><tr><th>Season</th><th>n</th><th>Mkt</th><th>V2</th><th>Blend</th><th>Δ ±95%</th></tr></thead><tbody>${V2T.seasons.map(x => { const e = dlt(x.gain);
    return `<tr><td class="txt nw">${x.label}</td><td>${x.n.toLocaleString()}</td><td>${f3(x.market)}</td><td>${f3(x.v2)}</td><td>${f3(x.blend)}</td><td class="${dcls(e)}">${sg(e.d)}<div class="small muted">±${((e.hi - e.lo) / 2).toFixed(4)}</div></td></tr>`; }).join('')}
    <tr><td class="txt muted nw">2025–26</td><td class="txt muted" colspan="5">holdout · one look, after the freeze</td></tr></tbody>`;
  $('#v2-method').textContent = 'Each season is scored by a model and blend weight fit only on the other one: 2023–24 by a fit on 2024–25, and the reverse.';
  const row = (label, x, note) => { if (!x || !x.n) return `<tr><td class="txt">${label}</td><td>0</td><td colspan="4" class="txt muted">${note}</td></tr>`; const e = dlt(x.gain);
    return `<tr><td class="txt">${label}</td><td>${x.n.toLocaleString()}</td><td>${f3(x.market)}</td><td>${f3(x.v2)}</td><td>${f3(x.blend)}</td><td class="${dcls(e)}">${x.n > 1 ? sg(e.d) + ' ±' + ((e.hi - e.lo) / 2).toFixed(4) : '—'}</td></tr>`; };
  const days = Math.ceil((Date.parse('2027-02-15T05:00Z') - Date.now()) / 864e5);
  renderReady();
  $('#v2-tests').innerHTML = `<thead><tr><th>Test</th><th>n</th><th>Mkt</th><th>V2</th><th>Blend</th><th>Δ ±95%</th></tr></thead><tbody>`
    + row('Pilot · Dec 20 – Feb 14', L.pilot, 'first games score after tonight') + row('Test B · live from Feb 15', L.test, days > 0 ? 'starts in ' + days + ' days' : 'waiting for results')
    + row('Test C · all of 2027–28', L.test_c, 'next season, V2 unchanged')
    + `<tr><td class="txt">Test A · 2025–26 holdout</td><td>—</td><td colspan="4" class="txt muted">not scored yet · one look, after the freeze</td></tr></tbody>`;
  $('#v2-pathn').textContent = L.scored ? L.scored + ' games' : '';
  $('#v2-gap').innerHTML = `<thead><tr><th>Gap</th><th>n</th><th>Mkt</th><th>V2</th><th>Blend</th></tr></thead><tbody>${V2T.by_gap.map(b => { const best = Math.min(b.market, b.v2, b.blend), c = v => v === best ? 'pos' : '';
    return `<tr><td>${Math.round(b.lo * 100)}${b.hi ? '–' + Math.round(b.hi * 100) : '+'} pts</td><td>${b.n.toLocaleString()}</td><td class="${c(b.market)}">${f3(b.market)}</td><td class="${c(b.v2)}">${f3(b.v2)}</td><td class="${c(b.blend)}">${f3(b.blend)}</td></tr>`; }).join('')}</tbody>`;
  const SP = V2T.spread, pc = x => (x * 100).toFixed(1) + '%';
  $('#v2-spread').innerHTML = `<thead><tr><th>V2 vs spread</th><th>Bets</th><th>Win rate</th><th>95% CI</th></tr></thead><tbody>${SP.thresholds.map(t =>
    `<tr><td class="txt">${t.th ? 'disagree ≥ ' + t.th + ' pts' : 'every game'}</td><td>${t.n.toLocaleString()}</td><td class="${t.rate > SP.break_even ? 'pos' : ''}">${pc(t.rate)}</td><td class="muted">${pc(t.lo)}–${pc(t.hi)}</td></tr>`).join('')}
    <tr><td class="txt muted">margin error (RMSE)</td><td colspan="3" class="txt muted">V2 ${SP.rmse_v2} pts · closing spread ${SP.rmse_spread} pts</td></tr></tbody>`;
  $('#v2-money').innerHTML = `<thead><tr><th>Strategy</th><th>Bets</th><th>Profit</th><th>ROI ±95%</th></tr></thead><tbody>${V2T.money.map(m =>
    `<tr><td class="txt">${m.label} <span class="muted small">edge ≥ 2 pts</span></td><td>${m.bets.toLocaleString()}</td><td class="${m.profit >= 0 ? 'pos' : 'neg'}">${m.profit >= 0 ? '+' : '−'}$${Math.abs(m.profit).toFixed(0)}</td><td>${sg(m.roi * 100, 1)}% ±${(m.half * 100).toFixed(1)}%</td></tr>`).join('')}</tbody>`;
  const M = V2T.model, mx = Math.max(...M.weights.map(w => Math.abs(w.w)));
  $('#v2-frozen').textContent = 'frozen ' + M.frozen_on + ' · n=' + M.games.toLocaleString();
  $('#v2-weights').innerHTML = `<thead><tr><th>Input</th><th>Weight</th><th></th></tr></thead><tbody>${M.weights.slice().sort((a, b) => Math.abs(b.w) - Math.abs(a.w)).map(w =>
    `<tr><td class="txt">${FEAT_NAME[w.feature] || w.feature}</td><td>${sg(w.w, 3)}</td><td class="txt" style="width:40%"><i class="wbar${w.w < 0 ? ' neg' : ''}" style="width:${Math.max(2, Math.abs(w.w) / mx * 100)}%"></i></td></tr>`).join('')}
    <tr><td class="txt muted" colspan="3">Elo K = ${M.elo.K}, home ${M.elo.home}, ${M.elo.carry * 100}% carried over · blend ${M.blend_market_weight} market</td></tr></tbody>`;
  const p0 = x => x == null ? '<span class="muted">—</span>' : Math.round(x * 100) + '%';
  $('#v2-recent').innerHTML = L.recent && L.recent.length ? `<thead><tr><th>Date</th><th>Game</th><th>Final</th><th>Mkt</th><th>V2</th><th>Blend</th><th>Closer</th></tr></thead><tbody>${L.recent.map(g => {
    const em = Math.abs(g.market - g.home_win), eb = Math.abs(g.blend - g.home_win);
    return `<tr><td>${new Date(ts(g.t)).toLocaleDateString([], { month: 'short', day: 'numeric' })}</td><td class="txt">${esc(g.away)} at ${esc(g.home)}</td><td>${esc(g.score)}</td><td>${p0(g.market)}</td><td>${p0(g.v2)}</td><td>${p0(g.blend)}</td><td class="${eb < em ? 'pos' : 'muted'}">${eb < em ? 'blend' : eb > em ? 'mkt' : 'tie'}</td></tr>`; }).join('')}</tbody>`
    : '<tbody><tr><td class="txt muted">V2 forecasts are being logged before every game. Results appear here once the first ones finish.</td></tr></tbody>';
  $('#v2-built').textContent = 'Training numbers built ' + new Date(ts(V2T.built_utc)).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) + ' from the research repo (analysis/v2-site.js). Live numbers update with every refresh.';
  drawV2();
}
function drawV2() { if (!V2T) return; drawV2Week(); drawV2Cal(); drawV2Path(); }
function drawV2Week() {
  const D = V2T.weekly, hv = HOV['v2-week'];
  const F = frame('#v2-week', 0.06, 0.29, [0.10, 0.15, 0.20, 0.25], v => v.toFixed(2)); if (!F) return;
  const { x, W, H, m, Y } = F, X = i => m.l + (W - m.l - m.r) * (D.length > 1 ? i / (D.length - 1) : 0.5);
  let start = 0; D.forEach((w, i) => { if (i === D.length - 1 || D[i + 1].season !== w.season) {
    if (start > 0) { x.strokeStyle = css('--rule'); x.setLineDash([2, 3]); x.beginPath(); x.moveTo(X(start) - 3, m.t); x.lineTo(X(start) - 3, H - m.b); x.stroke(); x.setLineDash([]); }
    x.fillStyle = css('--muted'); x.textAlign = 'center'; x.textBaseline = 'top'; x.fillText(w.season, (X(start) + X(i)) / 2, H - m.b + 8); start = i + 1; } });
  x.setLineDash([4, 4]); x.strokeStyle = css('--muted'); x.beginPath(); x.moveTo(m.l, Y(0.25)); x.lineTo(W - m.r, Y(0.25)); x.stroke(); x.setLineDash([]);
  x.fillStyle = css('--muted'); x.textAlign = 'right'; x.textBaseline = 'bottom'; x.fillText('coin flip', W - m.r, Y(0.25) - 2);
  if (hv != null && D[hv]) { x.strokeStyle = css('--muted'); x.setLineDash([2, 3]); x.beginPath(); x.moveTo(X(hv), m.t); x.lineTo(X(hv), H - m.b); x.stroke(); x.setLineDash([]); }
  V2S.forEach(([k, v]) => { if (V2HIDE[k]) return; const col = css(v); x.strokeStyle = col; x.lineWidth = 1.8; x.lineJoin = 'round'; x.beginPath();
    D.forEach((w, i) => { const brk = i > 0 && D[i - 1].season !== w.season; x[i === 0 || brk ? 'moveTo' : 'lineTo'](X(i), Y(w[k])); }); x.stroke();
    D.forEach((w, i) => { x.fillStyle = col; x.beginPath(); x.arc(X(i), Y(w[k]), i === hv ? 4.5 : 2, 0, 7); x.fill(); }); });
  GEO['v2-week'] = { hit: mx => Math.max(0, Math.min(D.length - 1, Math.round((mx - m.l) / ((W - m.l - m.r) / Math.max(1, D.length - 1))))),
    tip: i => { const w = D[i], on = V2S.filter(([k]) => !V2HIDE[k]), yv = Math.min(...on.map(([k]) => Y(w[k])));
      return { x: X(i), y: isFinite(yv) ? yv : m.t, html: `<b>Week of ${new Date(w.week + 'T12:00Z').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}</b><span>games</span>${w.n}`
        + on.slice().reverse().map(([k, v]) => `<span><i class="sw" style="background:var(${v})"></i>${k === 'v2' ? 'V2' : k}</span>${f4(w[k])}`).join('') }; } };
}
function drawV2Cal() {
  const C = V2T.calibration, hv = HOV['v2-cal'];
  const F = frame('#v2-cal', 0.5, 1, [0.5, 0.6, 0.7, 0.8, 0.9, 1], v => Math.round(v * 100) + '%', 46); if (!F) return;
  const { x, W, H, m, Y } = F, X = p => m.l + (W - m.l - m.r) * (p - 0.5) / 0.5;
  [0.5, 0.6, 0.7, 0.8, 0.9, 1].forEach(v => { x.fillStyle = css('--muted'); x.textAlign = v === 1 ? 'right' : 'center'; x.textBaseline = 'top'; x.fillText(Math.round(v * 100) + '%', X(v), H - m.b + 8); });
  x.setLineDash([4, 4]); x.strokeStyle = css('--muted'); x.beginPath(); x.moveTo(X(0.5), Y(0.5)); x.lineTo(X(1), Y(1)); x.stroke(); x.setLineDash([]);
  const bins = C.market.length;
  if (hv != null) { const b = C.market[hv]; x.fillStyle = css('--pen-soft'); x.fillRect(X(b.lo), m.t, X(b.hi) - X(b.lo), H - m.t - m.b); }
  V2S.forEach(([k, v]) => { if (V2HIDE[k]) return; const B = C[k], col = css(v); x.strokeStyle = col; x.lineWidth = 2; x.beginPath(); B.forEach((b, i) => x[i ? 'lineTo' : 'moveTo'](X(b.expected), Y(b.won))); x.stroke();
    B.forEach(b => { x.fillStyle = col; x.beginPath(); x.arc(X(b.expected), Y(b.won), 3.5, 0, 7); x.fill(); }); });
  x.fillStyle = css('--muted'); x.textAlign = 'right'; x.textBaseline = 'bottom'; x.fillText('forecast favorite →', W - m.r, H - m.b - 4); x.textAlign = 'left'; x.textBaseline = 'top'; x.fillText('↑ favorite won', m.l + 6, m.t);
  GEO['v2-cal'] = { hit: mx => { for (let i = 0; i < bins; i++) { const b = C.market[i]; if (mx >= X(b.lo) && mx < X(b.hi)) return i; } return null; },
    tip: i => { const b = C.market[i], on = V2S.filter(([k]) => !V2HIDE[k]);
      return { x: X((b.lo + b.hi) / 2), y: m.t + 20, html: `<b>${Math.round(b.lo * 100)}–${Math.round(b.hi * 100)}% favorites</b>` + on.slice().reverse().map(([k, v]) => { const c = C[k][i]; if (!c) return '';
        return `<span><i class="sw" style="background:var(${v})"></i>${k === 'v2' ? 'V2' : k}</span>${(c.expected * 100).toFixed(1)}% → ${(c.won * 100).toFixed(1)}% <em class="muted">n=${c.n.toLocaleString()}</em>`; }).join('') }; } };
}
function drawV2Path() {
  const P = V2L.path || [], hv = HOV['v2-path'];
  if (P.length < 2) { const F = frame('#v2-path', -0.1, 0.1, [], v => v); if (!F) return; const { x, W, H } = F;
    x.fillStyle = css('--muted'); x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = '12px ' + css('--mono'); x.fillText('first live results after tonight’s games', W / 2, H / 2); GEO['v2-path'] = null; return; }
  const ys = P.map(p => p[1]), lo = Math.min(0, ...ys), hi = Math.max(0, ...ys), pad = Math.max(0.05, (hi - lo) * 0.15), a = lo - pad, b = hi + pad;
  const step = (b - a) / 4, F = frame('#v2-path', a, b, [0, 1, 2, 3, 4].map(i => a + step * i), v => sg(v, 2)); if (!F) return;
  const { x, W, H, m, Y } = F, X = i => m.l + (W - m.l - m.r) * i / (P.length - 1);
  x.strokeStyle = css('--muted'); x.beginPath(); x.moveTo(m.l, Y(0)); x.lineTo(W - m.r, Y(0)); x.stroke();
  const fb = P.findIndex(p => p[0] >= '2027-02-15'); if (fb > 0) { x.strokeStyle = css('--rule'); x.setLineDash([2, 3]); x.beginPath(); x.moveTo(X(fb), m.t); x.lineTo(X(fb), H - m.b); x.stroke(); x.setLineDash([]);
    x.fillStyle = css('--muted'); x.textAlign = 'left'; x.textBaseline = 'top'; x.fillText('Test B →', X(fb) + 4, m.t); }
  x.strokeStyle = css('--good'); x.lineWidth = 2; x.beginPath(); P.forEach((p, i) => x[i ? 'lineTo' : 'moveTo'](X(i), Y(p[1]))); x.stroke();
  x.fillStyle = css('--muted'); x.textAlign = 'left'; x.textBaseline = 'top'; x.fillText('↑ blend ahead', m.l + 6, m.t); x.textBaseline = 'bottom'; x.fillText('↓ market ahead', m.l + 6, H - m.b - 2);
  [0, P.length - 1].forEach(i => { x.fillStyle = css('--muted'); x.textAlign = i ? 'right' : 'left'; x.textBaseline = 'top'; x.fillText(new Date(P[i][0] + 'T12:00Z').toLocaleDateString([], { month: 'short', day: 'numeric' }), X(i), H - m.b + 8); });
  if (hv != null && P[hv]) { x.fillStyle = css('--good'); x.beginPath(); x.arc(X(hv), Y(P[hv][1]), 4.5, 0, 7); x.fill(); }
  GEO['v2-path'] = { hit: mx => Math.max(0, Math.min(P.length - 1, Math.round((mx - m.l) / ((W - m.l - m.r) / (P.length - 1))))),
    tip: i => ({ x: X(i), y: Y(P[i][1]), html: `<b>Game ${i + 1}</b><span>date</span>${P[i][0]}<span>running gain</span>${sg(P[i][1], 4)}` }) };
}
interactive('v2-week', () => drawV2Week()); interactive('v2-cal', () => drawV2Cal()); interactive('v2-path', () => drawV2Path());
$$('.lgb[data-v]').forEach(b => b.addEventListener('click', () => { const k = b.dataset.v; V2HIDE[k] = !V2HIDE[k];
  if (V2S.every(([s]) => V2HIDE[s])) V2HIDE[k] = false;
  $$('.lgb[data-v="' + k + '"]').forEach(x => x.setAttribute('aria-pressed', String(!V2HIDE[k]))); drawV2Week(); drawV2Cal(); }));

// ---- bankroll backtest (research-summary.json -> backtest) ----
var BHIDE = {};
const BTCOL = { v1: '--warn', blend: '--good', fav: '--pen', dog: '--bad' };
function renderBT() {
  const B = RS && RS.backtest; if (!B) return; const by = k => B.strategies.find(x => x.key === k);
  const roi = s => (s.roi >= 0 ? '+' : '−') + Math.abs(s.roi * 100).toFixed(1) + '%';
  const tile = (l, v, sub, c = '') => `<div class="tile"><span>${l}</span><b class="${c}">${v}</b><div class="small muted">${sub}</div></div>`;
  const v1 = by('v1'), bl = by('blend'), fa = by('fav'), dg = by('dog'), f9 = by('fav90'), d9 = by('dog90');
  $('#bt-tiles').innerHTML = tile('V1 value bets', v1.bets.toLocaleString(), 'model ≥ 2 pts over the price')
    + tile('ROI · V1', roi(v1), '±' + (v1.ci * 100).toFixed(1) + '% (95%)', 'neg')
    + tile('ROI · blend', roi(bl), '±' + (bl.ci * 100).toFixed(1) + '% · ' + bl.bets.toLocaleString() + ' bets', 'neg')
    + tile('ROI · 90%+ favorites', roi(f9), '±' + (f9.ci * 100).toFixed(1) + '%', f9.roi >= 0 ? 'pos' : '')
    + tile('ROI · longshots <10%', roi(d9), '±' + (d9.ci * 100).toFixed(1) + '%', 'neg');
  $('#bt-n').textContent = B.games.toLocaleString() + ' games';
  $('#bt-tbl').innerHTML = `<thead><tr><th>Strategy</th><th>Bets</th><th>Win %</th><th>Profit ($1 bets)</th><th>ROI</th><th>95% CI</th></tr></thead><tbody>${B.strategies.map(s =>
    `<tr><td class="txt">${esc(s.label)}</td><td>${s.bets.toLocaleString()}</td><td>${(s.wins / s.bets * 100).toFixed(1)}%</td><td class="${s.units >= 0 ? 'pos' : 'neg'}">${s.units >= 0 ? '+' : '−'}$${Math.abs(s.units).toLocaleString(undefined, { maximumFractionDigits: 0 })}</td><td class="${s.roi >= 0 ? 'pos' : 'neg'}">${roi(s)}</td><td class="muted">[${((s.roi - s.ci) * 100).toFixed(1)}%, ${((s.roi + s.ci) * 100).toFixed(1)}%]</td></tr>`).join('')}</tbody>`;
  drawBT();
}
function drawBT() {
  const B = RS && RS.backtest; if (!B) return; const hv = HOV['bt-chart'];
  const S = B.strategies.filter(s => BTCOL[s.key] && !BHIDE[s.key]); if (!S.length) return;
  const lo = Math.min(0, ...S.flatMap(s => s.path)), hi = Math.max(0, ...S.flatMap(s => s.path));
  const span = hi - lo || 1, stepT = [100, 250, 500, 1000].find(t => span / t <= 6) || 1000;
  const ticks = []; for (let t = Math.floor(lo / stepT) * stepT; t <= hi + 1e-9; t += stepT) ticks.push(t);
  const F = frame('#bt-chart', ticks[0], Math.max(ticks[ticks.length - 1], hi), ticks, v => (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString(), 62); if (!F) return;
  const { x, W, H, m, Y } = F, N = S[0].path.length, X = i => m.l + (W - m.l - m.r) * i / (N - 1);
  B.seasons.forEach((s, k) => { if (k) { x.strokeStyle = css('--rule'); x.setLineDash([2, 3]); x.beginPath(); x.moveTo(X(s.at), m.t); x.lineTo(X(s.at), H - m.b); x.stroke(); x.setLineDash([]); }
    const end = k + 1 < B.seasons.length ? B.seasons[k + 1].at : N - 1; x.fillStyle = css('--muted'); x.textAlign = 'center'; x.textBaseline = 'top'; x.fillText(s.label.replace(' (to date)', ''), (X(s.at) + X(end)) / 2, H - m.b + 8); });
  x.strokeStyle = css('--muted'); x.lineWidth = 1; x.beginPath(); x.moveTo(m.l, Y(0)); x.lineTo(W - m.r, Y(0)); x.stroke();
  if (hv != null) { x.setLineDash([2, 3]); x.beginPath(); x.moveTo(X(hv), m.t); x.lineTo(X(hv), H - m.b); x.stroke(); x.setLineDash([]); }
  S.forEach(s => { x.strokeStyle = css(BTCOL[s.key]); x.lineWidth = 2; x.lineJoin = 'round'; x.beginPath(); s.path.forEach((v, i) => x[i ? 'lineTo' : 'moveTo'](X(i), Y(v))); x.stroke();
    if (hv != null) { x.fillStyle = css(BTCOL[s.key]); x.beginPath(); x.arc(X(hv), Y(s.path[hv]), 4, 0, 7); x.fill(); }
    const L = s.path.length - 1; x.fillStyle = css(BTCOL[s.key]); x.beginPath(); x.arc(X(L), Y(s.path[L]), 3, 0, 7); x.fill(); });
  GEO['bt-chart'] = { hit: mx => Math.max(0, Math.min(N - 1, Math.round((mx - m.l) / ((W - m.l - m.r) / (N - 1))))),
    tip: i => { const g = Math.min(B.games, i * B.step), sea = B.seasons.filter(s => s.at <= i).pop();
      return { x: X(i), y: Y(Math.max(...S.map(s => s.path[i]))), html: `<b>After ${g.toLocaleString()} games</b><span>season</span>${esc(sea ? sea.label : '')}` + S.map(s => `<span><i class="sw" style="background:var(${BTCOL[s.key]})"></i>${esc(s.label.toLowerCase())}</span>${s.path[i] < 0 ? '−' : '+'}$${Math.abs(s.path[i]).toLocaleString()}`).join('') }; } };
}
interactive('bt-chart', () => drawBT());
$$('.lgb[data-b]').forEach(b => b.addEventListener('click', () => { const k = b.dataset.b; BHIDE[k] = !BHIDE[k];
  if (Object.keys(BTCOL).every(s => BHIDE[s])) BHIDE[k] = false; b.setAttribute('aria-pressed', String(!BHIDE[k])); drawBT(); }));
$('details.sim').addEventListener('toggle', drawBank);
