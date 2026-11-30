/**
 * Wind field (stage 5): breeze + random gusts + drifting turbulence + wind the
 * viewer injects by dragging.
 *
 * The field lives on a coarse grid (one wind block per BLOCK×BLOCK cells) and is
 * sampled bilinearly in cell units. Velocities are in cells per second (+u right,
 * +v down). Everything is allocated on reset; update() allocates nothing.
 * Also derives the per-row canopy sway offsets (whole cells) from the wind.
 */
import { clamp, mulberry32, smoothstep } from "./math";
import { valueNoise } from "./noise";

export const WIND = {
  block: 4, // cells per wind block, both axes
  breeze: 1.5, // cols/s, steady light air to the right
  // Gusts
  gustGap: [8, 20] as const, // s between gusts
  gustDuration: [3, 5] as const, // s
  gustStrength: [12, 30] as const, // cols/s at the peak
  gustRightChance: 0.75, // most gusts blow left → right
  gustAttack: 0.25, // fraction of the gust spent ramping up
  gustLift: 0.25, // vertical turbulence relative to gust speed
  // Turbulence: noise drifting with the wind so gusts arrive in waves.
  turbulence: 0.45, // ± fraction of the wind speed
  turbScale: [0.35, 0.5] as const, // noise frequency per block (x, y)
  turbDrift: 0.6, // blocks per second per (cols/s / 10) of wind
  // Viewer drag
  dragRadius: 2.5, // blocks (Gaussian sigma)
  dragGain: 0.6, // fraction of the drag velocity given to the air
  dragMax: 60, // cols/s cap for injected wind
  dragDecay: 0.6, // s time constant
  // Canopy sway (whole-cell row offsets)
  swayGain: 0.075, // cells of lean per col/s of wind
  swayFlutter: 0.04, // cells of waver per col/s of wind
  swayOmega: 2.2, // rad/s
  swayMax: 2,
  swayCol: 0.25, // sample column (fraction of width): the big left canopy
  swayBendRows: 0.55, // fraction of height where hanging branches bend the most
};

const BIG_U = WIND.gustStrength[1];

export class WindField {
  bw = 0;
  bh = 0;
  /** Total wind per block. */
  u = new Float32Array(0);
  v = new Float32Array(0);
  /** Wind left behind by dragging; decays over time. */
  private mu = new Float32Array(0);
  private mv = new Float32Array(0);
  /** Canopy row offsets in whole cells (−swayMax..swayMax), one per screen row. */
  sway = new Int8Array(0);
  time = 0;
  /** prefers-reduced-motion: no gusts (so no blizzards and no canopy sway); the breeze,
   *  turbulence and the viewer's own drags still work. */
  reducedMotion = false;

  private rows = 0;
  private cols = 0;
  private rng: () => number;
  private nextGust = 0;
  private gustT = -1; // seconds into the current gust, −1 when calm
  private gustLen = 0;
  private gustPeak = 0;
  private gustDir = 1;

  constructor(private readonly seed = 1) {
    this.rng = mulberry32(seed ^ 0x5a17);
  }

  reset(cols: number, rows: number): void {
    this.cols = cols;
    this.rows = rows;
    this.bw = Math.ceil(cols / WIND.block) + 1;
    this.bh = Math.ceil(rows / WIND.block) + 1;
    const n = this.bw * this.bh;
    this.u = new Float32Array(n);
    this.v = new Float32Array(n);
    this.mu = new Float32Array(n);
    this.mv = new Float32Array(n);
    this.sway = new Int8Array(rows);
    this.time = 0;
    this.rng = mulberry32(this.seed ^ 0x5a17);
    this.gustT = -1;
    this.nextGust = this.between(WIND.gustGap);
  }

  /** Signed gust wind speed right now (cols/s), 0 when calm. */
  gustSpeed(): number {
    if (this.gustT < 0 || this.reducedMotion) return 0;
    const t = this.gustT / this.gustLen;
    const a = WIND.gustAttack;
    const env = t < a ? smoothstep(0, a, t) : 1 - smoothstep(a, 1, t);
    return this.gustDir * this.gustPeak * env;
  }

  /** Gust intensity 0..1 (relative to the strongest possible gust). */
  strength(): number {
    return Math.min(1, Math.abs(this.gustSpeed()) / BIG_U);
  }

