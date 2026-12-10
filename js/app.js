const MODEL = Core.MODEL;
const LEAGUES = [["nfl","NFL"],["nba","NBA"],["wnba","WNBA"],["nhl","NHL"],["epl","Premier League"],["ncaam","Men’s college hoops"],["ncaaw","Women’s college hoops"],["tennis","Tennis"],["ufc","UFC"],["mine","Mine"]];
const ts = t => Date.parse(t.length === 17 ? t.replace("Z", ":00Z") : t);

// ---- state ----
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const KEY = 'edge-desk-v1';
let S = { bank:1000, kelly:0.25, max:3, cap:15, feed:Core.DEFAULT_MARKET_WEIGHT * 100, league:'nfl', prices:{}, ov:{}, custom:[], log:[], lab:null };
try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s) S = Object.assign(S, s); } catch (e) {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };
const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
const pct = (p, d = 1) => (p * 100).toFixed(d) + '%';
const money = v => (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString(undefined, { maximumFractionDigits: Math.abs(v) < 100 ? 2 : 0 });
const signed = (p, d = 1) => (p >= 0 ? '+' : '−') + Math.abs(p * 100).toFixed(d) + '%';

let started = {};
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
  [[e.px, BOOK], [e.cons, 'Consensus']].forEach(([pr, k]) => { if (pr) { const ds = pr.map(Core.parseOdds); if (ds.every(Boolean)) sigs.push({ k, p:Core.devigMultiplicative(ds)[1], pr, ds }); } });
  const market = sigs.length ? sigs.reduce((a, s) => a + s.p, 0) / sigs.length : null;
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
  if (!pr.dec) return pr.raw ? 'can’t read that price' : `fair ${Core.toAmerican(1 / p)} · bet at ${floorPrice(p)} or better`;
  const be = 1 / pr.dec, gap = (p - be) * 100, src = pr.typed ? '' : `${esc(BOOK)} ${esc(pr.raw)} · `;
  if (isValue(p, pr.dec)) return `${src}+${gap.toFixed(1)} pts → <b class="bet">bet ${money(Math.max(1, Math.round(stakeFor(p, pr.dec))))}</b> <button type="button" class="ghost" data-log="${i}" aria-label="Log bet on ${esc(who)}">log</button>`;
  return `${src}${gap >= 0 ? '+' : '−'}${Math.abs(gap).toFixed(1)} pts → <b class="pass">pass</b>`;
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
    if (isValue(p, d)) { const k = Core.kelly(p, d); s += `, ${m(`kelly ${(k * 100).toFixed(1)}% × ${S.kelly} = ${(k * S.kelly * 100).toFixed(2)}%`)} → ${m(money(Math.max(1, Math.round(stakeFor(p, d)))))}`; }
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
  if (wide(f)) note.textContent = `market ${p1(f.feedH)} vs model ${p1(f.model)} for ${e.names[1]}. Probably injury news.`;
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
  if (del) { S.custom = S.custom.filter(c => c.id !== del.dataset.del); save(); renderSlate(); return; }
  const b = ev.target.closest('[data-log]'); if (!b) return;
  const card = b.closest('.game'), e = events().find(x => x.id === card.dataset.id), i = +b.dataset.log, f = fair(e);
  const pr = priceOf(e, i), raw = pr.raw, dec = pr.dec;
  const label = i === 2 ? `Draw, ${e.names[0]} v ${e.names[1]}` : `${e.names[i]} to beat ${e.names[1 - i]}`;
  S.log.unshift({ d:new Date().toISOString().slice(0, 10), pick:label, odds:raw, stake:Math.round(stakeFor(f.p[i], dec) * 100) / 100, close:'', res:'open' });
  save(); b.textContent = 'Logged'; b.disabled = true; renderLog();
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
    if (!f || f.model == null || f.feedH == null || (e.feed && e.feed.length === 3)) return;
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
  const G = gaps(), lg = k => (LEAGUES.find(l => l[0] === k) || [0, k])[1], pc = p => (p * 100).toFixed(0) + '%';
  $('#picks').innerHTML = G.length ? G.map((g, n) => {
    const e = g.e, when = e.t ? new Date(ts(e.t)).toLocaleString([], { weekday:"short", hour:"numeric", minute:"2-digit" }) : "";
    const side = g.d >= 0 ? e.names[1] : e.names[0], more = Math.abs(g.d * 100).toFixed(0);
    return `<li class="pk"><span class="n">${n + 1}.</span><div>
        <p class="what">${esc(e.names[0])} at ${esc(e.names[1])}</p>
        <p class="ctx">${esc(lg(e.lg))}${when ? ' · ' + esc(when) : ''} · ${esc(e.names[1])}: market ${pc(g.f.feedH)}, model ${pc(g.f.model)} · model likes ${esc(side)} ${more} pts more</p></div>
      ${gapLine(g.f.model, g.f.feedH)}</li>`;
  }).join("") : '<li class="pk"><span class="n"></span><p class="muted">No games with both a market price and a model number yet.</p></li>';
  $('#pk-note').textContent = !G.length ? "" : "Dot = my model, line = the market, both for the home team. Big gaps usually mean the model is missing something (injuries, schedule strength), which is what the research is testing.";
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
[['#s-bank','bank',1,1e9],['#s-kelly','kelly',0,1],['#s-max','max',0,100],['#s-cap','cap',0,1e9],['#s-feed','feed',0,100]].forEach(([sel, k, lo, hi]) => {
  const el = $(sel); el.value = S[k];
  el.addEventListener('input', () => { const v = num(el.value, NaN); if (!(v >= lo && v <= hi)) return; S[k] = v; save(); $$('#events .game').forEach(updateCard); renderPicks(); renderTennis(); renderLab(); });
});

// ---- odds lab ----
const LABDEF = { books:['Book A','Book B','Book C','Book D'], outs:['Favorite','Underdog',''], px:[['-150','-142','-158','-135'],['+130','+122','+138','+128'],['','','','']], example:true };
if (!S.lab) S.lab = JSON.parse(JSON.stringify(LABDEF));
function renderLabTable() {
  const L = S.lab;
  $('#labtbl').innerHTML = `<thead><tr><th>Outcome</th>${L.books.map((b, j) => `<th><input id="lb-${j}" data-book="${j}" value="${esc(b)}" aria-label="Book ${j + 1} name" style="font-family:var(--body)"></th>`).join('')}</tr></thead>
   <tbody>${L.outs.map((o, i) => `<tr><td><input id="lo-${i}" data-out="${i}" value="${esc(o)}" placeholder="${i === 2 ? 'third outcome (optional)' : 'outcome'}" aria-label="Outcome ${i + 1} name" style="font-family:var(--body);min-width:130px"></td>${L.books.map((b, j) => `<td><input id="lp-${i}-${j}" data-px="${i},${j}" value="${esc(L.px[i][j])}" aria-label="Price, outcome ${i + 1}, book ${j + 1}" placeholder="—"></td>`).join('')}</tr>`).join('')}</tbody>`;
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
    html += `<div class="panel tblwrap"><h3>Consensus and best price</h3><table style="margin-top:8px"><thead><tr><th>Outcome</th><th>No-vig chance</th><th>Fair price</th><th>Best price</th><th>At</th><th>Edge at best</th><th>Stake</th></tr></thead><tbody>
      ${rows.map((i, k) => { const p = cons[k], b = best[k], e = Core.ev(p, b.d);
        return `<tr><td class="txt">${esc(L.outs[i] || 'Outcome ' + (i + 1))}</td><td>${pct(p)}</td><td>${Core.toAmerican(1 / p)}</td><td>${Core.toAmerican(b.d)}</td><td class="txt">${esc(L.books[b.j])}</td>
          <td><span class="pill ${isValue(p, b.d) ? 'good' : e >= 0 ? 'warn' : 'bad'}">${signed(e)}</span></td><td>${isValue(p, b.d) ? money(stakeFor(p, b.d)) : '—'}</td></tr>`; }).join('')}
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

// ---- tennis ----
function renderTennis() {
  const g = id => $('#' + id).value, a = num(g('tn-pa'), NaN) / 100, b = num(g('tn-pb'), NaN) / 100, bo = +g('tn-bo');
  const need = (bo + 1) / 2, sa = Math.round(num(g('tn-sa'), 0)), sb = Math.round(num(g('tn-sb'), 0)), ga = Math.round(num(g('tn-ga'), 0)), gb = Math.round(num(g('tn-gb'), 0));
  const A = g('tn-a') || 'Player A', B = g('tn-b') || 'Player B';
  let err = '';
  if (!(a > 0.3 && a < 0.95 && b > 0.3 && b < 0.95)) err = 'Serve points won should be between 30 and 95 for each player.';
  else if (sa < 0 || sb < 0 || sa >= need || sb >= need) err = `Sets must be below ${need} each while the match is live.`;
  else if (ga < 0 || gb < 0 || ga > 6 || gb > 6 || (ga === 6 && gb < 5) || (gb === 6 && ga < 5)) err = 'Games this set must be a live score, from 0–0 up to 6–6.';
  if (err) { $('#tnout').innerHTML = `<div class="panel neg" style="grid-column:1/-1">${err}</div>`; $('#tnbet').innerHTML = ''; return; }
  const r = Core.matchWin(a, b, bo, { sa, sb, ga, gb, aServes: g('tn-srv') === 'a' }), p = r.match;
  const tile = (l, v, s) => `<div class="tile"><span>${esc(l)}</span><b>${v}</b><div class="small muted">${s}</div></div>`;
  $('#tnout').innerHTML = tile(A + ' wins match', pct(p), 'fair ' + Core.toAmerican(1 / p)) + tile(B + ' wins match', pct(1 - p), 'fair ' + Core.toAmerican(1 / (1 - p)))
    + tile(A + ' holds serve', pct(r.holdA), 'per service game') + tile(B + ' holds serve', pct(r.holdB), 'per service game') + tile(A + ' wins a fresh set', pct(r.set), 'from 0–0');
  $('#tnbet').innerHTML = [[A, p, g('tn-oa')], [B, 1 - p, g('tn-ob')]].map(([n, q, raw]) => {
    const d = Core.parseOdds(raw); if (!d) return '';
    const e = Core.ev(q, d);
    return `<div class="verdict ${isValue(q, d) ? 'good' : ''}"><b>${esc(n)} at ${esc(raw)}:</b> edge ${signed(e)}. ${isValue(q, d) ? 'Stake ' + money(stakeFor(q, d)) + ' at your settings.' : e >= 0 ? 'Too thin to act on.' : 'Pass.'}</div>`;
  }).join('');
}
$('#tn-form').addEventListener('input', renderTennis);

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
  const m = { l:58, r:64, t:12, b:30 }, ink = css('--ink'), muted = css('--muted'), line = css('--line'), acc = css('--accent');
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
}
$('#v-bankroll').addEventListener('input', renderBank);
window.addEventListener('resize', drawBank);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', drawBank);
new MutationObserver(drawBank).observe(document.documentElement, { attributes:true, attributeFilter:['data-theme'] });

// ---- bet log ----
function pl(b) { const d = Core.parseOdds(b.odds), s = num(b.stake, 0); return b.res === 'win' ? s * (d - 1) : b.res === 'loss' ? -s : 0; }
function renderLog() {
  const settled = S.log.filter(b => b.res === 'win' || b.res === 'loss' || b.res === 'push'), staked = settled.reduce((a, b) => a + num(b.stake, 0), 0), profit = settled.reduce((a, b) => a + pl(b), 0);
  const clvs = S.log.map(b => { const d = Core.parseOdds(b.odds), c = Core.parseOdds(b.close); return d && c ? d / c - 1 : null; }).filter(v => v != null);
  const clv = clvs.length ? clvs.reduce((a, b) => a + b, 0) / clvs.length : null;
  const w = settled.filter(b => b.res === 'win').length, l = settled.filter(b => b.res === 'loss').length;
  const tile = (t, v, s, c = '') => `<div class="tile"><span>${t}</span><b class="${c}">${v}</b><div class="small muted">${s}</div></div>`;
  $('#lgtiles').innerHTML = tile('Profit', settled.length ? money(profit) : '—', `${settled.length} settled, ${S.log.length - settled.length} open`, profit > 0 ? 'pos' : profit < 0 ? 'neg' : '')
    + tile('Return on stakes', staked ? signed(profit / staked) : '—', staked ? money(staked) + ' staked' : 'no settled bets yet', profit > 0 ? 'pos' : profit < 0 ? 'neg' : '')
    + tile('Record', settled.length ? `${w}–${l}` : '—', 'wins–losses')
    + tile('Closing line value', clv == null ? '—' : signed(clv, 2), clv == null ? 'add closing prices to see it' : `average over ${clvs.length} bet${clvs.length > 1 ? 's' : ''}`, clv > 0 ? 'pos' : clv < 0 ? 'neg' : '');
  $('#logtbl').innerHTML = S.log.length ? `<thead><tr><th>Date</th><th>Pick</th><th>Price</th><th>Stake</th><th>Closing price</th><th>Beat close</th><th>Result</th><th>Profit</th><th></th></tr></thead><tbody>
    ${S.log.map((b, i) => { const d = Core.parseOdds(b.odds), c = Core.parseOdds(b.close), v = d && c ? d / c - 1 : null, p = pl(b);
      return `<tr><td>${esc(b.d)}</td><td class="txt">${esc(b.pick)}</td><td>${esc(b.odds)}</td><td>${money(num(b.stake, 0))}</td>
        <td><input id="lc-${i}" data-close="${i}" value="${esc(b.close)}" placeholder="—" aria-label="Closing price"></td><td class="${v > 0 ? 'pos' : v < 0 ? 'neg' : ''}">${v == null ? '—' : signed(v, 2)}</td>
        <td><select id="lr-${i}" data-res="${i}" aria-label="Result" style="font-family:var(--body)">${['open', 'win', 'loss', 'push'].map(r => `<option${b.res === r ? ' selected' : ''}>${r}</option>`).join('')}</select></td>
        <td class="${p > 0 ? 'pos' : p < 0 ? 'neg' : ''}">${b.res === 'open' ? '—' : money(p)}</td><td><button type="button" class="ghost" data-rm="${i}" aria-label="Delete bet">Delete</button></td></tr>`; }).join('')}</tbody>`
    : '<tbody><tr><td class="txt muted">No bets yet. Add one above, or press Log bet on a value price in the slate.</td></tr></tbody>';
}
$('#logform').addEventListener('submit', ev => {
  ev.preventDefault(); const odds = $('#lf-odds').value.trim(), stake = num($('#lf-stake').value, NaN);
  if (!Core.parseOdds(odds)) { $('#logerr').textContent = 'Price not recognised. Use -110, +145 or 1.91.'; return; }
  if (!(stake > 0)) { $('#logerr').textContent = 'Stake must be a positive amount.'; return; }
  $('#logerr').textContent = ''; S.log.unshift({ d:new Date().toISOString().slice(0, 10), pick:$('#lf-pick').value.trim(), odds, stake, close:'', res:'open' }); save(); ev.target.reset(); renderLog();
});
$('#logtbl').addEventListener('change', ev => { const t = ev.target;
  if (t.dataset.close != null) S.log[+t.dataset.close].close = t.value.trim();
  if (t.dataset.res != null) S.log[+t.dataset.res].res = t.value;
  save(); renderLog(); });
$('#logtbl').addEventListener('click', ev => { const b = ev.target.closest('[data-rm]'); if (!b) return; S.log.splice(+b.dataset.rm, 1); save(); renderLog(); });
$('#logcopy').addEventListener('click', async () => {
  const q = s => '"' + String(s).replace(/"/g, '""') + '"';
  const csv = ['date,pick,price,stake,closing_price,result,profit'].concat(S.log.map(b => [b.d, q(b.pick), b.odds, b.stake, b.close, b.res, b.res === 'open' ? '' : pl(b).toFixed(2)].join(','))).join('\n');
  try { await navigator.clipboard.writeText(csv); $('#logmsg').textContent = `Copied ${S.log.length} bet${S.log.length === 1 ? '' : 's'}.`; }
  catch (e) { $('#logmsg').textContent = 'Copy was blocked by the browser.'; }
});

// ---- routing ----
const VIEWS = ['slate', 'how', 'odds-lab', 'tennis', 'bankroll', 'bet-log'];
function route() {
  const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'slate';
  VIEWS.forEach(n => $('#v-' + n).classList.toggle('on', n === v));
  $$('nav.tabs a').forEach(a => a.getAttribute('href') === '#' + v ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (v === 'bankroll') drawBank();
}
window.addEventListener('hashchange', route);
{ const p = ts(DATA.pulled), old = Date.now() - p > 36 * 3600e3;
  $('#pulled').textContent = "Data pulled " + new Date(p).toLocaleString([], { weekday:"short", month:"short", day:"numeric", hour:"numeric", minute:"2-digit" }) + "." + (old ? " That is more than a day old, so prices and records may have moved." : ""); }
if (DATA.prices) $('#pxsrc').textContent = "Stored " + BOOK + " prices: " + ["nfl","nba","wnba","nhl","epl","ncaam","ncaaw","tennis","ufc"].filter(k => DATA.prices[k]).map(k => (LEAGUES.find(l => l[0] === k) || [0, k])[1] + " from " + DATA.prices[k]).join("; ") + ".";
setInterval(() => { if (!document.activeElement || !document.activeElement.closest("#events")) renderSlate(); }, 5 * 60e3);
$('#bk-start').value = S.bank;
renderSlate(); renderLabTable(); renderLab(); renderTennis(); renderBank(); renderLog(); route();

// ---- research results so far (data/*.json, written by the refresh) ----
(async function researchResult() {
  const el = $('#rq-result'); if (!el) return;
  const load = async f => { try { const r = await fetch(f, { cache: 'no-store' }); return r.ok ? await r.json() : []; } catch (e) { return []; } };
  const [back, live] = await Promise.all([load('data/backfill.json'), load('data/forecast-log.json')]);
  const seen = new Set(back.map(r => r.game_id));
  const ok = p => p != null && p > 0 && p < 1;
  const g = back.concat(live.filter(r => !seen.has(r.game_id))).filter(r => r.home_win != null && ok(r.p_market_close_home) && ok(r.p_model_home));
  if (g.length < 20) { el.textContent = 'Not enough finished games yet.'; return; }
  const ys = g.map(r => r.home_win), pm = g.map(r => r.p_market_close_home), pd = g.map(r => r.p_model_home);
  const w = Core.DEFAULT_MARKET_WEIGHT, pb = pm.map((p, i) => Core.blend(p, pd[i], w));
  const b = [pm, pd, pb].map(ps => Core.brier(ps, ys).toFixed(3));
  const win = +b[2] < +b[0] ? 'So far the blend beats the market: the model is adding something.' : 'So far the market wins: the model hasn\u2019t added anything the closing line didn\u2019t already know.';
  el.innerHTML = `<b>${g.length.toLocaleString()} games this season.</b> Brier score (lower is better, 0.250 = always guessing 50/50): market <b>${b[0]}</b>, my model <b>${b[1]}</b>, ${Math.round(w * 100)}/${Math.round((1 - w) * 100)} blend <b>${b[2]}</b>. ${win}`;
})();
