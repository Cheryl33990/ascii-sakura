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
- **Performance** — up to 600 petals in typed arrays, with no per-frame allocations; holds 60 fps at 1920×1080 with plenty of headroom (numbers below).
- **Responsive framing** — the screen's aspect ratio decides which part of the scene is shown, so nothing gets stretched or squashed.

## Performance

Measured on the night theme at 1920×1080 CSS pixels with a device pixel ratio of 1.5 (so the canvas is 2880×1620), in Chrome 156 on a 16-thread desktop CPU:

| | Result |
|---|---|
| Work per frame (simulation + drawing) | 1.7 ms average · 2.4 ms p99 · 2.8 ms worst, out of a 16.7 ms budget at 60 fps |
| Frame rate | Kept pace with the 160 Hz display (160 fps) |
| Re-bake after a resize | 62 ms (target: under 150 ms) |

Per-frame time is the JavaScript side (simulation steps and canvas calls); GPU rasterisation is not included. To check on your own machine, open the page with `?debug`: the overlay shows `fps`, `frame` (ms of work per frame) and `bake` (ms).

The module breakdown and a stage-by-stage development log (in Traditional Chinese) are in [docs/DEVLOG.md](docs/DEVLOG.md).

## Acknowledgements

- Inspired by [stackedlol/ascii-sharks](https://github.com/stackedlol/ascii-sharks) (MIT); the code here is an independent implementation.
- Built together with [Claude Code](https://claude.com/claude-code). The design direction, reviews and trade-offs are mine; the process is recorded in the [development log](docs/DEVLOG.md).

## License

MIT
