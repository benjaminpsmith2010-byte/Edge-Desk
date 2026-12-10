const E = require('./espn');
const P = 'basketball/mens-college-basketball';
(async () => {
  // is core reachable at all?
  for (const u of [E.CORE + P + '/events/401925704/competitions/401925704/odds', E.CORE + P + '/events/401925704']) {
    try { const r = await fetch(u, { headers: { 'user-agent': 'edge-desk (student project)' } }); console.log('CORE', r.status, u); } catch (e) { console.log('CORE ERR', e.message, u); }
  }
  const dates = ['20261205','20260117','20260214','20250118','20250215','20240120','20240217','20230121','20230218','20220122','20220219','20210123','20200118','20190119','20180120'];
  for (const d of dates) {
    const fin = (await E.finals(P, P, '&groups=50&limit=400', [d], false)).filter(g => g.status === 'final').slice(0, 30);
    const st = { n: fin.length, ml: 0, open: 0, spread: 0, prov: {} };
    await E.pool(fin, 6, async g => {
      const s = await E.get(E.SITE + P + '/summary?event=' + g.id);
      const pc = (s && s.pickcenter) || [];
      let any = false, op = false, sp = false;
      for (const p of pc) {
        const n = p.provider && p.provider.name; st.prov[n] = (st.prov[n] || 0) + 1;
        if (p.spread != null) sp = true;
        const a = p.awayTeamOdds || {}, h = p.homeTeamOdds || {};
        if (a.moneyLine != null && h.moneyLine != null && n !== 'numberfire') any = true;
        if ((a.open && a.open.moneyLine) || (p.moneyline && p.moneyline.home && p.moneyline.home.open)) op = true;
      }
      if (any) st.ml++; if (op) st.open++; if (sp) st.spread++;
    });
    console.log('COV', d, `sampled=${st.n} moneyline=${st.ml} open=${st.open} spread=${st.spread}`, JSON.stringify(st.prov));
  }
})();
