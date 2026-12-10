const E = require('./espn');
const P = 'basketball/mens-college-basketball';
(async () => {
  for (const d of ['20261205','20260214','20250215','20240217','20220219','20190119']) {
    const gs = (await E.finals(P, P, '&groups=50&limit=400', [d], false)).filter(g => g.status === 'final');
    const g = gs[0];
    const raw = await E.get(E.CORE + P + '/events/' + g.id + '/competitions/' + g.id + '/odds');
    const sum = await E.get(E.SITE + P + '/summary?event=' + g.id);
    const pc = sum && sum.pickcenter || [];
    console.log('DBG', d, g.id, g.names.join(' @ '), 'core=', raw ? JSON.stringify(raw).slice(0, 400) : 'null',
      '| pickcenter=', pc.length, pc[0] ? JSON.stringify(pc[0]).slice(0, 300) : '',
      '| summaryOdds=', sum && sum.odds ? JSON.stringify(sum.odds).slice(0,200) : 'none');
  }
})();
