// Build: making a creature by hand. The turtle is steered with a pad of buttons (or the arrow
// keys) and shapes are laid where it stands, from a tray. Each press is a small change to the code
// (worked out by @genocode/core), so the code, the steps listed here and the creature stay one.

import {
  branchSlid,
  dropGene,
  geneNameFor,
  layShape,
  makeGene,
  makePart,
  PATTERN_KINDS,
  placeShape,
  press,
  removeStep,
  setGeneRange,
  setLook,
  setStepValue,
  shapePlacement,
  stepLook,
  stepsOf,
  stepValues,
  toRgb,
  usePart,
  wrapStep,
  type BuildResult,
  type CheckResult,
  type LaidShape,
  type LookProperty,
  type LookValue,
  type Placement,
  type Placing,
  type Press,
  type ShapeName,
  type Step,
  type StepChange,
  type Steps,
  type TurtleAt,
  type Wrapper,
} from "@genocode/core";

/** What the handles on a shape do: stretch it, turn it, or slide it. */
export type HandleMode = "stretch" | "turn" | "slide";

const HANDLES: readonly (readonly [HandleMode, string, string, string])[] = [
  [
    "stretch",
    "Stretch",
    "Handles that stretch the chosen shape: drag a knob to make it longer, wider or taller, or the middle for all three. Press again to put the handles away",
    "M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4",
  ],
  [
    "turn",
    "Turn",
    "Handles that turn the chosen shape: drag a ring to turn it about that ring. Press again to put the handles away",
    "M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5",
  ],
  [
    "slide",
    "Slide",
    "Handles that slide the chosen shape off the turtle: drag an arrow to move it that way. Press again to put the handles away",
    "M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3",
  ],
];

export interface BuildHooks {
  /**
   * Makes the change to the code and shows the creature again. `drag` says the change is part of
   * a handle's drag: its first, or a later one. A drag is one step for Undo, and the camera
   * stays still through it.
   */
  apply(change: StepChange, drag?: "first" | "later"): void;
  undo(): void;
  redo(): void;
  /**
   * Where a spot on the screen is for the turtle: how far across, up and along from it. Undefined
   * when the spot isn't on the creature's picture.
   */
  dropPoint(turtle: TurtleAt, x: number, y: number): [number, number, number] | undefined;
  /**
   * Asks for a name for a new part or gene, offering `suggested`. `problem` says what's wrong with a name, if anything. Gives
   * the name, or undefined when the user thinks better of it.
   */
  askName(
    what: "part" | "gene",
    suggested: string,
    problem: (name: string) => string | undefined,
  ): Promise<string | undefined>;
  /** Lights up the code's line at this place; undefined lights none up. */
  mark(at: number | undefined): void;
}

/** How much one press of the pad does. */
const SIZES = { move: 0.5, turn: 15, grow: 1.25 };

/** The turtle before any step: at the middle, facing the viewer. */
const START: TurtleAt = {
  position: [0, 0, 0],
  axes: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  size: [1, 1, 1],
  shape: "ball",
  colour: { type: "colour", h: 0, s: 0, v: 1, a: 1 },
  shine: 0,
};

const icon = (d: string) =>
  `<svg class="ico sm" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" /></svg>`;

const SHAPE_ICONS: Record<ShapeName, string> = {
  ball: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18",
  cube: "M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8",
  cone: "M12 3L5 18c2 3 12 3 14 0z",
  tube: "M6 6c0-3 12-3 12 0v12c0 3-12 3-12 0zM6 6c0 3 12 3 12 0",
  ring: "M12 6c5 0 9 2.7 9 6s-4 6-9 6-9-2.7-9-6 4-6 9-6z",
  donut:
    "M12 5c5.5 0 10 3 10 7s-4.5 7-10 7S2 16 2 12s4.5-7 10-7zM12 10.5c2 0 3.5.7 3.5 1.5s-1.5 1.5-3.5 1.5-3.5-.7-3.5-1.5 1.5-1.5 3.5-1.5z",
};

/** The shapes in the tray, the plainest first. */
const TRAY: readonly ShapeName[] = ["ball", "cube", "cone", "tube", "ring", "donut"];

