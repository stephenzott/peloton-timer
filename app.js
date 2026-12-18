/* =====================================================================
   app.js — Ride Coach: the timer engine, audio, wake lock, and UI.

   Big picture
   -----------
   1. Load workouts.json, "expand" repeat blocks into a flat list of
      segments, validate everything, compute totals.
   2. Picker screen: list workouts; tap to preview; Start.
   3. Timer screen: the workout is modeled as a single number line
      t ∈ [0, T] ("workout seconds"). Segment i occupies [start_i, end_i).
      Every frame we compute t from the real clock, find which segment
      contains t, and draw it. Nothing ever "counts ticks".
   4. Audio cues are pre-computed points on that same number line
      (e.g. "warning beep at end_i − 10"). Each frame we fire any cue
      point that t crossed since the previous frame.

   "use strict" turns some silent JavaScript mistakes into errors
   (standard practice for all new JS code).
   ===================================================================== */
"use strict";

/* ---------------------------------------------------------------------
   Configuration constants
   --------------------------------------------------------------------- */

// Test mode: ?speed=10 in the URL makes workout time run 10× faster.
const SPEED = readSpeedFromUrl();

// "Back" restarts the current segment, unless we're within this many
// (workout) seconds of its start, in which case it goes to the previous one.
// Same convention as the "previous track" button on music players.
const BACK_GRACE_SEC = 3;

// If a cue's moment passed more than this many REAL milliseconds ago,
// skip it silently instead of playing it late. Matters when the phone
// was in the background: on return, t may have jumped past many cue
// points, and we don't want a burst of stale beeps.
const STALE_CUE_MS = 700;

// Cue offsets in seconds before the end of a segment.
const WARN_BEFORE_SEC = 10;
const TICKS_BEFORE_SEC = [3, 2, 1];


/* ---------------------------------------------------------------------
   App state.
   Kept in one object so it's easy to see everything the timer depends on.
   --------------------------------------------------------------------- */
const state = {
  zones: {},          // zone key -> { name, res:[lo,hi], cad:[lo,hi], color }
  workouts: [],       // [{ id, name, description, segs:[...flat...], total }]

  // --- the active ride ---
  workout: null,      // the workout object being ridden
  segs: [],           // its flat segment list (each has .start and .end)
  total: 0,           // T, total workout seconds
  cues: [],           // sorted list of { t, kind } audio cue points

  running: false,     // true while the clock is moving (not paused)

  // Clock model (see currentT() below for the math):
  //   while running:  t = anchorT + (now − anchorReal) · SPEED
  //   while paused:   t = anchorT
  anchorT: 0,         // workout position (s) at the anchor moment
  anchorReal: 0,      // real time (ms since 1970) of the anchor moment

  lastT: 0,           // t at the previous frame (for detecting cue crossings)
  ridingSec: 0,       // accumulated "pedaling" time, in workout seconds
  frameRequest: null, // handle from requestAnimationFrame, so we can cancel it
  expandedId: null,   // which picker card is open
};


/* =====================================================================
   1. LOADING, EXPANDING, VALIDATING workouts.json
   ===================================================================== */

/**
 * Entry point: runs once when the page loads.
 * `async` lets us write `await fetch(...)` — i.e. "wait for the network
 * request to finish" — without nested callbacks (standard modern JS).
 */
