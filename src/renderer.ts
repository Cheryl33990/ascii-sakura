/**
 * Draws the grid to a canvas. Stage 1 only draws the background dot field:
 *   - every cell gets a faint glyph chosen by its brightness
 *   - brightness comes from a slow ambient shimmer (night air)
 * Later stages layer petals, tree and ground on top through the same cell API.
 */
import { Grid } from "./grid";
import { hash3, smoothstep } from "./math";

export type Theme = "night" | "day";

interface Palette {
  bg: string;
  /** RGB of the dot field; alpha comes from brightness. */
  dot: [number, number, number];
  text: string;
}

const PALETTES: Record<Theme, Palette> = {
  night: { bg: "#0b0a10", dot: [255, 196, 214], text: "rgba(255,220,230,0.85)" },
  day: { bg: "#f7f3ef", dot: [120, 60, 80], text: "rgba(60,30,40,0.85)" },
};

/** Glyphs from sparse to dense. Index by brightness. */
export const RAMP = [" ", "·", ".", ":", "∙", "+"] as const;

export function glyphFor(brightness: number): string {
  const i = Math.min(RAMP.length - 1, Math.max(0, Math.floor(brightness * RAMP.length)));
  return RAMP[i];
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  palette: Palette;

  constructor(private canvas: HTMLCanvasElement, private grid: Grid, theme: Theme = "night") {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas not supported");
    this.ctx = ctx;
    this.palette = PALETTES[theme];
  }

  /** Match the backing store to the CSS size so glyphs stay crisp on HiDPI. */
  resize(widthPx: number, heightPx: number): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(widthPx * this.dpr);
    this.canvas.height = Math.round(heightPx * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.ctx.font = `${this.grid.spec.fontSize}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
    this.ctx.textBaseline = "top";
  }

  /** Stage 1 ambient field: a slow, per-cell twinkle so the stage feels alive. */
  updateAmbient(t: number): void {
    const { cols, rows, field } = this.grid;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const seed = hash3(c, r, 7);
        const phase = seed * Math.PI * 2;
        const speed = 0.25 + seed * 0.5;
        const twinkle = 0.5 + 0.5 * Math.sin(t * speed + phase);
        // Most cells stay dim; a few rise to visible dots.
        const base = seed < 0.55 ? 0 : 0.18 + 0.25 * seed;
        field[r * cols + c] = base * smoothstep(0.2, 1, twinkle);
      }
    }
  }

  draw(): void {
    const { ctx, grid, palette } = this;
    const { cols, rows, field, cellW, cellH } = grid;
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, this.canvas.width / this.dpr, this.canvas.height / this.dpr);

    const [dr, dg, db] = palette.dot;
    // Bucket by alpha level to cut fillStyle changes (big win on large grids).
    const LEVELS = 6;
    for (let level = 1; level <= LEVELS; level++) {
      ctx.fillStyle = `rgba(${dr},${dg},${db},${(level / LEVELS) * 0.9})`;
      const lo = (level - 1) / LEVELS;
      const hi = level / LEVELS;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const b = field[r * cols + c];
          if (b <= lo || b > hi) continue;
          const g = glyphFor(b);
          if (g !== " ") ctx.fillText(g, c * cellW, r * cellH);
        }
      }
    }
  }

  drawDebug(lines: string[]): void {
    const { ctx } = this;
    ctx.fillStyle = "rgba(0,0,0,0.6)";
    ctx.fillRect(8, 8, 220, 16 + lines.length * 16);
    ctx.fillStyle = "#9fe";
    lines.forEach((l, i) => ctx.fillText(l, 16, 16 + i * 16));
  }
}
