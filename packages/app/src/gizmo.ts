// The gizmo in Build: which way the turtle's x, y and z go, as seen from where the camera is, and
// how far `forward 1` takes it in squares of the floor.

import type { TurtleAt } from "@genocode/core";

/** The turtle's axes as they look on the screen: right, up, and towards the viewer, 1 long. */
export type AxesOnScreen = readonly (readonly [number, number, number])[];

/** Each axis: its letter, what it is to the turtle, and its colour, the same as its handle's. */
const AXES = [
  ["x", "side", "var(--axis-x)"],
  ["y", "up", "var(--axis-y)"],
  ["z", "forward", "var(--axis-z)"],
] as const;

const REACH = 34;

/** "forward 1 = 2 squares". */
export function squaresText(turtle: TurtleAt, square: number): string {
  const n = Number((Math.abs(turtle.size[2]) / square).toPrecision(2));
  return `forward 1 = ${n} ${n === 1 ? "square" : "squares"}`;
}

export class Gizmo {
  private readonly svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  private readonly size = document.createElement("span");
  private last = "";

  constructor(private readonly box: HTMLElement) {
    this.svg.setAttribute("viewBox", "-48 -48 96 96");
    this.svg.setAttribute("aria-hidden", "true");
    const key = document.createElement("span");
    AXES.forEach(([letter, what, colour], i) => {
      const b = document.createElement("b");
      b.textContent = letter;
      b.style.color = colour;
      key.append(i > 0 ? " · " : "", b, ` ${what}`);
    });
    box.append(this.svg, key, this.size);
  }

  /** Shows the turtle's axes; without a turtle, shows nothing. */
  show(turtle: TurtleAt | undefined, axes: AxesOnScreen, square: number | undefined): void {
    this.box.hidden = turtle === undefined;
    if (!turtle) return;
    this.size.textContent = square === undefined ? "" : squaresText(turtle, square);
    // The one pointing most towards the viewer is drawn last, over the others.
    const arms = AXES.map(([letter, , colour], i) => ({ letter, colour, to: axes[i]! }))
      .sort((a, b) => a.to[2] - b.to[2])
      .map(({ letter, colour, to }) => {
        const x = (to[0] * REACH).toFixed(1);
        const y = (-to[1] * REACH).toFixed(1);
        // A full disc points towards the viewer, a hollow one away.
        const away = to[2] < -0.05;
        return (
          `<g style="--axis: ${colour}"${away ? ' class="away"' : ""}>` +
          `<line x2="${x}" y2="${y}" /><circle cx="${x}" cy="${y}" r="10" />` +
          `<text x="${x}" y="${y}" dy="0.33em">${letter}</text></g>`
        );
      })
      .join("");
    if (arms !== this.last) this.svg.innerHTML = this.last = arms;
  }
}