async function init() {
  if (SPEED !== 1) {
    const badge = $("test-badge");
    badge.textContent = `TEST ×${SPEED}`;
    badge.hidden = false;
  }

  wireUpButtons();

  let raw;
  try {
    // cache: "no-cache" = always ask the server whether the file changed,
    // so edits to workouts.json show up on the next reload.
    const response = await fetch("workouts.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    raw = await response.json();   // throws if the JSON syntax is invalid
  } catch (err) {
    const fromDisk = location.protocol === "file:";
    showErrors([
      `Couldn't read workouts.json (${err.message}).`,
      fromDisk
        ? "You opened index.html directly from disk. Browsers block loading data files that way — run `python3 -m http.server` in this folder and open http://localhost:8000 instead."
        : "Check that workouts.json exists next to index.html and is valid JSON (a missing comma or trailing comma is the usual culprit).",
    ]);
    return;
  }

  const errors = loadData(raw);
  if (errors.length > 0) {
    showErrors(errors);
    return;
  }

  renderPicker();
  showScreen("picker");
}

/**
 * Validate zones, expand every workout, and store the result in `state`.
 * Returns a list of human-readable error strings (empty = all good).
 */
function loadData(raw) {
  const errors = [];

  if (!raw || typeof raw !== "object") return ["workouts.json must contain an object with \"zones\" and \"workouts\"."];
  if (!raw.zones || typeof raw.zones !== "object") errors.push("Missing \"zones\" section.");
  if (!Array.isArray(raw.workouts)) errors.push("Missing \"workouts\" list.");
  if (errors.length) return errors;

  // ---- zones ----
  for (const [key, z] of Object.entries(raw.zones)) {
    const where = `Zone "${key}"`;
    if (!z || typeof z.name !== "string") errors.push(`${where}: needs a "name".`);
    if (!isRange(z && z.res)) errors.push(`${where}: "res" must be [low, high] numbers, e.g. [25, 35].`);
    if (!isRange(z && z.cad)) errors.push(`${where}: "cad" must be [low, high] numbers, e.g. [80, 90].`);
    if (!z || !/^#[0-9a-fA-F]{6}$/.test(z.color)) errors.push(`${where}: "color" must look like "#2E7DD7".`);
  }
  state.zones = raw.zones;

  // ---- workouts ----
  const seenIds = new Set();
  raw.workouts.forEach((w, wi) => {
    const where = `Workout #${wi + 1}${w && w.name ? ` ("${w.name}")` : ""}`;
    if (!w || typeof w.name !== "string") { errors.push(`${where}: needs a "name".`); return; }
    if (typeof w.id !== "string" || !w.id) errors.push(`${where}: needs an "id".`);
    else if (seenIds.has(w.id)) errors.push(`${where}: id "${w.id}" is used twice.`);
    seenIds.add(w.id);
    if (!Array.isArray(w.segments) || w.segments.length === 0) {
      errors.push(`${where}: needs a non-empty "segments" list.`);
      return;
    }

    // Expand repeats into a flat list; problems get appended to `errors`.
    const flat = expandSegments(w.segments, where, errors, "");

    // Assign each segment its interval [start, end) on the workout number line.
    // This is a running (prefix) sum of durations.
    let t = 0;
    for (const s of flat) {
      s.start = t;
      t += s.sec;
      s.end = t;
    }

    state.workouts.push({
      id: w.id,
      name: w.name,
      description: w.description || "",
      segs: flat,
      total: t,             // computed, never hard-coded (spec 5.1)
    });
  });

  return errors;
}

/**
 * Recursively turn a list that may contain { repeat: N, segments: [...] }
 * blocks into a flat list of plain segments.
 *
 * Label rule (per your choice): inside a repeat of N, EVERY segment gets
 * " k of N" appended, e.g. "Interval 3 of 6", "Recover 3 of 6".
 * Nested repeats would append one counter per level (not used today).
 *
 * `path` is only for error messages ("segment 4 > repeat item 2").
 */
function expandSegments(list, where, errors, path) {
  const out = [];
  list.forEach((item, i) => {
    const here = `${path}segment ${i + 1}`;

    if (item && item.repeat !== undefined) {
      // ---- a repeat block ----
      const n = item.repeat;
      if (!Number.isInteger(n) || n < 1) {
        errors.push(`${where}, ${here}: "repeat" must be a whole number ≥ 1 (got ${JSON.stringify(n)}).`);
        return;
      }
      if (!Array.isArray(item.segments) || item.segments.length === 0) {
        errors.push(`${where}, ${here}: a repeat block needs a non-empty "segments" list.`);
        return;
      }
      // Expand the inner list once (validates it once), then copy it N times.
      const inner = expandSegments(item.segments, where, errors, `${here} > `);
      for (let k = 1; k <= n; k++) {
        for (const s of inner) {
          const counter = `${k} of ${n}`;
          out.push({ ...s, label: s.label ? `${s.label} ${counter}` : counter });
        }
      }
      return;
    }

    // ---- a plain segment ----
    if (!item || typeof item.zone !== "string") {
      errors.push(`${where}, ${here}: needs a "zone" (one of ${Object.keys(state.zones).join(", ")}).`);
      return;
    }
    if (!state.zones[item.zone]) {
      errors.push(`${where}, ${here}: unknown zone "${item.zone}". Known zones: ${Object.keys(state.zones).join(", ")}.`);
      return;
    }
    if (typeof item.sec !== "number" || !isFinite(item.sec) || item.sec <= 0) {
      errors.push(`${where}, ${here}: "sec" must be a positive number of seconds (got ${JSON.stringify(item.sec)}).`);
      return;
    }
    // Note: we store only the zone KEY, not a copy of its numbers. The
    // numbers are looked up from state.zones at display time, so editing
    // a zone in workouts.json updates every workout that uses it.
    out.push({ zone: item.zone, sec: item.sec, label: item.label || "" });
  });
  return out;
}

function isRange(r) {
  return Array.isArray(r) && r.length === 2 && r.every((x) => typeof x === "number") && r[0] <= r[1];
}


/* =====================================================================
   2. PICKER SCREEN
   ===================================================================== */

function renderPicker() {
  const list = $("workout-list");
  list.innerHTML = "";

  for (const w of state.workouts) {
    const li = document.createElement("li");
    li.className = "card";

    // Header row (tap to expand/collapse).
    const head = document.createElement("button");
    head.className = "card-head";
    head.innerHTML = `
      <div class="card-titles">
        <div class="card-name"></div>
        <div class="card-desc"></div>
      </div>
      <div class="card-total">${fmt(w.total)}</div>`;
    // textContent (not innerHTML) for data-file text, so a stray "<" in a
    // name can't break the page. Standard safety habit.
    head.querySelector(".card-name").textContent = w.name;
    head.querySelector(".card-desc").textContent = w.description;
    head.addEventListener("click", () => {
      state.expandedId = state.expandedId === w.id ? null : w.id;
      renderPicker();
    });
    li.appendChild(head);

    // Expanded preview: proportional colored strip + legend + Start.
    if (state.expandedId === w.id) {
      const body = document.createElement("div");
      body.className = "card-body";

      const strip = document.createElement("div");
      strip.className = "strip";
      for (const s of w.segs) {
        const block = document.createElement("div");
        // flex-grow = duration ⇒ block width ∝ duration (flexbox divides the
        // row's width in proportion to the grow factors).
        block.style.flex = `${s.sec} 1 0`;
        block.style.background = state.zones[s.zone].color;
        block.title = `${state.zones[s.zone].name} ${fmt(s.sec)}`;
        strip.appendChild(block);
      }
      body.appendChild(strip);

      // Legend: only the zones this workout actually uses, in zone order.
      const used = Object.keys(state.zones).filter((k) => w.segs.some((s) => s.zone === k));
      const legend = document.createElement("div");
      legend.className = "legend";
      for (const k of used) {
        const span = document.createElement("span");
        span.style.setProperty("--swatch", state.zones[k].color);
        span.textContent = state.zones[k].name;
        legend.appendChild(span);
      }
      body.appendChild(legend);

      const start = document.createElement("button");
      start.className = "btn btn-primary btn-big";
      start.textContent = "Start";
      start.addEventListener("click", () => startWorkout(w));
      body.appendChild(start);

      li.appendChild(body);
    }

    list.appendChild(li);
  }
}


/* =====================================================================
   3. TIMER ENGINE
   ===================================================================== */

/**
 * Current workout position t (seconds), computed from the real clock.
 *
 * Why this form: rather than adding 0.25 s every tick (which drifts,
 * because phones delay/throttle timers), we keep an "anchor" (a known
 * point: at real time anchorReal, workout position was anchorT) and
 * extrapolate linearly with slope SPEED. Whenever something changes the
 * slope or position (pause, resume, skip, back), we just move the anchor.
 *
 * This is the spec's "start timestamp + accumulated pause offset" idea,
 * re-based at each event: equivalent math, but skip/back become trivial.
 *
 * We use Date.now() (wall clock) rather than performance.now(), because on
 * some iPhones performance.now() stops advancing while the phone sleeps,
 * which would make the timer lose the time spent in the background.
 */
function currentT() {
  if (!state.running) return state.anchorT;
  return state.anchorT + ((Date.now() - state.anchorReal) / 1000) * SPEED;
}

/** Workout-seconds the clock has run since the anchor (0 when paused). */
function sinceAnchor() {
  return state.running ? ((Date.now() - state.anchorReal) / 1000) * SPEED : 0;
}

/** Index of the segment containing position t (start ≤ t < end). */
function segmentIndexAt(t) {
  const segs = state.segs;
  for (let i = 0; i < segs.length; i++) {
    if (t < segs[i].end) return i;
  }
  return segs.length - 1;
}

/**
 * Pre-compute every audio cue as a point on the workout number line.
 * For each segment ending at E:
 *   E − 10 : soft warning beep
 *   E − 3, E − 2, E − 1 : ticks
 *   E : change beep (or the finish chime, for the last segment)
 * A cue is only kept if it falls strictly inside its own segment, so a
 * very short segment (< 10 s) doesn't get a warning that would actually
 * sound during the previous segment.
 */
function buildCues(segs) {
  const cues = [];
  segs.forEach((s, i) => {
    const isLast = i === segs.length - 1;
    if (s.end - WARN_BEFORE_SEC > s.start) cues.push({ t: s.end - WARN_BEFORE_SEC, kind: "warn" });
    for (const k of TICKS_BEFORE_SEC) {
      if (s.end - k > s.start) cues.push({ t: s.end - k, kind: "tick" });
    }
    cues.push({ t: s.end, kind: isLast ? "finish" : "change" });
  });
  cues.sort((a, b) => a.t - b.t);
  return cues;
}

function startWorkout(w) {
  // iPhone only allows sound to start inside a user tap, so set up audio
  // right here, in the Start button's click handler.
  unlockAudio();

  state.workout = w;
  state.segs = w.segs;
  state.total = w.total;
  state.cues = buildCues(w.segs);
  state.anchorT = 0;
  state.anchorReal = Date.now();
  state.lastT = 0;
  state.ridingSec = 0;
  state.running = true;

  $("confirm-end").hidden = true;
  showScreen("timer");
  acquireWakeLock();
  startLoop();
}

/** Run update() once per screen refresh (~60×/s) while the timer screen is up. */
function startLoop() {
  cancelAnimationFrame(state.frameRequest);
  const frame = () => {
    update();
    if (state.workout) state.frameRequest = requestAnimationFrame(frame);
  };
  state.frameRequest = requestAnimationFrame(frame);
}

/**
 * The per-frame step: compute t, fire any cues crossed since last frame,
 * redraw. Safe to call any time (e.g. right after returning from background).
 */
function update() {
  if (!state.workout) return;
  const t = Math.min(currentT(), state.total);

  fireCuesBetween(state.lastT, t);
  state.lastT = t;

  if (t >= state.total) {
    finishWorkout({ endedEarly: false });
    return;
  }
  render(t);
}

/**
 * Fire every cue with lastT < cue.t ≤ t: the cues whose moment we passed
 * since the previous frame. Because lastT only moves forward while riding,
 * each cue fires at most once. (Skip/Back reset lastT on purpose, so a
 * restarted segment gets its cues again.)
 */
function fireCuesBetween(a, b) {
  if (b <= a) return;
  for (const cue of state.cues) {
    if (cue.t <= a) continue;
    if (cue.t > b) break;          // cues are sorted, so nothing later qualifies
    const lateMs = ((b - cue.t) / SPEED) * 1000;
    if (lateMs <= STALE_CUE_MS) playCue(cue.kind);
  }
}

/** Draw the timer screen for position t. */
function render(t) {
  const i = segmentIndexAt(t);
  const seg = state.segs[i];
  const zone = state.zones[seg.zone];

  // Background = zone color; text color chosen for contrast (see textColorFor).
  const screen = $("screen-timer");
  screen.style.setProperty("--zone-bg", zone.color);
  screen.style.setProperty("--zone-fg", textColorFor(zone.color));

  setText("t-label", seg.label);
  setText("t-zone", zone.name.toUpperCase());
  setText("t-res", range(zone.res));
  setText("t-cad", range(zone.cad));

  // Countdown rounds UP: shows 0:01 until the instant of change, and 0:10
  // exactly when the 10-second beep fires. (Rounding down would show 0:00
  // for the whole final second.)
  const segLeft = seg.end - t;
  setText("t-countdown", fmt(Math.ceil(segLeft - 1e-9)));
  setText("t-total-left", `${fmt(Math.ceil(state.total - t - 1e-9))} left`);
  $("t-progress").style.width = `${(100 * t) / state.total}%`;
  $("t-paused-flag").hidden = state.running;

  const next = state.segs[i + 1];
  if (next) {
    const nz = state.zones[next.zone];
    setText("t-next", `Next: ${nz.name} · ${range(nz.res)} / ${range(nz.cad)} in ${fmt(Math.ceil(segLeft - 1e-9))}`);
  } else {
    setText("t-next", `Finish in ${fmt(Math.ceil(segLeft - 1e-9))}`);
  }

  const pauseBtn = $("btn-pause");
  const pauseHtml = state.running ? "⏸<span>Pause</span>" : "▶<span>Resume</span>";
  if (pauseBtn.innerHTML !== pauseHtml) pauseBtn.innerHTML = pauseHtml;
}

/* ---------- Controls ---------- */

function togglePause() {
  if (state.running) {
    // Freeze: bank the riding time, pin the anchor at the current position.
    const t = currentT();
    state.ridingSec += sinceAnchor();
    state.anchorT = t;
    state.running = false;
    releaseWakeLock();
  } else {
    // Resume: start a new linear piece from the same position, "now".
    state.anchorReal = Date.now();
    state.running = true;
    unlockAudio();          // harmless if already unlocked; helps after iOS interruptions
    acquireWakeLock();
  }
  update();
}

/**
 * Move to workout position newT (used by Skip and Back).
 * Keeps the paused/running status as is (per your choice: stay paused).
 */
function jumpTo(newT) {
  state.ridingSec += sinceAnchor();   // time pedaled so far counts; the skipped part won't
  state.anchorT = newT;
  state.anchorReal = Date.now();
  state.lastT = newT;                  // don't fire cues for the jumped-over stretch
  if (state.running) playCue("change");
  update();
}

function skipForward() {
  const i = segmentIndexAt(currentT());
  if (i >= state.segs.length - 1) {
    // Skipping the last segment = finishing the ride.
    if (state.running) playCue("finish");
    state.ridingSec += sinceAnchor();
    state.running = false;
    finishWorkout({ endedEarly: false, alreadyBanked: true });
    return;
  }
  jumpTo(state.segs[i + 1].start);
}

function skipBack() {
  const t = currentT();
  const i = segmentIndexAt(t);
  const intoSegment = t - state.segs[i].start;
  if (intoSegment < BACK_GRACE_SEC && i > 0) jumpTo(state.segs[i - 1].start);
  else jumpTo(state.segs[i].start);
}

/**
 * End the ride and show the finish screen.
 * Riding time = time the clock actually ran (pauses excluded, skipped
 * stretches not counted), shown in workout seconds so ?speed=10 still
 * shows realistic numbers.
 */
function finishWorkout({ endedEarly, alreadyBanked = false }) {
  if (!alreadyBanked) {
    // If we were in the background past the end, real time overshoots the
    // workout; cap the final piece at the distance from anchor to the end.
    state.ridingSec += Math.min(sinceAnchor(), state.total - state.anchorT);
  }
  state.running = false;
  cancelAnimationFrame(state.frameRequest);
  releaseWakeLock();

  $("f-title").textContent = endedEarly ? "Ride ended" : "Done!";
  $("f-workout").textContent = state.workout.name;
  $("f-time").textContent = fmt(Math.round(state.ridingSec));
  state.workout = null;
  showScreen("finish");
}

function wireUpButtons() {
  $("btn-pause").addEventListener("click", togglePause);
  $("btn-skip").addEventListener("click", skipForward);
  $("btn-back").addEventListener("click", skipBack);

  // End → in-page confirm. The clock keeps running while the dialog is up,
  // so a mis-tap on End costs nothing.
  $("btn-end").addEventListener("click", () => { $("confirm-end").hidden = false; });
  $("confirm-no").addEventListener("click", () => { $("confirm-end").hidden = true; });
  $("confirm-yes").addEventListener("click", () => {
    $("confirm-end").hidden = true;
    finishWorkout({ endedEarly: true });
  });

  $("btn-done").addEventListener("click", () => {
    state.expandedId = null;
    renderPicker();
    showScreen("picker");
    window.scrollTo(0, 0);
  });

  $("wake-note-close").addEventListener("click", () => { $("wake-note").hidden = true; });

  // When the phone switches apps / locks, the page becomes "hidden". When it
  // comes back: re-take the wake lock (the OS drops it), wake the audio,
  // and redraw immediately at the correct position (t is computed from the
  // real clock, so it's already right — no catch-up math needed).
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !state.workout) return;
    if (state.running) acquireWakeLock();
    if (audioCtx && audioCtx.state !== "running") audioCtx.resume();
    update();
  });
}