/** The pad's buttons, row by row, three to a row; null leaves a gap. */
const PAD: (readonly [Press, string, string, string] | null)[] = [
  [
    "roll-left",
    "Roll left",
    "Roll the turtle over to its left, like a plane banking",
    "M3 12a9 9 0 1 0 3-6.7M3 4v5h5",
  ],
  ["up", "Turn up", "Turn the turtle's nose up", "M5 18c0-7 5-12 13-12M13 3l5 3-3 5"],
  [
    "roll-right",
    "Roll right",
    "Roll the turtle over to its right, like a plane banking",
    "M21 12a9 9 0 1 1-3-6.7M21 4v5h-5",
  ],
  ["left", "Turn left", "Turn the turtle to its left", "M18 19c0-7-4-11-12-11M10 4L6 8l4 4"],
  [
    "forward",
    "Forward",
    "Walk the turtle forward, the way its yellow arrow points",
    "M12 20V5M6 11l6-6 6 6",
  ],
  ["right", "Turn right", "Turn the turtle to its right", "M6 19c0-7 4-11 12-11M14 4l4 4-4 4"],
  [
    "smaller",
    "Smaller",
    "Make the turtle smaller: its next steps are shorter and its next shapes smaller",
    "M5 12h14",
  ],
  ["down", "Turn down", "Turn the turtle's nose down", "M5 6c0 7 5 12 13 12M13 21l5-3-3-5"],
  [
    "bigger",
    "Bigger",
    "Make the turtle bigger: its next steps go further and its next shapes are bigger",
    "M12 5v14M5 12h14",
  ],
  null,
  ["back", "Back", "Walk the turtle backward", "M12 4v15M6 13l6 6 6-6"],
];

/** The pad's keys: the arrows, with Shift to turn up and down and to roll, and + and - for size. */
function pressOf(e: KeyboardEvent): Press | undefined {
  switch (e.key) {
    case "ArrowUp":
      return e.shiftKey ? "up" : "forward";
    case "ArrowDown":
      return e.shiftKey ? "down" : "back";
    case "ArrowLeft":
      return e.shiftKey ? "roll-left" : "left";
    case "ArrowRight":
      return e.shiftKey ? "roll-right" : "right";
    case "+":
    case "=":
      return "bigger";
    case "-":
      return "smaller";
    default:
      return undefined;
  }
}

export class BuildView {
  /** The step the turtle stands at: undefined is the start, `"end"` the last step there is. */
  private at: number | undefined | "end" = "end";
  private program: CheckResult | undefined;
  private built: BuildResult | undefined;
  /** The turtle as it's drawn: where it stands. */
  private turtle: TurtleAt | undefined;
  private steps: Steps | undefined;
  private placing: Placing = "aside";
  /** The next step clicked is chosen together with the chosen one, as Shift+click does. */
  private several = false;
  private readonly severalButton = document.createElement("button");
  /** Undefined while the handles are put away: pressing the lit button again does that. */
  private mode: HandleMode | undefined = "stretch";
  private readonly modeButtons = new Map<HandleMode, HTMLButtonElement>();
  /** A handle is being dragged: the changes it has made so far are one step for Undo. */
  private dragged = false;
  /**
   * The shape to put handles on: the turtle that laid it and how its `lay` places it. Undefined
   * when the turtle doesn't stand at a shape, or the shape can't be reshaped by hand.
   */
  held: { turtle: TurtleAt; shape: Placement; mode: HandleMode } | undefined;
  /** What the list was last drawn from. */
  private drawn:
    { text: string | undefined; at: number | undefined; from: number | undefined } | undefined;
  /**
   * When several steps are chosen: the first of them. They run from it down to the step the
   * turtle stands at, in one list.
   */
  private from: number | undefined;
  private readonly list = document.createElement("div");
  private readonly note = document.createElement("p");
  private readonly buttons: HTMLButtonElement[] = [];
  /** The creature's own parts, in the tray after the shapes. */
  private readonly partsTray = document.createElement("span");
  /** The buttons that do something with the chosen step: they wait while the turtle is at the start. */
  private readonly stepButtons: HTMLButtonElement[] = [];

