# Edge Desk

Live site: https://bensmith-edgedesk.vercel.app (updates itself every morning)

I started this because I wanted to know whether you can actually beat sportsbook lines with a model. (Short answer: it's really hard.) It turned into a tool that turns betting prices into probabilities, compares them to a simple ratings model, and keeps score on how my forecasts do.

It's plain HTML/CSS/JS with no frameworks or build step. Open `index.html` and it runs.

## What's in it

**How it works.** Every formula the site uses, written out, plus one real game from that morning's data worked all the way through with the actual numbers.

**Today.** Upcoming NFL, NBA, NHL, Premier League, women's college hoops, and UFC. For each game I take the market's view (the data feed's win probability, plus the sportsbook moneyline with the vig removed) and blend it with my own record-based model in log-odds. You can set how much weight the market gets.

**The model.** Each team's win % gets pulled toward .500 by adding fake average games (11 for the NFL, 12 for the NBA), so a 3-0 team doesn't come out rated like a 100% team. That gets turned into a strength in log-odds, compared head to head (log5), plus a home edge. It knows nothing about injuries, so when it disagrees a lot with the market, the market is usually right.

**Odds lab.** Paste in prices from a few books. It removes each book's margin (proportional, or the power method, which hits longshots harder), averages them into a consensus line, finds the best price for each side, and checks for arbitrage.

**Tennis.** The part I'm proudest of. If you know the % of points each player wins on serve, you can work out the probability of holding a game, then a tiebreak, a set, and the match (best of 3 or 5). It works from any live score too. `js/core.js` has the recursion.

**Bankroll sim.** A Monte Carlo of 2,000 seasons. You bet as if your win rate is what you *believe*, but results are drawn from what it *really* is. If you set believed = 55% and true = 53% at -110, you can watch how being a little overconfident wrecks things.

**Bet log.** Track picks and closing prices. Closing line value (did you beat the price the game closed at?) is a better early sign of an edge than profit, since profit takes forever to stop being luck.

## Research: does my model add anything the market doesn't know?

Prof. Rick Borghesi (USF) suggested this as a first research project. Before every men's college basketball game, the refresh saves three timestamped probabilities that the home team wins:

- **market**: the sportsbook moneyline with the vig removed
- **model**: my record-based model on its own
- **blend**: what the site shows by default (70% market, 30% model, in log-odds)

It also saves ESPN's win %, the spread and the total, so the implied score can be worked out later (Borghesi & Dare 2009). A game's row keeps updating until tipoff (the refresh runs at 6:17 am and 4:17 pm eastern) and then freezes, and the next run fills in the final score. At the end of the season, `node scripts/score.js` compares all three with Brier scores. If the blend scores better than the market alone, the model is adding real information. If it doesn't, the market already knew everything my model knows.

The log is in `data/forecast-log.csv` (and `.json`), and every change to it is a dated commit, so you can check that each forecast was saved before the game.

## Files

```
index.html      layout
css/style.css   styles
js/core.js      all the math (odds, devig, ratings, tennis, monte carlo)
js/data.js      today's slate (written by the refresh script)
scripts/        refresh.js pulls the slate from ESPN
                forecast-log.js keeps the research log, score.js grades it
data/           forecast-log.csv / .json (written by the refresh)
js/app.js       UI
test/           node test/core.test.js
```

## Notes

Every morning at about 6:15 a GitHub Action runs `scripts/refresh.js`, which pulls the next few days of games, records, ESPN's win probabilities and moneylines from ESPN's public scoreboard, rewrites `js/data.js` and commits it. Vercel redeploys on every commit, so the site is never more than a day old. If ESPN is down the old slate stays up. Tennis isn't in the feed; the tennis tab works from serve stats you type in. I'm not betting real money with this. Books keep a margin on everything and most people lose, which is kind of what the bankroll tab shows.

Ben Smith, Georgetown Prep '28. I also co-built [Waypoint](https://waypointinternational.vercel.app).