/* =====================================================================
   4. AUDIO CUES (Web Audio API — tones are synthesized, no sound files)
   ===================================================================== */

let audioCtx = null;
let masterGain = null;

/**
 * Create/resume the audio engine. Must be called from inside a tap handler
 * the first time (iPhone rule). Also plays a 1-sample silent buffer, which
 * is the standard trick to fully "unlock" audio on older iOS versions.
 */
function unlockAudio() {
  // Per your choice: ask iOS (Safari 16.4+) for a "playback" audio session,
  // so beeps sound even when the ringer/silent switch is set to silent.
  // Trade-off: this may pause other audio playing on the phone itself.
  try {
    if (navigator.audioSession) navigator.audioSession.type = "playback";
  } catch (e) { /* not supported: fine */ }

  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;                 // no Web Audio at all: run silently
    audioCtx = new Ctx();
    // All tones go through one master volume knob.
    masterGain = audioCtx.createGain();
    masterGain.gain.value = 0.9;
    masterGain.connect(audioCtx.destination);
  }
  if (audioCtx.state !== "running") audioCtx.resume();

  const buf = audioCtx.createBuffer(1, 1, 22050);
  const src = audioCtx.createBufferSource();
  src.buffer = buf;
  src.connect(audioCtx.destination);
  src.start(0);
}

