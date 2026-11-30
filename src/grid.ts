/**
 * The character grid: every visual element lives in exactly one cell.
 * Pixel <-> cell conversion lives here so no other module does its own rounding.
 */

export interface GridSpec {
  /** Font size in CSS pixels. Cell size is derived from it. */
  fontSize: number;
  /** Cell width as a fraction of font size (monospace glyphs are ~0.6 wide). */
  cellAspect: number;
  /** Line height as a fraction of font size. */
  lineHeight: number;
}

export const DEFAULT_GRID: GridSpec = { fontSize: 10, cellAspect: 0.62, lineHeight: 1.15 };

export class Grid {
  readonly cellW: number;
  readonly cellH: number;
  cols = 0;
  rows = 0;
  /** Per-cell scalar field, row-major. Later stages write wind / light here. */
  field: Float32Array = new Float32Array(0);

  constructor(readonly spec: GridSpec = DEFAULT_GRID) {
    this.cellW = spec.fontSize * spec.cellAspect;
    this.cellH = spec.fontSize * spec.lineHeight;
  }

  /** Recompute dimensions for a viewport in CSS pixels. Returns true if size changed. */
  resize(widthPx: number, heightPx: number): boolean {
    const cols = Math.max(1, Math.floor(widthPx / this.cellW));
    const rows = Math.max(1, Math.floor(heightPx / this.cellH));
    if (cols === this.cols && rows === this.rows) return false;
    this.cols = cols;
    this.rows = rows;
    this.field = new Float32Array(cols * rows);
    return true;
  }

  index(col: number, row: number): number {
    return row * this.cols + col;
  }

  inBounds(col: number, row: number): boolean {
    return col >= 0 && row >= 0 && col < this.cols && row < this.rows;
  }

  /** CSS pixel -> cell coordinate (floored). May be out of bounds. */
  toCell(x: number, y: number): [number, number] {
    return [Math.floor(x / this.cellW), Math.floor(y / this.cellH)];
  }

  /** CSS pixel -> fractional cell position (no flooring), e.g. for pointer velocity. */
  toCellExact(x: number, y: number, out: Float32Array): void {
    out[0] = x / this.cellW;
    out[1] = y / this.cellH;
  }

  /** Cell -> CSS pixel of the cell's top-left corner. */
  toPx(col: number, row: number): [number, number] {
    return [col * this.cellW, row * this.cellH];
  }
}
