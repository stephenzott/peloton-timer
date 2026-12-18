# Peloton Interval Timer — Build Spec

A phone web page that runs my own Peloton Bike+ workouts without instructors. It tells me **which zone I'm in, the resistance and cadence targets, and how long is left**, and it beeps when something changes. My TV/music and the Peloton's live numbers stay on the bike screen. This page is only the coach.

Hosted on **GitHub Pages**. No backend, no accounts, no data stored in v1.

---

## 0. How to work with me (Claude Code, read first)

- **Show a task list before starting** and check items off as they're done.
- **Ask before making any decision this spec doesn't cover.** No silent choices.
- **Comment the code heavily.** Write the comments for someone with a strong math background but little software engineering experience: explain *why*, not just *what*.
- Keep v1 small. Everything in section 8 is for later. Don't build it now.

---

## 1. Tech constraints

- Plain **HTML + CSS + JavaScript**: no framework, no build step, no npm. It must run by opening `index.html`.
- Workouts live in a **separate data file** (`workouts.json`), so new rides can be added without touching code.
- Must work well in **iPhone Safari** (primary) and Android Chrome, in portrait.
- Hosted as static files on GitHub Pages (HTTPS).

### Repo layout

```
peloton-timer/
├── index.html        # page structure: picker screen + timer screen
├── style.css         # layout, zone colors, big-number styling
├── app.js            # timer engine, audio, wake lock, UI updates
├── workouts.json     # zones + workout definitions (the "data")
├── manifest.json     # lets me "Add to Home Screen" like an app
├── icon-192.png      # home screen icon (simple generated icon is fine)
├── icon-512.png
└── README.md         # how to add/edit a workout, how to deploy
```

---

## 2. Intensity zones (Bike+ resistance / cadence)

| Zone key | Name | Resistance | Cadence (rpm) | Feel | Screen color |
|---|---|---|---|---|---|
| `z1` | Easy | 25–35 | 80–90 | Easy, nose-breathing | Blue `#2E7DD7` |
| `z2` | Endurance | 35–45 | 85–95 | Can talk in sentences | Green `#12A150` |
| `z3` | Tempo | 45–50 | 85–95 | Short phrases only | Yellow `#F2B705` |
| `z4` | Hard | 50–58 | 80–90 | A few words at a time | Orange `#F2711C` |
| `climb` | Climb | 55–65 | 60–75 | Heavy, seated grind | Purple `#8E44AD` |
| `sprint` | Sprint | 40–50 | 100–115 | All-out | Red `#E03131` |

These numbers are a starting guess. Week 1 is for calibrating, so the zones must be easy to change in `workouts.json`, and every workout should automatically pick up the new numbers.

---

## 3. Workouts

Durations are in seconds in the data file. The totals below have been checked and must match.

### 3.1 Endurance Base — 45:00
| # | Zone | Duration |
|---|---|---|
| 1 | z1 | 3:00 |
| 2 | z2 | 2:00 |
| 3 | z2 | 8:00 |
| 4 | z3 (pickup) | 2:00 |
| 5 | z2 | 8:00 |
| 6 | z3 (pickup) | 2:00 |
| 7 | z2 | 8:00 |
| 8 | z3 (pickup) | 2:00 |
| 9 | z2 | 5:00 |
| 10 | z1 (cool-down) | 5:00 |

5 warm-up + 35 main + 5 cool-down = **45:00**

### 3.2 Power Intervals — 30:00
| # | Zone | Duration |
|---|---|---|
| 1 | z1 | 3:00 |
| 2 | z2 | 2:00 |
| 3 | z3 | 1:00 |
| 4–15 | 6 × (z4 1:00, z1 2:00) | 18:00 |
| 16 | z1 (cool-down) | 6:00 |

6 + 18 + 6 = **30:00**

### 3.3 Climb Builder — 35:00
| # | Zone | Duration |
|---|---|---|
| 1 | z1 | 3:00 |
| 2 | z2 | 2:00 |
| 3–9 | climb 4:00, z1 3:00, climb 4:00, z1 3:00, climb 4:00, z1 3:00, climb 4:00 | 25:00 |
| 10 | z1 (cool-down) | 5:00 |