  /**
   * `tools` takes the shape tray, `pad` the turtle's buttons and `steps` the list of steps.
   */
  constructor(
    tools: HTMLElement,
    pad: HTMLElement,
    steps: HTMLElement,
    private readonly details: HTMLElement,
    private readonly hooks: BuildHooks,
  ) {
    // The shapes stand three to a row, so the bar keeps room for the creature's own parts.
    const shapes = document.createElement("span");
    shapes.className = "shape-tray";
    tools.append(shapes);
    for (const shape of TRAY) {
      const name = shape.charAt(0).toUpperCase() + shape.slice(1);
      const b = this.button(
        `${icon(SHAPE_ICONS[shape])}<span class="label">${name}</span>`,
        `Lay a ${shape} where the turtle stands. Or drag it onto the creature, to lay it where you let go`,
        () => this.lay(shape),
      );
      this.draggable(b, name, (offset) => this.lay(shape, offset));
      shapes.append(b);
    }
    const sep = () => Object.assign(document.createElement("span"), { className: "sep" });
    this.partsTray.className = "parts-tray";
    // The handles over what's done with the chosen step, three to a row like the shapes.
    const doing = document.createElement("span");
    doing.className = "doing-tray";
    tools.append(this.partsTray, sep(), doing);
    for (const [mode, label, tip, d] of HANDLES) {
      const b = this.button(`${icon(d)}<span class="label">${label}</span>`, tip, () => {
        this.mode = this.mode === mode ? undefined : mode;
        this.hooks.apply({ edits: [], at: this.standing() });
      });
      this.modeButtons.set(mode, b);
      doing.append(b);
    }
    doing.append(
      sep(),
      this.button(
        icon("M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3"),
        "Undo: take back the last change",
        () => this.hooks.undo(),
        "Undo",
      ),
      this.button(
        icon("M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3"),
        "Redo: do again what Undo took back",
        () => this.hooks.redo(),
        "Redo",
      ),
      sep(),
      this.button(
        `${icon("M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13")}<span class="label">Take out</span>`,
        "Take the chosen step out of the creature",
        () => this.remove(),
      ),
    );

    const title = document.createElement("div");
    title.className = "pad-title";
    title.innerHTML = `<b>Move the turtle</b><span>or arrow keys</span>`;
    const grid = document.createElement("div");
    grid.className = "pad-grid";
    for (const key of PAD) {
      if (!key) {
        const b = this.button(
          `${icon("M9 14L4 9l5-5M4 9h9a7 7 0 0 1 7 7v3")}<span>Go back</span>`,
          "Put the turtle back at the shape laid before this one, and at the start after the first. What you build next starts from there",
          () => this.goBack(),
        );
        b.className = "pad-key";
        grid.append(b);
        continue;
      }
      const [what, label, tip, d] = key;
      const b = this.button(`${icon(d)}<span>${label}</span>`, tip, () => this.press(what));
      b.className = "pad-key";
      grid.append(b);
    }
    pad.append(title, grid);

    const head = document.createElement("div");
    head.className = "steps-head";
    head.innerHTML = `<b>Steps</b><span>what the turtle does, in order</span>`;
    this.severalButton.type = "button";
    this.severalButton.className = "ibtn several";
    this.severalButton.textContent = "Choose several";
    this.severalButton.title =
      "Switch on, then click another step: every step from the chosen one to that one is chosen";
    this.severalButton.setAttribute("aria-pressed", "false");
    this.severalButton.addEventListener("click", () => this.setSeveral(!this.several));
    head.append(this.severalButton);
    this.list.className = "steps-list";
    this.note.className = "steps-note hint";
    const keep = document.createElement("label");
    keep.className = "steps-keep";
    keep.title =
      "When the turtle stands in the middle of the list. On: the steps after it stay where they are, and your new steps start from the turtle as a side branch. Off: your new steps go in between, and the steps after them follow.";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = true;
    box.addEventListener("change", () => (this.placing = box.checked ? "aside" : "between"));
    keep.append(box, " Keep what comes after in place");
    const group = document.createElement("div");
    group.className = "steps-group";
    const wraps: readonly (readonly [Wrapper, string, string])[] = [
      [
        "branch",
        "Make a branch",
        "Put the chosen step in a side branch: the turtle comes back to where it was after it",
      ],
      [
        "mirror",
        "Mirror it",
        "Do the chosen step on the left and on the right, as a mirror would show it",
      ],
      [
        "repeat",
        "Repeat it",
        "Do the chosen step twice. Change the 2 in the code for more, and add a turn or a move inside so the copies don't lie on top of each other",
      ],
    ];
    for (const [wrapper, label, tip] of wraps) {
      const b = this.button(label, tip, () => this.wrap(wrapper));
      this.stepButtons.push(b);
      group.append(b);
    }
    const part = this.button(
      "Make a part",
      "Give the chosen step a name. It then sits beside the shapes, to use again and again, and changing it once changes them all",
      () => void this.part(),
    );
    this.stepButtons.push(part);
    group.append(part);
    steps.append(head, this.list, this.note, group, keep);
  }

