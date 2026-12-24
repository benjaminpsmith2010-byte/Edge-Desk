# Research data: does my model add information beyond the betting market?

Men's college basketball (NCAA Division I), 2026-27 season. Data from ESPN's public APIs. Moneylines are DraftKings' when ESPN lists them.

## Files

| file | what it is |
|---|---|
| `forecast-log.csv` / `.json` | **Live log.** One row per game. The forecasts were saved *before* tipoff by the scheduled refresh (scheduled hourly since Dec 21, 2026, but GitHub skips or delays most runs, so it has been about four times a day; `snapshot_utc` gives the actual time), and the git history of this file proves when. After the game, the next refresh adds the opening and closing lines and the final score. |
| `snapshots.csv` | Every pre-game snapshot, append-only, so you can see how the line and forecasts moved before tipoff. |
| `backfill.csv` / `.json` | Games played before the live log started (from Nov 1, 2026), **rebuilt after the fact**. Each team's record going into the game is counted from earlier results, and the model forecast comes from those records. The lines are DraftKings' opening and closing numbers as ESPN stored them. Kept separate because nothing in it was saved before the game. |

## Columns (`forecast-log` and `backfill`)

All probabilities are the chance that the **home** team wins, from 0 to 1.

| column | meaning |
|---|---|
| `game_id` | ESPN event id |
| `source` | `live` (saved before the game) or `backfill` (rebuilt after) |
| `season` | ESPN season year (2027 = 2026-27) |
| `tipoff_utc` | scheduled start, UTC |
| `away`, `home`, `away_id`, `home_id` | team names and ESPN team ids |
| `neutral` | true if played at a neutral site (no home edge in the model) |
| `conf_game` | true if a conference game |
| `status` | `scheduled`, `final`, `postponed` or `canceled` |
| `snapshot_utc`, `snapshots` | time of the last pre-game snapshot, and how many were taken |
| `book`, `away_ml`, `home_ml`, `home_spread`, `total` | the line at the last snapshot (spread is the home team's, negative = home favored) |
| `away_record`, `home_record` | each team's W-L going into the game |
| `p_market_home` | market at the last snapshot: moneyline with the vig removed by the Shin method (proportional before Dec 10, 2026) |
| `p_espn_home` | ESPN's own matchup predictor (BPI), for comparison only |
| `p_model_home` | **my model on its own**: win % regressed toward .500 by adding `model_prior` fake .500 games, turned into a strength in log-odds, compared head to head, plus `model_home_edge` for the home team |
| `p_blend_home` | what the site displayed: `blend_market_weight` (0.7) × market + 0.3 × model, in log-odds. The market side is the de-vigged moneyline; ESPN's % is used only when there is no price (before Dec 10, 2026 the two were averaged). |
| `close_book`, `open_*_ml`, `close_*_ml`, `close_home_spread`, `close_total` | opening and closing lines from ESPN after the game |
| `p_market_open_home`, `p_market_close_home` | opening and closing moneylines with the vig removed (Shin) |
| `p_blend_close_home` | 0.7 × closing market + 0.3 × model, in log-odds (no ESPN %) |
| `away_score`, `home_score`, `home_win` | final score, and 1 if the home team won |

## The test

`node scripts/score.js` compares the market, the model and the blend with Brier scores (average squared error) and log loss, on the same games. It also finds the market weight that would have scored best, and runs a paired t-test of blend vs market. If the blend beats the closing line by more than luck can explain, the model carries information the market didn't already price in.

## Known limits

- Sportsbooks don't post lines for many lopsided games (especially Division I vs. non-Division I), so those games have no market number and can't be scored. Of the first 494 finished live games, 108 had no closing moneyline: 82 against non-Division I opponents and 26 with spreads over 30. This is a November–December problem: from Feb 15 on, 99.9% of games in the last three seasons had one.
- The model only knows wins and losses. It knows nothing about opponents' strength, injuries or margin of victory.
- Backfill records count every game ESPN lists for a team, including ones against non-Division I teams.

## data/history/ (past seasons)
`ncaam-2024`, `ncaam-2025`, `ncaam-2026` = the 2023-24, 2024-25 and 2025-26 seasons, built by
`node scripts/backfill.js <start> <end> <name>` (workflow: "past seasons backfill"). Same columns and
same rules as `backfill.csv` (source=backfill, records counted from results before each day, lines from ESPN's odds feed).
The sportsbook varies by season (DraftKings, ESPN BET, Caesars, Betfair); see `close_book`.

## Exclusions
The research summary drops closing lines whose two implied probabilities add up to 100% or less (1,321 Betfair rows in 2023–24) or more than 125%, and lines from non-sportsbook sources (model projections, in-game prices). Counts per season are on the site's Research data tab.
