# Ride Coach: Peloton Interval Timer

A phone web page that coaches my own Peloton Bike+ workouts. It shows the
current **zone, resistance and cadence targets, and the time left**, and it
beeps when something changes. It's plain HTML, CSS, and JavaScript, with no build step.

Full spec: `peloton-timer-spec.md`.

| File | What it is |
|---|---|
| `index.html` | Page structure: picker, timer, and finish screens |
| `style.css` | Layout, zone colors, and big-number sizing |
| `app.js` | Timer engine, audio cues, wake lock, and UI (heavily commented) |
| `workouts.json` | **The data:** zones and workouts. Edit this to change rides. |
| `manifest.json`, `icon-*.png` | "Add to Home Screen" support |

---

## Testing locally

The page loads `workouts.json` with `fetch()`. Browsers block that when
`index.html` is opened straight from disk (a `file://` URL), so run a tiny local web
server instead:

```sh
cd peloton_timer
python3 -m http.server
```

Then open <http://localhost:8000>.

**Test mode:** open <http://localhost:8000/?speed=10> to run time 10× faster
(any number works, e.g. `?speed=30`). A "TEST ×10" badge shows while it's on.
Riding time on the finish screen is still reported in normal workout time.

---

## Changing zones

Zones are defined once, at the top of `workouts.json`:

```json
"z4": { "name": "Hard", "res": [50, 58], "cad": [80, 90], "color": "#F2711C" }
```

- `res` is the resistance range `[low, high]` and `cad` is the cadence range in rpm.
- Workouts refer to zones only by key (`"z4"`), so changing the numbers here
  updates **every** workout that uses that zone.

## Adding a new workout

Add an object to the `"workouts"` list in `workouts.json`:

```json
{
  "id": "tempo-blocks",
  "name": "Tempo Blocks",
  "description": "3 × 5-min tempo",
  "segments": [
    { "zone": "z1", "sec": 180, "label": "Warm-up" },
    { "zone": "z2", "sec": 120, "label": "Warm-up" },
    { "repeat": 3, "segments": [
      { "zone": "z3", "sec": 300, "label": "Tempo" },
      { "zone": "z1", "sec": 120, "label": "Recover" }
    ]},
    { "zone": "z1", "sec": 300, "label": "Cool-down" }
  ]
}
```

Rules:

- `id` must be unique. Use lowercase with dashes.
- Each segment has a `zone` (a key from `"zones"`), `sec` (the duration in **seconds**,
  greater than 0), and an optional `label`.
- `{ "repeat": N, "segments": [...] }` repeats a block N times. Inside a repeat,
  the app adds "k of N" to each label automatically, so it shows
  "Tempo 2 of 3" and "Recover 2 of 3".
- The total time is calculated from the segments, so there's no total to keep in sync.
- Watch your commas: every item in a list except the last one needs a trailing comma.

If something is wrong (an unknown zone, a negative duration, invalid JSON), the page
shows an error screen that names the workout and segment instead of a blank page.

---

## Deploying to GitHub Pages

1. On GitHub, create a **public** repository named `peloton-timer`. Free Pages
   hosting requires a public repo.
2. Push this folder to its `main` branch:
   ```sh
   git remote add origin https://github.com/<username>/peloton-timer.git
   git push -u origin main
   ```
3. In the repo, go to **Settings → Pages**. Under **Source**, choose "Deploy from a branch".
   Select branch `main` and folder `/ (root)`, then **Save**.
4. After a minute or two it's live at `https://<username>.github.io/peloton-timer/`.
5. On the iPhone, open that URL in **Safari**, tap **Share**, then **Add to Home Screen**.
   Opening it from the icon runs full-screen with no browser bars.

To update the live site later, commit and push again. Pages redeploys on its own.

---

## Riding notes

- **Sound and the silent switch:** the app asks iOS (Safari 16.4 and later) for a
  "playback" audio session, so beeps should sound even with the ringer switch
  on silent. Side effect: this can pause music playing **from the phone itself**.
  The bike's own audio isn't affected. On older iOS versions the silent switch
  mutes the beeps, so turn the ringer on while riding.
  *(Still to check on a real iPhone.)*
- **Screen staying on:** the app uses the Screen Wake Lock API. If your browser
  doesn't support it, or Low Power Mode blocks it, the app shows a note: set
  **Settings → Display & Brightness → Auto-Lock → Never** while riding.
- **Switching apps:** the timer runs on the real clock, so when you come back
  it jumps to the correct spot. Beeps you missed while away are skipped rather than
  played late.
- **Controls:**
  - **Back** restarts the current segment. Within the first 3 seconds of a segment,
    it goes back to the previous one instead.
  - **Skip** and **Back** keep the timer paused if it was paused.
  - **End** asks you to confirm first. The clock keeps running while the question
    is on screen.
