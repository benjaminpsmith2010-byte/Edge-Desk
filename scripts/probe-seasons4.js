const ids = ['401925704','401925924','401911475'];
(async () => {
  for (const host of ['sports.core.api.espn.com','sports.core.api.espn.com/v2/sports/basketball/leagues']) {}
  for (const id of ids) for (const base of [
    'https://sports.core.api.espn.com/v2/sports/basketball/leagues/mens-college-basketball/events/',
    'https://sports.core.api.espn.com/v2/sports/basketball/mens-college-basketball/events/']) {
    const u = base + id + '/competitions/' + id + '/odds';
    const r = await fetch(u); console.log('CORE', r.status, u);
  }
})();