/**
 * Play one tone.
 *   freq  — pitch in Hz
 *   at    — delay from now, seconds
 *   dur   — length, seconds
 *   vol   — peak gain (0..1)
 *   type  — waveform. "square" has strong odd harmonics, so it cuts
 *           through TV/music far better than a pure sine of the same volume.
 *
 * Envelope: 4 ms linear attack, then exponential decay to near-silence.
 * The tiny attack avoids an audible "click"; the exponential tail sounds
 * natural because loudness perception is roughly logarithmic.
 */
function tone(freq, at, dur, vol, type) {
  if (!audioCtx) return;
  const t0 = audioCtx.currentTime + at;
  const osc = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(vol, t0 + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g);
  g.connect(masterGain);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function playCue(kind) {
  if (!audioCtx) return;
  switch (kind) {
    case "warn":    // one short, soft beep
      tone(880, 0, 0.16, 0.30, "sine");
      break;
    case "tick":    // short sharp tick (3, 2, 1)
      tone(1500, 0, 0.07, 0.45, "square");
      break;
    case "change":  // distinct two-tone: low then high
      tone(660, 0,    0.16, 0.45, "square");
      tone(990, 0.17, 0.22, 0.45, "square");
      break;
    case "finish":  // rising three-note chime: C6–E6–G6 (a major triad)
      tone(1047, 0,    0.18, 0.40, "triangle");
      tone(1319, 0.18, 0.18, 0.40, "triangle");
      tone(1568, 0.36, 0.45, 0.40, "triangle");
      break;
  }
}


/* =====================================================================
   5. SCREEN WAKE LOCK (keep the display on while riding)
   ===================================================================== */

let wakeLock = null;
let wakeNoteShown = false;

async function acquireWakeLock() {
  if (!("wakeLock" in navigator)) { showWakeNoteOnce(); return; }
  if (wakeLock) return;                       // already holding one
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    // The OS can release it on its own (e.g. app switch); forget it then.
    wakeLock.addEventListener("release", () => { wakeLock = null; });
  } catch (err) {
    // Can be refused, e.g. in iOS Low Power Mode. Fall back to the note.
    console.warn("Wake lock refused:", err);
    showWakeNoteOnce();
  }
}