  update(dt: number): void {
    this.time += dt;
    // Gust scheduling.
    if (this.gustT >= 0) {
      this.gustT += dt;
      if (this.gustT >= this.gustLen) {
        this.gustT = -1;
        this.nextGust = this.between(WIND.gustGap);
      }
    } else if ((this.nextGust -= dt) <= 0) {
      this.gustT = 0;
      this.gustLen = this.between(WIND.gustDuration);
      this.gustPeak = this.between(WIND.gustStrength);
      this.gustDir = this.rng() < WIND.gustRightChance ? 1 : -1;
    }

    const base = WIND.breeze + this.gustSpeed();
    const speed = Math.abs(base);
    const drift = this.time * WIND.turbDrift * (base / 10);
    const lift = Math.abs(this.gustSpeed()) * WIND.gustLift;
    const decay = Math.exp(-dt / WIND.dragDecay);
    const [sx, sy] = WIND.turbScale;
    for (let by = 0; by < this.bh; by++) {
      for (let bx = 0; bx < this.bw; bx++) {
        const i = by * this.bw + bx;
        this.mu[i] *= decay;
        this.mv[i] *= decay;
        const n1 = valueNoise(bx * sx - drift, by * sy + this.time * 0.15, this.seed + 401);
        const n2 = valueNoise(bx * sx - drift + 31.7, by * sy, this.seed + 409);
        this.u[i] = base + (n1 - 0.5) * 2 * WIND.turbulence * speed + this.mu[i];
        this.v[i] = (n2 - 0.5) * 2 * lift + this.mv[i];
      }
    }
    this.updateSway();
  }

  /** Blow air at a cell position with a drag velocity (cells/s). */
  inject(col: number, row: number, vcol: number, vrow: number): void {
    const bx0 = col / WIND.block, by0 = row / WIND.block;
    const R = WIND.dragRadius;
    const reach = Math.ceil(R * 2);
    const inv = 1 / (2 * R * R);
    for (let by = Math.max(0, Math.floor(by0) - reach); by <= Math.min(this.bh - 1, Math.ceil(by0) + reach); by++) {
      for (let bx = Math.max(0, Math.floor(bx0) - reach); bx <= Math.min(this.bw - 1, Math.ceil(bx0) + reach); bx++) {
        const w = Math.exp(-((bx - bx0) ** 2 + (by - by0) ** 2) * inv) * WIND.dragGain;
        const i = by * this.bw + bx;
        this.mu[i] = clamp(this.mu[i] + vcol * w, -WIND.dragMax, WIND.dragMax);
        this.mv[i] = clamp(this.mv[i] + vrow * w, -WIND.dragMax, WIND.dragMax);
      }
    }
  }

  /** Horizontal wind at a (fractional) cell position, cols/s. */
  uAt(col: number, row: number): number {
    return this.sample(this.u, col, row);
  }

  /** Vertical wind at a (fractional) cell position, rows/s (+ = down). */
  vAt(col: number, row: number): number {
    return this.sample(this.v, col, row);
  }

  private sample(f: Float32Array, col: number, row: number): number {
    if (this.bw === 0) return 0;
    const x = clamp(col / WIND.block, 0, this.bw - 1.001);
    const y = clamp(row / WIND.block, 0, this.bh - 1.001);
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = x - x0, fy = y - y0;
    const i = y0 * this.bw + x0;
    const a = f[i], b = f[i + 1], c = f[i + this.bw], d = f[i + this.bw + 1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }

  /** Canopy rows lean with the wind and waver; lower (hanging) rows move the most. */
  private updateSway(): void {
    const col = this.cols * WIND.swayCol;
    const bendRow = Math.max(1, this.rows * WIND.swayBendRows);
    for (let r = 0; r < this.rows; r++) {
      const u = this.uAt(col, r);
      const bend = clamp(r / bendRow, 0.3, 1);
      const waver = Math.sin(this.time * WIND.swayOmega + r * 0.35) * Math.abs(u) * WIND.swayFlutter;
      const off = (u * WIND.swayGain + waver) * bend;
      this.sway[r] = clamp(Math.round(off), -WIND.swayMax, WIND.swayMax);
    }
  }

  private between(range: readonly [number, number]): number {
    return range[0] + this.rng() * (range[1] - range[0]);
  }
}
