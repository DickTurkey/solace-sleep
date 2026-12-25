# Solace Sleep

A bedroom that follows the night: light, temperature and sound for the most sleep, and with it the most REM.
Website: https://solacesleep.us

## Parts

| Where | What |
| --- | --- |
| `public/` | The app. Plain JavaScript modules, no build step. |
| `public/js/night-engine.js` | The night. Changes by hand sit on top of the schedule and never replace it. |
| `public/js/results.js`, `learning.js` | The morning report and the two-choice tests. Plain arithmetic, no AI. |
| `public/js/science.js` | What is proven and how well, with sources. |
| `src/` | The website's server (Cloudflare Worker with D1): sign-in, settings, saved nights, phone popup. |
| `hub/` | The bedroom program for Windows. Talks to the lamps, TV, remote puck, plugs and armband. |
| `tests/` | Tests, and a pretend bedroom to try whole nights in minutes. |

The heart rate stays on the bedroom computer. Only the summary of a night is saved to the account.

## What the armband can tell

When someone falls asleep, and big turns. Not REM, deep sleep or short wake-ups. The app says so instead of guessing.

## Tests

```
node --test tests/
for t in schedule heat armband update; do python3 tests/test_$t.py; done
```

A pretend bedroom: `python3 tests/pretend/room.py` and `node tests/pretend/site.mjs`, then open http://localhost:8799/enter

## Releasing

Always during the day, and in this order, because the website tells the bedroom program that there is something newer:

1. Bedroom program changed: raise `HUB_BUILD` in `hub/solace_hub.py` and `LATEST_HUB_BUILD` in `public/js/settings.js`.
2. `node scripts/release.mjs 2026122501` with a new, higher number. Again after every change in `public/`.
3. Push to `windows-release`. GitHub builds it, tries real updates on Windows, and only then releases it.
4. When that release is out, push to `main`. Cloudflare puts the website live.

Branch `update-test` does the same as step 3 without releasing anything.
