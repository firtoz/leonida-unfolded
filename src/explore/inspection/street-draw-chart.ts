export type StreetSceneDraws = {
  terrain: number;
  foliage: number;
  meshes: number;
  decals: number;
  water: number;
  sky: number;
};

export function emptyStreetSceneDraws(): StreetSceneDraws {
  return { terrain: 0, foliage: 0, meshes: 0, decals: 0, water: 0, sky: 0 };
}

const series = [
  ["terrain", "Terrain", "#ffc353"],
  ["foliage", "Foliage", "#75d893"],
  ["meshes", "Meshes", "#89baff"],
  ["decals", "Decals", "#e8a5e4"],
  ["water", "Water", "#65dbe9"],
  ["sky", "Sky", "#dedce9"],
] as const;
const historyLength = 180;
const redrawInterval = 100;

export class StreetDrawChart {
  private readonly history: StreetSceneDraws[] = [];
  private readonly values: HTMLElement[];
  private timer = 0;
  private readonly context: CanvasRenderingContext2D | null;

  constructor(
    private readonly panel: HTMLElement,
    private readonly canvas: HTMLCanvasElement,
    private readonly summary: HTMLElement,
    legend: HTMLElement,
  ) {
    this.context = canvas.getContext("2d");
    this.values = series.map(([, name, color]) => {
      const label = document.createElement("li");
      label.style.color = color;
      const value = document.createElement("span");
      label.append(name, " ", value);
      legend.append(label);
      return value;
    });
  }

  setEnabled(enabled: boolean) {
    this.panel.hidden = !enabled;
    clearTimeout(this.timer);
    this.timer = 0;
    this.history.length = 0;
    if (enabled) this.paint();
  }

  frame = (counts: Readonly<StreetSceneDraws>) => {
    if (this.panel.hidden) return;
    this.history.push({ ...counts });
    if (this.history.length > historyLength) this.history.shift();
    if (!this.timer) this.timer = window.setTimeout(this.paint, redrawInterval);
  };

  private paint = () => {
    this.timer = 0;
    const { context, canvas, history } = this;
    if (!context) return;
    const { width, height } = canvas;
    context.clearRect(0, 0, width, height);
    const total = (row: StreetSceneDraws) => series.reduce((sum, [key]) => sum + row[key], 0);
    const peak = history.reduce((max, row) => Math.max(max, total(row)), 0);
    const last = history.at(-1);
    this.summary.textContent = last ? `${total(last)} · peak ${peak}` : "Waiting for frame";
    for (const [i, [key]] of series.entries())
      this.values[i].textContent = last ? String(last[key]) : "–";
    const frameWidth = width / historyLength;
    for (const [i, frame] of history.entries()) {
      let y = height;
      for (const [key, , color] of series) {
        const bar = (frame[key] / Math.max(1, peak)) * height;
        y -= bar;
        context.fillStyle = color;
        context.fillRect(width - (history.length - i) * frameWidth, y, frameWidth, bar);
      }
    }
  };
}
