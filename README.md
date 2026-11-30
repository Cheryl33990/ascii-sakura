# ascii-sakura

[![CI](https://github.com/Cheryl33990/ascii-sakura/actions/workflows/ci.yml/badge.svg)](https://github.com/Cheryl33990/ascii-sakura/actions/workflows/ci.yml)

**English** | [繁體中文](README.zh-TW.md)

**▶ Live demo: [cheryl33990.github.io/ascii-sakura](https://cheryl33990.github.io/ascii-sakura/)** — also [night](https://cheryl33990.github.io/ascii-sakura/night), [paper](https://cheryl33990.github.io/ascii-sakura/paper) and [blueprint](https://cheryl33990.github.io/ascii-sakura/blueprint)

A cherry-blossom canal in full *sakura fubuki*, drawn entirely in ASCII characters on a canvas. Petals drift down from the trees, get swept up by gusts, float away on the river, and slowly pile up along the path.

![Yozakura — night cherry blossoms](docs/media/night.gif)

- **A living scene** — petals fall in three depth layers (near, mid, far); each gust brings a blizzard of blossoms and sets the canopy swaying.
- **Interactive** — drag across the scene to blow wind; the trees you hit shed a flurry of petals.
- **Three themes** — sunny day, lantern-lit night (*yozakura*), and ink on paper. Press `T` to switch instantly.
- **Blueprint mode** — watch the scene start as a line drawing and get colored in, layer by layer.
- **Works on phones** — portrait, landscape, tablets and ultra-wide screens each get a properly proportioned view.
- **English and Chinese** — the on-page links follow your browser's language.
- **Accessible** — respects *reduce motion* (no gusts or swaying trees, fewer petals; dragging still blows), and the canvas has a text description for screen readers.
- **Zero dependencies** — TypeScript and Canvas 2D; nothing to install at runtime.

## Themes

| Day | Paper |
|---|---|
| ![Day theme](docs/media/day.gif) | ![Paper theme](docs/media/paper.gif) |

**Blueprint reveal** — from a blueprint line drawing, the scene is painted in step by step: sky, water, stone bank, grass, path, trunks, canopy, then light and reflections, and finally the wind and petals come to life.

![Blueprint reveal](docs/media/blueprint.gif)

## Controls

| | Desktop | Mobile |
|---|---|---|
| Blow wind | Drag with the mouse | Drag with a finger |
| Switch theme | `T`, or the links at the top right | Links at the top right |
| Blueprint reveal | `B`; press Space to replay | Blueprint link at the top right |

Each theme has its own URL: `/` (day), `/night`, `/paper`, and `/blueprint`.

## Quick start

```bash
npm install
npm run dev        # dev server
npm run build      # build to dist/, with a page for every theme URL
npm test           # unit tests
```

URL parameters for development:

| Parameter | Purpose |
|---|---|
| `?theme=day\|night\|paper` | Pick a theme (also works with `/blueprint`) |
| `?debug` | Show FPS, grid size, bake time, petal counts and more |
| `?view=layers` / `?view=light` | Layer view / lighting view |
| `?lang=en\|zh` | Force the language of the on-page links (default: browser language) |
| `?seed=N` | Use a different random seed |
| `?motion=reduce\|full` | Force reduced or full motion (default: the system's *reduce motion* setting) |

## How it works

- **One character per cell** — everything snaps to a character grid. Glyphs are picked by brightness (`.:-=+*%#@`), and all glyphs of one color are drawn in a single batch.
- **One-point perspective** — each cell is traced back to a world position on the ground or in a tree crown. Blossom clusters come from noise in world space, so they shrink naturally with distance.
- **Baked lighting** — sunlit crowns, dappled shade on the path and reflections on the water are computed once per resize or theme change. Each frame just blits that backdrop and draws what moves on top.
- **Fixed-step simulation** — physics runs in 1/60 s steps, decoupled from the frame rate. All randomness is seeded, so the same seed always plays out the same way.
- **Performance** — up to 600 petals in typed arrays, with no per-frame allocations; held 60 fps at 1920×1080 with plenty of headroom in earlier measurements (below).
- **Responsive framing** — the screen's aspect ratio decides which part of the scene is shown, so nothing gets stretched or squashed.

## Performance

These are earlier measurements, kept as recorded. The conditions on record: night theme, 1920×1080 CSS pixels, device pixel ratio 1.5 (so the canvas is 2880×1620), Chrome 156 on a 16-thread desktop CPU. How long each sample ran, what was happening on screen during it (idle, gusts, dragging), and how the p99 was computed are not on record, so the numbers cannot be reproduced exactly; re-measure with the steps below and put the conditions next to any new numbers.

| | Result (earlier measurement) |
|---|---|
| Work per frame (simulation + drawing) | 1.7 ms average · 2.4 ms p99 · 2.8 ms worst, out of a 16.7 ms budget at 60 fps |
| Frame rate | Kept pace with the 160 Hz display (160 fps) |
| Lighting and canvas bake time | 62 ms (target: under 150 ms) |

### Re-measured on 2026-11-30

One run of the steps below, on a production build (`npx vite preview`) at `/night?debug`:

- Chrome 156 (the Claude desktop app's built-in browser), 16-thread CPU, frames about every 6.2 ms (~160 Hz)
- 1920×1080 CSS pixels at DPR 1.5, so the canvas is 2880×1620. The size was **emulated** in the browser pane, not a real 1920×1080 window
- No cross-origin isolation, so `performance.now()` rounds to about 0.1 ms

| Work per frame (30 s, after a 10 s warm-up) | Frames | Mean | p99 | Max |
|---|---|---|---|---|
| Idle (no input) | 4,790 (~160 fps) | 1.46 ms | 2.40 ms | 3.30 ms |
| Dragging (simulated) | 4,784 | 1.40 ms | 2.70 ms | 3.30 ms |

| Lighting and canvas bake time (one reading each) | `bake` |
|---|---|
| After page load (night) | 56 ms |
| After a resize back to 1920×1080 (night) | 56 ms |
| `T` to paper / night / day | 56 / 52 / 66 ms |
| After a resize back to 1920×1080 (day) | 82 ms |

For that last resize, the whole task it caused took about 94 ms, against a `bake` of 82 ms. This was measured with a `PerformanceObserver` watching for long tasks, not the Performance panel.

Limits of this run:

- The drags were pointer events sent from JavaScript, not a real mouse. Under the emulated size their coordinates came out divided by the DPR, so the sweep covered roughly the left 60% of the canvas.
- One screenshot was taken during each 30 s sample, which may add a little noise.
- Each scenario was sampled once and each bake was read once, which is not enough to tell small differences from noise.

### What the numbers in `?debug` measure

Timing lives in `src/engine.ts`.

- **`frame`** — for every animation frame, the time from the start of the frame callback to just after `render()`: all the fixed simulation steps due that frame plus drawing. It is the JavaScript side only (the canvas calls are issued, GPU rasterisation is not included). The overlay shows the **average over each ~0.5 s window**, not individual frames, so it cannot give a p99 or a worst frame on its own.
- **`bake`** — from just before lighting is computed to the end of rasterising the static scene: `buildLighting` for the scene and for the canopy-free backdrop, then `renderer.bakeScene` (plus the blueprint reveal cache when blueprint mode has been used). It starts **after** the scene maps are generated, so it does **not** include `buildScene` (run twice), resizing the grid and the canvases, or resetting petals, wind, ripples and piles. Nor does it include the 150 ms wait that lets a burst of resize events settle before re-baking. A theme switch re-bakes too, and updates the same number. So `bake` is a lower bound on the pause a resize causes.

### Re-measuring

1. `npm run build`, then `npx vite preview` (a production build; the dev server adds overhead).
2. Fix the conditions and write them down: browser and version, CPU, display refresh rate, window size in CSS pixels (check `innerWidth` × `innerHeight` in the console) and `devicePixelRatio` (the renderer caps it at 2). For the earlier setup: 1920×1080 at DPR 1.5. In Chrome DevTools, device emulation can set a size and DPR, but write down that it was emulated.
3. Open `/night?debug` (or the theme you are measuring). Keep the tab in front; background tabs are throttled.
4. Wait about 10 s for the petals to reach a steady count, then pick the scenario and keep to it for the whole sample: **idle** (no input; gusts come on their own) or **dragging** (drag across the canvas continuously). Gusts are random, so take at least 30 s per sample.
5. **Average** — read `frame` from the overlay a few times during the sample, or use the mean the snippet below prints.
6. **p99 and worst frame** — paste this into the console; it records the work time of every frame for `SECONDS` and prints the count, mean, p99 and max:

   ```js
   // Paste into the DevTools console once the page has loaded, then leave the tab in front.
   (() => {
     const SECONDS = 30;
     const raf = window.requestAnimationFrame;
     const samples = [];
     const end = performance.now() + SECONDS * 1000;
     // The engine re-requests a frame every frame, so its next callback goes through this wrapper.
     window.requestAnimationFrame = (cb) => raf((now) => {
       const t0 = performance.now();
       cb(now);
       samples.push(performance.now() - t0);
       if (performance.now() < end || window.requestAnimationFrame === raf) return;
       window.requestAnimationFrame = raf; // done: stop sampling
       const s = samples.sort((a, b) => a - b);
       const mean = s.reduce((a, b) => a + b, 0) / s.length;
       const p99 = s[Math.ceil(s.length * 0.99) - 1];
       console.log(`frames ${s.length} · mean ${mean.toFixed(2)} ms · p99 ${p99.toFixed(2)} ms · max ${s[s.length - 1].toFixed(2)} ms`);
     });
   })();
   ```

   It wraps the same callback that `frame` times, so it measures the same work (plus a negligible wrapper). Without cross-origin isolation the browser rounds `performance.now()` to about 0.1 ms, so treat differences under that as noise.
7. **Bake** — read `bake` from the overlay after the page loads, after resizing the window (wait for the 150 ms settle), and after switching theme with `T`. To time the whole pause a resize causes, record it in the DevTools Performance panel and read the length of the task that runs after the resize.

The module breakdown and a stage-by-stage development log (in Traditional Chinese) are in [docs/DEVLOG.md](docs/DEVLOG.md).

## Acknowledgements

- Inspired by [stackedlol/ascii-sharks](https://github.com/stackedlol/ascii-sharks) (MIT); the code here is an independent implementation.
- Built together with [Claude Code](https://claude.com/claude-code). The design direction, reviews and trade-offs are mine; the process is recorded in the [development log](docs/DEVLOG.md).

## License

MIT