  private button(
    html: string,
    title: string,
    action: () => void,
    label?: string,
  ): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = label ? "ibtn icon" : "ibtn";
    b.innerHTML = html;
    b.title = title;
    if (label) b.setAttribute("aria-label", label);
    b.addEventListener("click", action);
    this.buttons.push(b);
    return b;
  }

  /** A new creature is open: the turtle stands at its last step. */
  reset(): void {
    this.at = "end";
    this.drawn = undefined;
  }

  /**
   * Shows the steps of the creature as it was just built (with `trace`), and gives the turtle to
   * draw. Without a program, the code can't be built on just now: the pad waits.
   */
  show(program: CheckResult | undefined, built: BuildResult | undefined): TurtleAt | undefined {
    this.program = program;
    this.built = built;
    this.steps = program ? stepsOf(program) : undefined;
    const at = this.standing();
    for (const b of this.buttons) b.disabled = !program;
    for (const b of this.stepButtons) b.disabled = !program || at === undefined;
    // While a handle is dragged the list stays as it is: only a number in the code is changing.
    const from = this.run()?.several ? this.from : undefined;
    if (
      !this.dragged &&
      (this.drawn?.text !== program?.text || this.drawn?.at !== at || this.drawn?.from !== from)
    ) {
      this.drawn = { text: program?.text, at, from };
      this.draw(at);
      if (program) this.hooks.mark(at);
    }
    for (const [mode, b] of this.modeButtons) {
      b.setAttribute("aria-pressed", String(mode === this.mode));
    }
    this.held = undefined;
    this.turtle = undefined;
    if (!program) return undefined;
    const turtle = at === undefined ? START : built?.turtles?.get(at);
    this.turtle = turtle;
    const step = at === undefined ? undefined : this.all().find((s) => s.at === at);
    if (turtle && step?.kind === "lay" && from === undefined) {
      const shape = shapePlacement(program, step.at);
      if (shape && this.mode) this.held = { turtle, shape, mode: this.mode };
      else {
        this.note.textContent =
          "This shape is placed by a formula, so it has no handles. Change it in the code.";
      }
    }
    return turtle;
  }

  /** A shape of the creature was clicked: the turtle goes to the step that laid it. */
  shapeClicked(shape: LaidShape): void {
    const at = shape.span?.start;
    if (at !== undefined && this.all().some((s) => s.at === at)) this.stand(at);
  }

  /** A handle reshaped the chosen shape; `done` when it was let go. */
  reshape(placement: Placement, done: boolean): void {
    const at = this.standing();
    if (!this.program || at === undefined || !this.held) return;
    const change = placeShape(this.program, at, placement);
    let first = !this.dragged;
    this.dragged = !done;
    let wrote = false;
    if (change && !change.edits.every((e) => this.textAt(e.span) === e.text)) {
      this.at = change.at;
      this.hooks.apply(change, first ? "first" : "later");
      first = false;
      wrote = true;
    }
    if (!done) return;
    // A shape slid off the turtle becomes a side branch, to build on from where it is.
    const now = this.standing();
    const slid =
      this.mode === "slide" && this.program && now !== undefined
        ? branchSlid(this.program, now)
        : undefined;
    if (slid) {
      this.at = slid.at;
      this.hooks.apply(slid, first ? "first" : "later");
    } else if (!wrote) {
      // Let go without a change left to write: the list catches up with the code.
      this.hooks.apply({ edits: [], at });
    }
  }

  private textAt(span: { start: number; end: number }): string {
    return this.program?.text.slice(span.start, span.end) ?? "";
  }

  /** Every step, the ones inside others too. */
  private all(): Step[] {
    const out: Step[] = [];
    const walk = (steps: readonly Step[]) => {
      for (const s of steps) {
        out.push(s);
        walk(s.children);
      }
    };
    if (this.steps) {
      walk(this.steps.main);
      for (const p of this.steps.parts) walk(p.steps);
    }
    return out;
  }

  /** The step the turtle stands at, as a place in the text. One that's gone becomes the last. */
  private standing(): number | undefined {
    if (this.at === undefined || !this.steps) return undefined;
    const at = this.at;
    if (at !== "end" && this.all().some((s) => s.at === at)) return at;
    const main = this.steps.main;
    return main[main.length - 1]?.at;
  }

  private draw(at: number | undefined): void {
    this.list.replaceChildren();
    this.partsTray.replaceChildren();
    this.drawDetails(at);
    for (const p of this.steps?.parts ?? []) {
      const b = this.button(
        `${icon("M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5")}<span class="label"></span>`,
        p.params > 0
          ? `Use your part ${p.name} where the turtle stands. Its values start at 1: click its step to change them`
          : `Use your part ${p.name} where the turtle stands`,
        () => this.use(p.name),
      );
      this.draggable(b, p.name, (offset) => this.use(p.name, offset));
      b.querySelector("span")!.textContent = p.name;
      b.classList.add("own-part");
      // Made afresh with every list, so not kept with the lasting buttons.
      this.buttons.pop();
      this.partsTray.append(b);
    }
    if (!this.steps) {
      this.note.textContent =
        "The code has a problem just now. Put it right in the code, and you can carry on building.";
      return;
    }
    const run = this.run();
    const row = (label: string, detail: string, depth: number, to: number | undefined) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "step";
      b.style.paddingLeft = `${8 + depth * 18}px`;
      b.setAttribute("aria-current", String(to === at));
      if (
        to !== undefined &&
        run?.several &&
        to >= run.first.span.start &&
        to < run.last.span.end
      ) {
        b.classList.add("in-run");
      }
      const dot = document.createElement("i");
      const name = document.createElement("b");
      name.textContent = label;
      const more = document.createElement("span");
      more.textContent = detail;
      b.append(dot, name, more);
      b.title = "Put the turtle here: new steps go in after this one";
      b.addEventListener("click", (e) =>
        e.shiftKey || this.several ? this.extend(to) : this.stand(to),
      );
      this.list.append(b);
    };
    const rows = (steps: readonly Step[], depth: number) => {
      for (const s of steps) {
        row(s.label, s.detail, depth, s.at);
        rows(s.children, depth + 1);
      }
    };
    row("Start", "the turtle begins here", 0, undefined);
    rows(this.steps.main, 0);
    for (const p of this.steps.parts) {
      const h = document.createElement("h3");
      h.textContent = `Part ${p.name}`;
      this.list.append(h);
      rows(p.steps, 0);
    }
    this.note.textContent =
      "The yellow dot is where the turtle stands. Click a step, or a shape of the creature, to put it there. Shift+click another step to choose all the steps between.";
    this.list.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }

  /** Puts the turtle at a step. */
  private stand(at: number | undefined): void {
    this.at = at;
    this.from = undefined;
    this.hooks.apply({ edits: [], at });
  }

  private change(change: StepChange | undefined): void {
    if (!change) {
      this.note.textContent =
        "Build can't put a step here by itself. Add it in the code, or pick another step.";
      return;
    }
    this.at = change.at;
    this.from = undefined;
    this.setSeveral(false);
    this.hooks.apply(change);
  }

  /** Puts the turtle at the shape laid before the step it stands at, or at the start. */
  private goBack(): void {
    const at = this.standing();
    if (at === undefined) return;
    const earlier = this.all().filter((s) => s.kind === "lay" && s.at < at);
    this.stand(earlier[earlier.length - 1]?.at);
  }

  /** The list of steps (the creature's, a part's, or the inside of a step) that holds a step. */
  private listWith(at: number): readonly Step[] | undefined {
    const within = (steps: readonly Step[]): readonly Step[] | undefined => {
      if (steps.some((s) => s.at === at)) return steps;
      for (const s of steps) {
        const found = within(s.children);
        if (found) return found;
      }
      return undefined;
    };
    if (!this.steps) return undefined;
    return within(this.steps.main) ?? this.steps.parts.map((p) => within(p.steps)).find((l) => l);
  }

  private setSeveral(on: boolean): void {
    this.several = on;
    this.severalButton.setAttribute("aria-pressed", String(on));
  }

  /** Chooses every step from the chosen one to this one, when they're in one list. */
  private extend(to: number | undefined): void {
    const at = this.standing();
    const list = at === undefined || to === undefined ? undefined : this.listWith(at);
    const a = list?.findIndex((s) => s.at === (this.run()?.first.at ?? at)) ?? -1;
    const b = list?.findIndex((s) => s.at === to) ?? -1;
    if (!list || a < 0 || b < 0) {
      this.stand(to);
      if (list && to !== undefined) {
        this.note.textContent =
          "Steps can be chosen together when they're at the same level of the list. This one is chosen by itself.";
      }
      return;
    }
    this.from = list[Math.min(a, b)]!.at;
    this.at = list[Math.max(a, b)]!.at;
    this.hooks.apply({ edits: [], at: this.at });
  }

  /** The chosen steps: from the first to the last, which is where the turtle stands. */
  private run(): { first: Step; last: Step; several: boolean } | undefined {
    const at = this.standing();
    if (at === undefined) return undefined;
    const list = this.listWith(at);
    const last = list?.find((s) => s.at === at);
    if (!list || !last) return undefined;
    const first = list.find((s) => s.at === this.from);
    if (!first || list.indexOf(first) >= list.indexOf(last)) {
      return { first: last, last, several: false };
    }
    return { first, last, several: true };
  }

  private lay(shape: ShapeName, offset?: [number, number, number]): void {
    if (!this.program) return;
    const at = this.standing();
    const current = at === undefined ? "ball" : (this.built?.turtles?.get(at)?.shape ?? "ball");
    this.change(layShape(this.program, at, shape, current, this.placing, offset));
  }

  /**
   * Lets a button of the tray be dragged onto the creature: `drop` gets where it was let go, as
   * far across, up and along from the turtle. A plain click still does what the button does.
   */
  private draggable(
    b: HTMLButtonElement,
    label: string,
    drop: (offset: [number, number, number]) => void,
  ): void {
    let from: { x: number; y: number } | undefined;
    let ghost: HTMLElement | undefined;
    const end = () => {
      from = undefined;
      ghost?.remove();
      ghost = undefined;
    };
    b.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || b.disabled) return;
      from = { x: e.clientX, y: e.clientY };
      b.setPointerCapture(e.pointerId);
    });
    b.addEventListener("pointermove", (e) => {
      if (!from) return;
      if (!ghost && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 8) return;
      if (!ghost) {
        ghost = document.createElement("div");
        ghost.className = "drag-ghost";
        ghost.textContent = label;
        document.body.append(ghost);
      }
      ghost.style.left = `${e.clientX}px`;
      ghost.style.top = `${e.clientY}px`;
    });
    b.addEventListener("pointerup", (e) => {
      const dragged = ghost !== undefined;
      end();
      if (!dragged) return;
      // The click that follows a drag isn't a click on the button.
      b.addEventListener("click", (c) => c.stopImmediatePropagation(), {
        once: true,
        capture: true,
      });
      const turtle = this.turtle;
      const offset = turtle && this.hooks.dropPoint(turtle, e.clientX, e.clientY);
      if (offset) drop(offset.map((n) => Math.round(n * 100) / 100) as [number, number, number]);
    });
    b.addEventListener("pointercancel", end);
    // A finger dragging a shape isn't pushing the row of tools along.
    b.style.touchAction = "none";
  }

  private press(what: Press): void {
    if (!this.program) return;
    this.change(press(this.program, this.standing(), what, SIZES, this.placing));
  }

  /** The chosen step's numbers, each with its gene switch, in the panel beside the creature. */
  private drawDetails(at: number | undefined): void {
    const box = this.details;
    box.replaceChildren();
    const say = (text: string) => {
      const p = document.createElement("p");
      p.className = "hint";
      p.textContent = text;
      box.append(p);
    };
    const program = this.program;
    const step = at === undefined ? undefined : this.all().find((s) => s.at === at);
    const run = this.run();
    if (program && run?.several) {
      say(
        "Several steps are chosen. Make a branch, Mirror it, Repeat it, Make a part and Take out work on all of them together.",
      );
      return;
    }
    if (!program || !step) {
      say("Lay a shape, or click a step or a shape, and its numbers show here.");
      return;
    }
    const title = document.createElement("div");
    title.className = "step-title";
    title.textContent = step.detail ? `${step.label} · ${step.detail}` : step.label;
    box.append(title);
    const values = stepValues(program, step.at);
    if (values.length === 0) {
      say(
        step.kind === "lay"
          ? "This shape is placed by a formula. Change it in the code."
          : "This step has no numbers to change here.",
      );
      return;
    }
    for (const v of values) {
      const row = document.createElement("div");
      row.className = "step-value";
      const top = document.createElement("label");
      const name = document.createElement("span");
      name.textContent = v.label;
      const input = document.createElement("input");
      if (v.value === undefined) {
        // A formula: shown as it's written, and changed in the code.
        input.type = "text";
        input.value = v.text;
        input.disabled = true;
        input.title = "Worked out by a formula. Change it in the code.";
      } else {
        input.type = "number";
        input.step = v.whole ? "1" : "any";
        input.value = String(v.value);
        input.addEventListener("change", () => {
          const n = Number(input.value);
          if (input.value.trim() === "" || !Number.isFinite(n)) return;
          this.change(setStepValue(program, step.at, v.key, n));
        });
      }
      top.append(name, input);
      row.append(top);
      if (v.value !== undefined) {
        const on = v.gene !== undefined;
        const gene = document.createElement("button");
        gene.type = "button";
        gene.className = "gene-switch";
        gene.setAttribute("role", "switch");
        gene.setAttribute("aria-checked", String(on));
        gene.setAttribute("aria-label", `${v.label} is a gene`);
        gene.title = on
          ? "A gene: mutating, breeding and morphing can change it. Switch off to make it a plain number again."
          : "Make this number a gene, so mutating, breeding and morphing can change it";
        gene.innerHTML = "<i></i><span>gene</span>";
        gene.addEventListener("click", () => void this.switchGene(step.at, v.key, on));
        row.append(gene);
      }
      box.append(row);
      if (v.gene) box.append(this.geneRange(program, step.at, v.gene, v.range));
    }
    say("Switch gene on for a number, and mutating, breeding and morphing may change it.");
    this.drawLook(box, program, step);
  }

  /** A gene's name and its range, which can be changed. */
  private geneRange(
    program: CheckResult,
    at: number,
    gene: string,
    range: [number, number] | undefined,
  ): HTMLElement {
    const more = document.createElement("div");
    more.className = "hint step-gene";
    if (!range) {
      more.textContent = `Gene ${gene}`;
      return more;
    }
    const end = (n: number, label: string) => {
      const input = document.createElement("input");
      input.type = "number";
      input.step = "any";
      input.value = String(n);
      input.setAttribute("aria-label", label);
      input.title = label;
      return input;
    };
    const from = end(range[0], `The least ${gene} can be`);
    const to = end(range[1], `The most ${gene} can be`);
    const changed = () => {
      const [a, b] = [Number(from.value), Number(to.value)];
      if (from.value.trim() === "" || to.value.trim() === "") return;
      const made = setGeneRange(program, gene, a, b);
      if ("error" in made) {
        this.note.textContent = made.error;
        from.value = String(range[0]);
        to.value = String(range[1]);
        return;
      }
      // The turtle stays at the step: the gene's line is above it, so the step moves along.
      const by = made.edits
        .filter((e) => e.span.end <= at)
        .reduce((sum, e) => sum + e.text.length - (e.span.end - e.span.start), 0);
      this.change({ edits: made.edits, at: at + by });
    };
    from.addEventListener("change", changed);
    to.addEventListener("change", changed);
    more.append(`Gene ${gene} can go from `, from, " to ", to);
    return more;
  }

  /** The colour, shine and texture of the chosen shape. */
  private drawLook(box: HTMLElement, program: CheckResult, step: Step): void {
    const look = stepLook(program, step.at, step.span);
    const turtle = this.built?.turtles?.get(step.at);
    if (!look || !turtle) return;
    const set = (property: LookProperty, text: string) =>
      this.change(setLook(program, step.at, property, text, step.span));
    const row = (label: string, control: HTMLElement, fixed: LookValue) => {
      const r = document.createElement("label");
      r.className = "step-value step-look";
      const name = document.createElement("span");
      name.textContent = label;
      r.append(name);
      if (fixed.fixed) {
        // Set by a gene or a formula: shown as written.
        const code = document.createElement("code");
        code.textContent = fixed.text ?? "";
        code.title = "Set by a gene or a formula. Change it under Genes or in the code.";
        r.append(code);
      } else r.append(control);
      box.append(r);
    };
    const title = document.createElement("h2");
    title.textContent = "Its look";
    box.append(title);

    const [r, g, b] = toRgb(turtle.colour);
    const hex = (n: number) =>
      Math.round(Math.max(0, Math.min(1, n)) * 255)
        .toString(16)
        .padStart(2, "0");
    const colour = document.createElement("input");
    colour.type = "color";
    colour.value = `#${hex(r)}${hex(g)}${hex(b)}`;
    colour.title = "Pick this shape's colour";
    colour.addEventListener("change", () => set("colour", colour.value));
    row("Colour", colour, look.colour);

    const shine = document.createElement("input");
    shine.type = "range";
    shine.min = "0";
    shine.max = "1";
    shine.step = "0.05";
    shine.value = String(turtle.shine);
    shine.title = "How shiny this shape is: dull on the left, glossy on the right";
    shine.addEventListener("change", () => set("shine", shine.value));
    row("Shine", shine, look.shine);

    const texture = document.createElement("select");
    texture.title = "A pattern drawn on this shape, in its colour";
    const kinds = ["none", ...PATTERN_KINDS];
    const current = look.texture.kind ?? "none";
    for (const kind of kinds.includes(current) ? kinds : [...kinds, current]) {
      const o = document.createElement("option");
      o.value = kind;
      o.textContent = kind === "none" ? "No pattern" : kind.charAt(0).toUpperCase() + kind.slice(1);
      o.selected = kind === current;
      texture.append(o);
    }
    texture.addEventListener("change", () =>
      set(
        "texture",
        texture.value === "none"
          ? "none"
          : `pattern(${texture.value}, ${Math.round(turtle.colour.h)}, 1)`,
      ),
    );
    row("Pattern", texture, look.texture);
    const p = document.createElement("p");
    p.className = "hint";
    p.textContent =
      "Like the shape itself, a look stays for the shapes laid after this one, until one of them sets its own.";
    box.append(p);
  }

  private async switchGene(at: number, key: string, on: boolean): Promise<void> {
    const program = this.program;
    if (!program) return;
    if (on) {
      this.change(dropGene(program, at, key));
      return;
    }
    const made = (name: string) => makeGene(program, at, key, name);
    const name = await this.hooks.askName("gene", geneNameFor(program, at, key), (n) => {
      const m = made(n);
      return "error" in m ? m.error : undefined;
    });
    // The code may have changed while the name was asked for.
    if (!name || this.program !== program) return;
    const m = made(name);
    if (!("error" in m)) this.change(m);
  }

  private use(name: string, offset?: [number, number, number]): void {
    if (!this.program) return;
    this.change(usePart(this.program, this.standing(), name, this.placing, offset));
  }

  /** The chosen step, when the turtle isn't at the start. */
  private chosen(): Step | undefined {
    const at = this.standing();
    return at === undefined ? undefined : this.all().find((s) => s.at === at);
  }

  private wrap(wrapper: Wrapper): void {
    const run = this.run();
    if (!this.program || !run) return;
    this.change(wrapStep(this.program, run.first.at, wrapper, run.first.span, run.last.at));
  }

  private async part(): Promise<void> {
    const run = this.run();
    const program = this.program;
    if (!program || !run) return;
    const made = (name: string) =>
      makePart(program, run.first.at, name, run.first.span, run.last.at);
    const name = await this.hooks.askName("part", "", (n) => {
      const m = made(n);
      return "error" in m ? m.error : undefined;
    });
    // The code may have changed while the name was asked for.
    if (!name || this.program !== program) return;
    const m = made(name);
    if (!("error" in m)) this.change(m);
  }

  private remove(): void {
    const run = this.run();
    if (!this.program || !run) return;
    this.change(removeStep(this.program, run.first.at, run.first.span, run.last.at));
  }

  /** A key pressed while building, outside the code. True when it did something. */
  key(e: KeyboardEvent): boolean {
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) this.hooks.undo();
      else if (k === "y" || (k === "z" && e.shiftKey)) this.hooks.redo();
      else return false;
      return true;
    }
    if (e.altKey) return false;
    if (e.key === "Delete" || e.key === "Backspace") {
      this.remove();
      return true;
    }
    const what = pressOf(e);
    if (!what) return false;
    this.press(what);
    return true;
  }
}