5 + 25 + 5 = **35:00**

### 3.4 Quick Sprints — 20:00
| # | Zone | Duration |
|---|---|---|
| 1 | z1 | 2:00 |
| 2 | z2 | 2:00 |
| 3–18 | 8 × (sprint 0:20, z1 1:40) | 16:00 |

4 + 16 = **20:00**. The final 1:40 easy also serves as the cool-down.

### 3.5 Easy Spin 20 — 20:00
z1 3:00 → z2 14:00 → z1 3:00

### 3.6 Easy Spin 30 — 30:00
z1 5:00 → z2 20:00 → z1 5:00

### Weekly pattern (show as a small note on the picker screen)
- Day 1: Power Intervals or Quick Sprints
- Day 2: Endurance Base
- Day 3: Climb Builder
- Day 4 (optional): Easy Spin
- Never put two hard days back to back.
- Every 2 weeks, add one interval or raise the zone numbers by 2–3.

---

## 4. Data format (`workouts.json`)

Repeated blocks are written once with a `repeat` count, so intervals don't have to be typed out.

```json
{
  "zones": {
    "z1":     { "name": "Easy",      "res": [25, 35], "cad": [80, 90],   "color": "#2E7DD7" },
    "z2":     { "name": "Endurance", "res": [35, 45], "cad": [85, 95],   "color": "#12A150" },
    "z3":     { "name": "Tempo",     "res": [45, 50], "cad": [85, 95],   "color": "#F2B705" },
    "z4":     { "name": "Hard",      "res": [50, 58], "cad": [80, 90],   "color": "#F2711C" },
    "climb":  { "name": "Climb",     "res": [55, 65], "cad": [60, 75],   "color": "#8E44AD" },
    "sprint": { "name": "Sprint",    "res": [40, 50], "cad": [100, 115], "color": "#E03131" }
  },
  "workouts": [
    {
      "id": "power-intervals",
      "name": "Power Intervals",
      "description": "6 × 1-min hard efforts",
      "segments": [
        { "zone": "z1", "sec": 180, "label": "Warm-up" },
        { "zone": "z2", "sec": 120, "label": "Warm-up" },
        { "zone": "z3", "sec": 60,  "label": "Warm-up" },
        { "repeat": 6, "segments": [
          { "zone": "z4", "sec": 60,  "label": "Interval" },
          { "zone": "z1", "sec": 120, "label": "Recover" }
        ]},
        { "zone": "z1", "sec": 360, "label": "Cool-down" }
      ]
    }
  ]
}
```

- `label` is optional display text ("Warm-up", "Interval 3 of 6", "Cool-down"). For repeats, the app should add "x of N" automatically.
- On load, the app **expands** repeats into a flat list and **validates** it. If a zone key is unknown or a duration isn't positive, show a clear error on screen instead of failing silently.
- Fill in all 6 workouts from section 3.

---

## 5. Screens and features (v1)

### 5.1 Picker screen
- List of workouts: name, total time (computed from segments, not hard-coded), short description.
- Tapping one opens a preview: a horizontal strip of colored blocks, widths proportional to duration, so the shape of the ride is visible. Then a big **Start** button.
- The weekly pattern note from section 3.

### 5.2 Timer screen (the main thing)
Readable at arm's length on a phone mounted on or near the bike:
- **The whole background is the current zone's color.**
- **Zone name**, large (e.g. "HARD").
- **Resistance target**, the biggest text on screen (e.g. "50–58"), labeled "Resistance".
- **Cadence target**, nearly as big (e.g. "80–90"), labeled "Cadence".
- **Segment countdown** (mm:ss), large.
- Smaller: segment label ("Interval 3 of 6"), total time remaining, a thin overall progress bar.
- **Next up** preview at the bottom: "Next: Easy · 25–35 / 80–90 in 0:42".
- Controls with big tap targets: **Pause/Resume**, **Skip forward**, **Back** (restart the current segment, or go to the previous one if within its first 3 seconds), **End** (asks to confirm first, built into the page, not a browser popup).
- A finish screen with total time and "Done".

