// one-off: how far back does ESPN keep college basketball odds?
const E = require('./espn');
const SITE = 'basketball/mens-college-basketball', Q = '&groups=50&limit=400';
const dates = ['20260117','20260214','20250118','20250215','20240120','20240217','20230121','20230218',
               '20220122','20220219','20210123','20200118','20190119','20180120','20170121'];
(async () => {
  const rows = [];
  for (const d of dates) {
    const gs = await E.finals(SITE, SITE, Q, [d], false);
    const fin = gs.filter(g => g.status === 'final');
    const sample = fin.slice(0, 30);
    await E.pool(sample, 6, async g => { g.lines = await E.lines(SITE, g.id); });
    const close = sample.filter(g => g.lines && g.lines.close).length;
    const open = sample.filter(g => g.lines && g.lines.open).length;
    const spread = sample.filter(g => g.lines && g.lines.spread != null).length;
    const books = [...new Set(sample.map(g => g.lines && g.lines.book).filter(Boolean))].join('/');
    const r = `${d}: games=${fin.length} sampled=${sample.length} close_ml=${close} open_ml=${open} spread=${spread} books=${books}`;
    console.log(r); rows.push(r);
  }
  require('fs').appendFileSync(process.env.GITHUB_STEP_SUMMARY || '/dev/null', rows.map(r => '- ' + r).join('\n') + '\n');
})();
