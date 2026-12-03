# BotBash Live Scoreboard

This is a live scoreboard for a two-lane robot competition. It is built as a Google Apps Script web app, and a Google Sheet stores the scores.

We used it for **BotBash Competition 1**, the robot competition of Design Project 1 (DP1) in **ENGR 103: Introduction to Engineering** at **Western New England University** (Fall 2026).

## What it does

- **Public page:** for the projector and students' phones. It shows live games, lane clocks, the schedule, the standings and a QR join code.
- **Scorer view:** behind a PIN. Scorers start lane clocks, tick off tasks, enter penalties and mark games final. Two scorers can work on separate devices at the same time.
- **Commentary page:** read-only. It gives spoken play-by-play from the live scores, through the browser's text-to-speech.
- The Google Sheet keeps every score, and its Standings tab totals the final games. If the page ever fails, the Sheet still has everything.

## Files

| File | What it is |
|---|---|
| `Code.gs` | Server code: scoring rules, schedule, team names, scorer PIN, Sheet storage |
| `Index.html` | Scoreboard page (public view + scorer view) |
| `Commentary.html` | Live commentary page (`?view=commentary`) |

## Scoring (Competition 1)

A game is worth at most 150 points: Bridger 50, Rover 50 and Time 50.

**Bridger**

| Task | Points |
|---|---|
| Speed bump 1 | 5 |
| Deploys bridge | 20 |
| Places bridge (0 if placed by hand) | 20 |
| Speed bump 2 | 5 |

**Rover**

| Task | Points |
|---|---|
| Speed bump 1 | 5 |
| Traverses notch | 10 |
| Bears retrieved | 5 each (up to 2) |
| Human retrieved | 10 |
| Speed bump 2 | 5 |
| Bears returned | 2 each (up to 2) |
| Human returned intact | 6 |

**Time**

- A team earns time points only if all of these hold:
  - all 100 task points are scored;
  - nobody touched a bot;
  - the bridge wasn't placed by hand;
  - the team finished within 240 s.
- If they earn them, 30 s or less scores 50. After that the score is `50 × e^(−0.008 × (t − 30))`.
- If they don't earn them, a game marked final still scores 9 points.

**Total**

- Total = Bridger + Rover + Time − Penalty.
- `scorePoints()` in `Code.gs` is sent to the browser as well, so the page and the Sheet always compute the same numbers.

With five teams there are 20 games: each pair meets twice and swaps lanes. Games 1–10 already form a complete round robin.

## Adapting it

The competition title, team names, schedule, tasks and scoring rules are all near the top of `Code.gs`.