### 5.3 Audio cues (beeps only, no voice)
- Use the **Web Audio API** to generate tones (no audio files).
- **10-second warning:** one short, soft beep 10 seconds before a segment change.
- **Change:** a distinct two-tone beep at the moment the segment changes.
- **Last 3 seconds before a change:** short ticks at 3, 2, 1 (helps with sprint timing).
- **Finish:** a short three-note rising chime.
- iPhone only allows audio after a user tap, so set up the audio when **Start** is pressed.
- Beeps should be short and sharp, loud enough to hear over TV and music.

### 5.4 Keep the screen on
- Use the **Screen Wake Lock API** while the timer is running. Release it when paused or ended, and get it again when the page becomes visible (it's dropped when the phone switches apps).
- If the browser doesn't support it, show a one-time note: "Set Auto-Lock to Never while riding."

### 5.5 Timing accuracy
- **Don't count ticks.** Phones throttle timers, so `setInterval` drifts. Store the start timestamp and compute elapsed time from `performance.now()` / `Date.now()` on each update. Pausing adds to an accumulated pause offset.
- If the page was in the background and comes back, jump to the correct segment based on real elapsed time.
- Update the display about 4 times per second (or with `requestAnimationFrame`).

### 5.6 Test mode
- Adding `?speed=10` to the URL runs time 10× faster, so a whole workout can be checked in a few minutes. Show a small "TEST ×10" badge when it's active.

### 5.7 Home screen app
- `manifest.json` plus Apple meta tags (`apple-mobile-web-app-capable`, status bar style, touch icon), so "Add to Home Screen" opens it full-screen with no browser bars.

---

## 6. Deploy to GitHub Pages

1. Create a **public** repo named `peloton-timer`. Free Pages needs a public repo.
2. Push all files to `main`.
3. Repo → **Settings → Pages** → Source: "Deploy from a branch" → `main` / `(root)` → Save.
4. Live at `https://<username>.github.io/peloton-timer/` within a minute or two.
5. On the phone, open it in Safari → Share → **Add to Home Screen**.

Put these steps, plus "how to add a new workout to `workouts.json`", in `README.md`.

Note: when a page uses `fetch()` to load `workouts.json`, it won't work if `index.html` is opened directly from disk. For local testing use `python3 -m http.server` and open `http://localhost:8000`. Explain this in the README.

---

## 7. Acceptance checklist (verify before calling v1 done)

- [ ] All 6 workouts appear, with totals 45:00, 30:00, 35:00, 20:00, 20:00, 30:00 (computed).
- [ ] The validator catches a bad zone key and shows a readable error.
- [ ] Background color, zone name, resistance and cadence change exactly at each segment boundary.
- [ ] 10-second beep, 3-2-1 ticks, change beep and finish chime all fire, and only once each.
- [ ] Pause stops the clock and beeps. Resume continues with no lost or added time.
- [ ] Skip and Back move correctly, including across repeat blocks.
- [ ] After switching away for 30 s and returning, the timer shows the correct position.
- [ ] `?speed=10` runs a full workout quickly with all cues.
- [ ] Wake lock is acquired on start and re-acquired after returning to the page.
- [ ] Readable on a 375-px-wide phone in portrait; resistance is the largest number.
- [ ] Changing a zone's numbers in `workouts.json` updates every workout that uses it.
- [ ] Works when deployed to GitHub Pages, and from the home screen icon.

Also check on a real iPhone: whether the **ringer/silent switch** mutes the beeps. If it does, note it in the README ("turn the ringer on while riding").

---

## 8. Later (not v1, don't build yet)

- Workout builder in the page (create and save custom rides).
- Ride log (date, workout, notes, how each zone felt). Would need browser storage or a small backend like Firebase or a Google Sheet.
- Progression helper that suggests raising zone numbers every 2 weeks.
- Offline support (service worker).
- Optional voice cues.