function releaseWakeLock() {
  if (wakeLock) {
    wakeLock.release().catch(() => {});
    wakeLock = null;
  }
}

/** Show "Set Auto-Lock to Never" at most once per page load (v1 stores nothing). */
function showWakeNoteOnce() {
  if (wakeNoteShown) return;
  wakeNoteShown = true;
  $("wake-note").hidden = false;
}


/* =====================================================================
   6. SMALL HELPERS
   ===================================================================== */

/** Shorthand for document.getElementById. */
function $(id) { return document.getElementById(id); }

/** Set an element's text only if it changed (avoids needless redraw work 60×/s). */
function setText(id, text) {
  const el = $(id);
  if (el.textContent !== text) el.textContent = text;
}

/** Seconds → "m:ss" (or "h:mm:ss" past an hour). */
function fmt(totalSec) {
  const s = Math.max(0, Math.round(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** [50, 58] → "50–58" (en dash). */
function range([lo, hi]) { return `${lo}–${hi}`; }

/**
 * Pick white or near-black text for a given background color.
 * Uses the WCAG "relative luminance" L ∈ [0, 1]: undo the sRGB gamma curve
 * on each channel, then take a weighted sum (green dominates human
 * brightness perception).
 *
 * Strict "maximize contrast ratio" would flip to dark text at L ≈ 0.18,
 * which catches mid-tones like our blue/green/orange where the two options
 * are nearly tied. Per your choice we prefer white, and switch to dark only
 * for clearly light backgrounds (L > 0.4). With the current palette that
 * means only yellow (L ≈ 0.52) gets dark text; orange is L ≈ 0.28.
 */
function textColorFor(hex) {
  const lin = (c) => {
    c /= 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const LIGHT_BACKGROUND_L = 0.4;
  return L > LIGHT_BACKGROUND_L ? "#111111" : "#ffffff";
}

function readSpeedFromUrl() {
  const v = parseFloat(new URLSearchParams(location.search).get("speed"));
  return isFinite(v) && v > 0 ? v : 1;
}

/** Show exactly one screen: "error" | "picker" | "timer" | "finish". */
function showScreen(name) {
  for (const s of ["error", "picker", "timer", "finish"]) {
    $(`screen-${s}`).hidden = s !== name;
  }
}

function showErrors(messages) {
  const ul = $("error-list");
  ul.innerHTML = "";
  for (const m of messages) {
    const li = document.createElement("li");
    li.textContent = m;
    ul.appendChild(li);
  }
  showScreen("error");
}

// Kick everything off.
init();
