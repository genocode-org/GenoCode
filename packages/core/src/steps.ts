// A creature's code as a list of steps, and the changes a hands-on editor makes to it: laying a
// shape where the turtle stands, steering the turtle, taking a step out. Each change is a small
// edit to the text, so the code and the editor stay two views of one creature.

import type { Block, CommandName, Expr, Lay, PartDecl, Stmt } from "./ast.js";
import { check, type CheckResult } from "./checker.js";
import type { Span } from "./source.js";
import { applyEdits, type TextEdit } from "./symbols.js";
import { grow, move, newFrame, turn, type V3 } from "./turtle.js";
import type { ShapeName } from "./values.js";

export type StepKind =
  | "move"
  | "turn"
  | "grow"
  | "shape"
  | "lay"
  | "branch"
  | "mirror"
  | "repeat"
  | "part"
  | "look"
  | "code";

/** One statement of the creature, as a hands-on editor shows it. */
export interface Step {
  /** Where the statement starts in the text: the step's name, as long as the text stays the same. */
  at: number;
  /** The text the step stands for: the statement, and a `shape` line just above a `lay`. */
  span: Span;
  kind: StepKind;
  /** In plain words: "Forward", "Tip up", "Ball". */
  label: string;
  /** What goes with it: "2", "50°", "left and right". */
  detail: string;
  /** The statement's value, when it's written as a plain number. */
  number?: { value: number; span: Span };
  /** The steps inside it. */
  children: Step[];
}

export interface Steps {
  /** The creature's own statements, from the top. */
  main: Step[];
  /** `params` is how many values the part is called with. */
  parts: { name: string; at: number; params: number; steps: Step[] }[];
}

/** A change to the text, and the step the turtle stands at afterwards (undefined: the start). */
export interface StepChange {
  edits: TextEdit[];
  at: number | undefined;
}

/** A press on the turtle pad. */
export type Press =
  | "forward"
  | "back"
  | "left"
  | "right"
  | "up"
  | "down"
  | "roll-left"
  | "roll-right"
  | "bigger"
  | "smaller";

/** How much one press does. */
export interface PressSizes {
  /** How far a move goes. */
  move: number;
  /** Degrees a turn makes. */
  turn: number;
  /** How many times bigger "bigger" makes it. */
  grow: number;
}

/**
 * Where new steps go when the turtle stands in the middle of the list: `"aside"` leaves what comes
 * after it where it is (in a `branch`, when it moves the turtle), `"between"` puts them in the
 * line, so what comes after follows.
 */
export type Placing = "aside" | "between";

const DECLARATIONS: ReadonlySet<Stmt["kind"]> = new Set([
  "Gene",
  "Part",
  "Function",
  "Background",
  "Dance",
  "Variant",
  "Breed",
  "GeneSetting",
  "Pattern",
  "ErrorStmt",
]);

/** Statements that leave the turtle as they found it. */
const KEEPS_TURTLE: ReadonlySet<Stmt["kind"]> = new Set([
  "Branch",
  "Symmetric",
  "Lay",
  "FocusPoint",
  "Print",
]);

const SHAPE_NAMES: ReadonlySet<string> = new Set(["ball", "cube", "cone", "tube", "ring", "donut"]);

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** A plain number as written: `2`, `-50`. */
function plainNumber(e: Expr): number | undefined {
  if (e.kind === "Number") return e.value;
  if (e.kind === "Unary" && e.op === "-" && e.operand.kind === "Number") return -e.operand.value;
  return undefined;
}

/** A number as the engine writes it: at most three decimals. */
export function numberText(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}

// ---------- the list ----------

/** The steps of a creature. */
export function stepsOf(program: CheckResult): Steps {
  const { file, text } = program;
  const parts = file.items
    .filter((s): s is PartDecl => s.kind === "Part")
    .map((p) => ({
      name: p.name,
      at: p.span.start,
      params: p.params.length,
      steps: listOf(p.body.items, text, { shape: undefined }),
    }));
  return { main: listOf(file.items, text, { shape: "ball" }), parts };
}

/** The shape being laid, as far as the text alone tells. */
interface Tracking {
  shape: string | undefined;
}

function listOf(items: readonly Stmt[], text: string, tracking: Tracking): Step[] {
  const steps: Step[] = [];
  for (let i = 0; i < items.length; i++) {
    const s = items[i]!;
    if (DECLARATIONS.has(s.kind)) continue;
    const next = items[i + 1];
    // A `shape` line just above a `lay` is part of that step.
    if (s.kind === "Material" && s.property === "shape" && next?.kind === "Lay") {
      tracking.shape = shapeWritten(s.value);
      const lay = stepOf(next, text, tracking);
      steps.push({ ...lay, span: { start: s.span.start, end: lay.span.end } });
      i++;
      continue;
    }
    steps.push(stepOf(s, text, tracking));
  }
  return steps;
}

function shapeWritten(e: Expr): string | undefined {
  return e.kind === "Name" && SHAPE_NAMES.has(e.name) ? e.name : undefined;
}

function stepOf(s: Stmt, text: string, tracking: Tracking): Step {
  const written = (e: Expr) => text.slice(e.span.start, e.span.end);
  const step = (kind: StepKind, label: string, detail = "", children: Step[] = []): Step => ({
    at: s.span.start,
    span: s.span,
    kind,
    label,
    detail,
    children,
  });
  /** A block's steps. The shape set inside comes back out, except from a branch. */
  const inside = (block: Block, keeps: boolean): Step[] => {
    const inner = { shape: tracking.shape };
    const children = listOf(block.items, text, inner);
    if (!keeps && inner.shape !== tracking.shape) tracking.shape = undefined;
    return children;
  };
  switch (s.kind) {
    case "Command": {
      const n = plainNumber(s.value);
      const numbered = (st: Step): Step =>
        n === undefined ? st : { ...st, number: { value: n, span: s.value.span } };
      const amount = n === undefined ? written(s.value) : numberText(Math.abs(n));
      switch (s.command) {
        case "forward":
        case "back": {
          const backwards = (s.command === "back") !== (n !== undefined && n < 0);
          return numbered(step("move", backwards ? "Back" : "Forward", amount));
        }
        case "move":
          return step("move", "Move", written(s.value));
        case "pitch":
        case "yaw":
        case "roll": {
          const words = {
            pitch: ["Tip down", "Tip up", "Tip"],
            yaw: ["Turn left", "Turn right", "Turn"],
            roll: ["Roll right", "Roll left", "Roll"],
          }[s.command];
          if (n === undefined) return step("turn", words[2]!, written(s.value));
          return numbered(step("turn", words[n < 0 ? 1 : 0]!, `${amount}°`));
        }
        case "grow":
          if (n === undefined) return step("grow", "Stretch", written(s.value));
          return numbered(
            step("grow", Math.abs(n) < 1 ? "Smaller" : "Bigger", `${amount} times the size`),
          );
      }
      return step("code", codeLine(s, text));
    }
    case "Material":
      if (s.property === "shape") {
        tracking.shape = shapeWritten(s.value);
        return step("shape", "Shape", `${written(s.value)} from here on`);
      }
      return step(
        "code",
        capital(s.property === "colour" ? "colour" : s.property),
        written(s.value),
      );
    case "Lay": {
      const label = tracking.shape === undefined ? "Shape" : capital(tracking.shape);
      return step("lay", label, s.block ? "reshaped" : "");
    }
    case "Branch":
      return step("branch", "Side branch", "the turtle comes back after it", inside(s.block, true));
    case "Symmetric": {
      const sides = { x: "left and right", y: "up and down", z: "front and back" }[s.axis];
      return step("mirror", "Mirror", sides, inside(s.block, true));
    }
    case "Repeat":
      return step("repeat", "Repeat", `${written(s.count)} times`, inside(s.block, false));
    case "PartCall": {
      tracking.shape = undefined;
      const args = s.args.length > 0 ? s.args.map(written).join(", ") : "";
      return step("part", `Part ${s.name}`, args);
    }
    case "FocusPoint":
      return step("look", "Look here", "the camera looks at this spot");
    case "If": {
      const children = [
        ...s.branches.flatMap((b) => inside(b.block, false)),
        ...(s.elseBlock ? inside(s.elseBlock, false) : []),
      ];
      return step("code", codeLine(s, text), "", children);
    }
    case "For":
    case "While":
    case "Stroke":
      return step("code", codeLine(s, text), "", inside(s.block, false));
    default:
      return step("code", codeLine(s, text));
  }
}

/** A statement's first line, without the `{` that opens its block. */
function codeLine(s: Stmt, text: string): string {
  const line = text.slice(s.span.start, s.span.end).split("\n")[0]!;
  return line.replace(/\s*\{\s*$/, "").trim();
}

// ---------- finding a step in the tree ----------

interface Found {
  /** The list the statement is in, and its place there. */
  items: readonly Stmt[];
  index: number;
  /** The statement whose block holds the list, if it's inside one. */
  parent: Stmt | undefined;
}

function blocksOf(s: Stmt): Block[] {
  switch (s.kind) {
    case "Part":
    case "Branch":
    case "Symmetric":
    case "Repeat":
    case "For":
    case "While":
    case "Stroke":
      return [s.kind === "Part" ? s.body : s.block];
    case "If":
      return [...s.branches.map((b) => b.block), ...(s.elseBlock ? [s.elseBlock] : [])];
    default:
      return [];
  }
}

function find(items: readonly Stmt[], at: number, parent?: Stmt): Found | undefined {
  for (let index = 0; index < items.length; index++) {
    const s = items[index]!;
    if (s.span.start === at) return { items, index, parent };
    if (at < s.span.start || at >= s.span.end) continue;
    for (const b of blocksOf(s)) {
      const found = find(b.items, at, s);
      if (found) return found;
    }
  }
  return undefined;
}

const runs = (s: Stmt): boolean => !DECLARATIONS.has(s.kind);

/** The step before this one: the one above it in its list, or else the statement it's inside. */
function before(found: Found): number | undefined {
  for (let i = found.index - 1; i >= 0; i--) {
    if (runs(found.items[i]!)) return found.items[i]!.span.start;
  }
  return found.parent && found.parent.kind !== "Part" ? found.parent.span.start : undefined;
}

// ---------- text ----------

/** Where the statement's text ends, with a comment at the end of its line. */
function endOf(s: Stmt): number {
  // A comment after a block's `}` belongs to the block.
  const blocks = s.kind === "Lay" || s.kind === "Reshape" ? [s.block] : blocksOf(s);
  const close = blocks[blocks.length - 1]?.close;
  return Math.max(s.trailing?.span.end ?? s.span.end, close?.span.end ?? 0);
}

/** Where the statement's text starts, with the comments above it. */
const startOf = (s: Stmt): number => s.leading[0]?.span.start ?? s.span.start;

function lineStart(text: string, at: number): number {
  return text.lastIndexOf("\n", at - 1) + 1;
}

/** The spaces at the start of the line `at` is on. */
function indentAt(text: string, at: number): string {
  return /^[ \t]*/.exec(text.slice(lineStart(text, at)))![0];
}

/**
 * Puts `lines` in after the step at `at` (at the start, when undefined). `chosen` is the line the
 * turtle stands at afterwards. With `"aside"`, what follows the step stays where it is: new lines
 * go after the statements that leave the turtle alone, and the rest are put in a `branch`.
 */
function insert(
  program: CheckResult,
  at: number | undefined,
  lines: readonly string[],
  chosen: number,
  placing: Placing,
  restore?: string,
): StepChange | undefined {
  const { file, text } = program;
  const offsetOf = (indent: string) =>
    lines.slice(0, chosen).reduce((sum, l) => sum + indent.length + l.length + 1, 0) +
    indent.length;

  if (at === undefined) {
    const first = file.items.find(runs);
    if (!first) {
      // Nothing runs yet: the first steps go below the creature's line and its description.
      const last = file.description[file.description.length - 1];
      let end = text.indexOf("\n", last?.span.end ?? file.nameSpan.end);
      if (end < 0) end = text.length;
      const code = `\n\n${lines.join("\n")}`;
      return { edits: [{ span: { start: end, end }, text: code }], at: end + 2 + offsetOf("") };
    }
    if (placing === "aside") {
      const found = find(file.items, first.span.start)!;
      return aside(program, { ...found, index: found.index - 1 }, lines, chosen, undefined);
    }
    const start = startOf(first);
    const indent = indentAt(text, start);
    const code = [...lines, ...(restore ? [restore] : [])].map((l) => `${l}\n${indent}`).join("");
    const offset = lines.slice(0, chosen).reduce((sum, l) => sum + l.length + 1 + indent.length, 0);
    return { edits: [{ span: { start, end: start }, text: code }], at: start + offset };
  }

  const found = find(file.items, at);
  if (!found) return undefined;
  if (placing === "aside") return aside(program, found, lines, chosen, found.items[found.index]);
  const s = found.items[found.index]!;
  const end = endOf(s);
  const indent = indentAt(text, s.span.start);
  const all = [...lines, ...(restore ? [restore] : [])];
  return {
    edits: [{ span: { start: end, end }, text: all.map((l) => `\n${indent}${l}`).join("") }],
    at: end + 1 + offsetOf(indent),
  };
}

/** `insert` for `"aside"`: `found.index` is the step the turtle stands at (-1: the start). */
function aside(
  program: CheckResult,
  found: Found,
  lines: readonly string[],
  chosen: number,
  stands: Stmt | undefined,
): StepChange | undefined {
  const { text } = program;
  const followers = found.items.slice(found.index + 1).filter(runs);
  const moving = followers.findIndex((s) => !KEEPS_TURTLE.has(s.kind));
  const offsetOf = (indent: string) =>
    lines.slice(0, chosen).reduce((sum, l) => sum + indent.length + l.length + 1, 0) +
    indent.length;

  if (moving < 0) {
    // Nothing after it moves the turtle: the new lines go at the end, where the turtle still is.
    const last = followers[followers.length - 1] ?? stands;
    if (!last) return undefined;
    const end = endOf(last);
    const indent = indentAt(text, last.span.start);
    return {
      edits: [{ span: { start: end, end }, text: lines.map((l) => `\n${indent}${l}`).join("") }],
      at: end + 1 + offsetOf(indent),
    };
  }

  // What moves the turtle, and everything after it, goes in a branch: the new lines come after.
  const firstMoving = followers[moving]!;
  const lastOne = followers[followers.length - 1]!;
  const from = found.items.indexOf(firstMoving);
  const to = found.items.indexOf(lastOne);
  // A declaration among them can't go in a branch.
  if (found.items.slice(from, to + 1).some((s) => !runs(s))) return undefined;
  const start = startOf(firstMoving);
  const end = endOf(lastOne);
  const line = lineStart(text, start);
  const ownLine = /^[ \t]*$/.test(text.slice(line, start));
  const indent = indentAt(text, start);
  const body = text
    .slice(ownLine ? line : start, end)
    .split("\n")
    .map((l, i) => (l.trim() === "" ? l : `  ${!ownLine && i === 0 ? indent : ""}${l}`))
    .join("\n");
  const head = `${ownLine ? "" : "\n"}${indent}branch {\n${body}\n${indent}}\n`;
  const code = head + lines.map((l) => `${indent}${l}`).join("\n");
  const editStart = ownLine ? line : start;
  return {
    edits: [{ span: { start: editStart, end }, text: code }],
    at: editStart + head.length + offsetOf(indent),
  };
}

/** Takes out the lines the span covers, when nothing else is on them; otherwise just the span. */
function removal(text: string, span: Span): TextEdit {
  const line = lineStart(text, span.start);
  let end = text.indexOf("\n", span.end);
  if (end < 0) end = text.length;
  const alone =
    /^[ \t]*$/.test(text.slice(line, span.start)) && /^[ \t]*$/.test(text.slice(span.end, end));
  if (!alone) return { span, text: "" };
  return { span: { start: line, end: Math.min(text.length, end + 1) }, text: "" };
}

// ---------- changes ----------

/**
 * Lays a shape after the step at `at`. `current` is the shape the turtle would lay there (from a
 * traced build's `turtles`, or `ball` at the start).
 */
export function layShape(
  program: CheckResult,
  at: number | undefined,
  shape: ShapeName,
  current: ShapeName,
  placing: Placing = "aside",
): StepChange | undefined {
  if (shape === current) return insert(program, at, ["lay"], 0, placing);
  // In the line, the shapes after it keep the shape they had.
  const restore = placing === "between" && laysAfter(program, at) ? `shape ${current}` : undefined;
  return insert(program, at, [`shape ${shape}`, "lay"], 1, placing, restore);
}

/** Whether something after the step, in its list, may lay a shape before the shape is set again. */
function laysAfter(program: CheckResult, at: number | undefined): boolean {
  const items = program.file.items;
  const found = at === undefined ? { items, index: -1 } : find(items, at);
  if (!found) return false;
  for (const s of found.items.slice(found.index + 1)) {
    if (!runs(s)) continue;
    if (s.kind === "Material" && s.property === "shape") return false;
    if (s.kind !== "Command" && s.kind !== "Material" && s.kind !== "Rotate") return true;
  }
  return false;
}

interface Turn {
  command: CommandName;
  /** What a press adds to the number (moves and turns) or multiplies it by (growing). */
  by: number;
  times: boolean;
}

function turnOf(press: Press, sizes: PressSizes): Turn {
  switch (press) {
    case "forward":
      return { command: "forward", by: sizes.move, times: false };
    case "back":
      return { command: "forward", by: -sizes.move, times: false };
    case "up":
      return { command: "pitch", by: -sizes.turn, times: false };
    case "down":
      return { command: "pitch", by: sizes.turn, times: false };
    case "left":
      return { command: "yaw", by: sizes.turn, times: false };
    case "right":
      return { command: "yaw", by: -sizes.turn, times: false };
    case "roll-right":
      return { command: "roll", by: sizes.turn, times: false };
    case "roll-left":
      return { command: "roll", by: -sizes.turn, times: false };
    case "bigger":
      return { command: "grow", by: sizes.grow, times: true };
    case "smaller":
      return { command: "grow", by: 1 / sizes.grow, times: true };
  }
}

/**
 * A press on the turtle pad. When the turtle stands at a step of the same kind with a plain
 * number, the press changes that number (and takes the step out when nothing is left of it);
 * otherwise it adds a step after it.
 */
export function press(
  program: CheckResult,
  at: number | undefined,
  what: Press,
  sizes: PressSizes,
  placing: Placing = "aside",
): StepChange | undefined {
  const t = turnOf(what, sizes);
  const found = at === undefined ? undefined : find(program.file.items, at);
  const s = found?.items[found.index];
  if (found && s?.kind === "Command") {
    const n = plainNumber(s.value);
    const same = s.command === t.command || (s.command === "back" && t.command === "forward");
    if (same && n !== undefined) {
      const by = s.command === "back" ? -t.by : t.by;
      const value = t.times ? n * by : n + by;
      const nothing = Math.abs(value - (t.times ? 1 : 0)) < 1e-6;
      if (nothing) return { edits: [removal(program.text, s.span)], at: before(found) };
      return { edits: [{ span: s.value.span, text: numberText(value) }], at };
    }
  }
  return insert(program, at, [`${t.command} ${numberText(t.by)}`], 0, placing);
}

/** Takes the step at `at` out. `span` is the step's (`Step.span`), which may take in a `shape` line. */
export function removeStep(program: CheckResult, at: number, span?: Span): StepChange | undefined {
  const found = find(program.file.items, at);
  if (!found) return undefined;
  const s = found.items[found.index]!;
  const start = Math.min(span?.start ?? s.span.start, s.span.start);
  // A `shape` line that goes with it is the statement just above: the step before is above that.
  const above = start < s.span.start ? { ...found, index: found.index - 1 } : found;
  return { edits: [removal(program.text, { start, end: endOf(s) })], at: before(above) };
}

/** Writes a new number into a step that has one (`Step.number`). */
export function setStepNumber(step: Step, value: number): StepChange | undefined {
  if (!step.number) return undefined;
  return { edits: [{ span: step.number.span, text: numberText(value) }], at: step.at };
}

// ---------- reshaping a laid shape ----------

/** Where something is, which way it faces and its size: a shape within its `lay`, or the turtle. */
export interface Placement {
  position: [number, number, number];
  /** Side (x), up (y) and heading (z), as unit vectors. */
  axes: [[number, number, number], [number, number, number], [number, number, number]];
  size: [number, number, number];
}

function findLay(program: CheckResult, at: number): Lay | undefined {
  const found = find(program.file.items, at);
  const s = found?.items[found.index];
  return s?.kind === "Lay" ? s : undefined;
}

/** A vector written as three plain numbers. */
function plainVector(e: Expr): V3 | undefined {
  if (e.kind !== "Vector") return undefined;
  const [x, y, z] = [plainNumber(e.x), plainNumber(e.y), plainNumber(e.z)];
  return x === undefined || y === undefined || z === undefined ? undefined : [x, y, z];
}

/**
 * How the `lay` at `at` places its shape on the turtle: what its `{ }` block comes to. Undefined
 * when that can't be changed by hand: the block has more in it than moves, turns and growing
 * written with plain numbers, or it mirrors the shape.
 */
export function shapePlacement(program: CheckResult, at: number): Placement | undefined {
  const lay = findLay(program, at);
  if (!lay) return undefined;
  const f = newFrame();
  for (const s of lay.block?.items ?? []) {
    if (s.kind !== "Command") return undefined;
    const n = plainNumber(s.value);
    const v = plainVector(s.value);
    switch (s.command) {
      case "forward":
      case "back":
        if (n === undefined) return undefined;
        move(f, [0, 0, s.command === "back" ? -n : n]);
        break;
      case "move":
        if (v === undefined) return undefined;
        move(f, v);
        break;
      case "pitch":
      case "yaw":
      case "roll":
        if (n === undefined) return undefined;
        turn(f, { pitch: 0, yaw: 1, roll: 2 }[s.command] as 0 | 1 | 2, n);
        break;
      case "grow":
        if (n !== undefined) grow(f, [n, n, n]);
        else if (v !== undefined) grow(f, v);
        else return undefined;
        break;
    }
  }
  if (f.mirrored) return undefined;
  return { position: f.pos, axes: f.ax, size: f.size };
}

const RAD = 180 / Math.PI;

/** The yaw, then pitch, then roll (degrees) that turn the starting axes into these. */
export function turnsOf(axes: Placement["axes"]): { yaw: number; pitch: number; roll: number } {
  const [x, y, z] = axes;
  const sin = Math.max(-1, Math.min(1, -z[1]));
  const pitch = Math.asin(sin) * RAD;
  if (Math.abs(sin) < 0.9999999) {
    return { yaw: Math.atan2(z[0], z[2]) * RAD, pitch, roll: Math.atan2(x[1], y[1]) * RAD };
  }
  // Pointing straight up or down, yaw and roll turn about the same line: all of it goes to yaw.
  return { yaw: Math.atan2(-x[2], x[0]) * RAD, pitch, roll: 0 };
}

/**
 * Writes the `lay` at `at` so its shape is placed this way: `lay { move …; yaw …; pitch …; roll …;
 * grow … }`, leaving out whatever does nothing, down to a plain `lay`.
 */
export function placeShape(
  program: CheckResult,
  at: number,
  placement: Placement,
): StepChange | undefined {
  const lay = findLay(program, at);
  if (!lay) return undefined;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.0005;
  const lines: string[] = [];
  const p = placement.position;
  if (!p.every((n) => near(n, 0))) lines.push(`move (${p.map(numberText).join(", ")})`);
  const turns = turnsOf(placement.axes);
  for (const name of ["yaw", "pitch", "roll"] as const) {
    const degrees = Math.round(turns[name] * 10) / 10;
    if (degrees !== 0) lines.push(`${name} ${numberText(degrees)}`);
  }
  const s = placement.size;
  if (near(s[0], s[1]) && near(s[1], s[2])) {
    if (!near(s[0], 1)) lines.push(`grow ${numberText(s[0])}`);
  } else lines.push(`grow (${s.map(numberText).join(", ")})`);
  let code = "lay";
  if (lines.length > 0) {
    const indent = indentAt(program.text, lay.span.start);
    const one = `lay { ${lines.join("; ")} }`;
    code =
      indent.length + one.length <= 100
        ? one
        : `lay {\n${lines.map((l) => `${indent}  ${l}`).join("\n")}\n${indent}}`;
  }
  return { edits: [{ span: lay.span, text: code }], at };
}

// ---------- grouping steps ----------

/** What a step can be put inside: a side branch, a mirror (left and right), or a repeat. */
export type Wrapper = "branch" | "mirror" | "repeat";

const WRAPPERS: Record<Wrapper, string> = {
  branch: "branch",
  mirror: "symmetric x",
  repeat: "repeat 2",
};

/** Some whole statements of the text: where they start and end, and how far they're indented. */
interface Region {
  start: number;
  end: number;
  indent: string;
  /** Text to put before what replaces them: a line break, when they don't start their line. */
  lead: string;
  /** Their lines, without the indentation. */
  lines: string[];
}

function regionOf(text: string, from: number, to: number): Region {
  const line = lineStart(text, from);
  const ownLine = /^[ \t]*$/.test(text.slice(line, from));
  const indent = indentAt(text, from);
  const lines = text
    .slice(from, to)
    .split("\n")
    .map((l, i) => (i > 0 && l.startsWith(indent) ? l.slice(indent.length) : l));
  return { start: ownLine ? line : from, end: to, indent, lead: ownLine ? "" : "\n", lines };
}

const inset = (lines: readonly string[], by: string): string =>
  lines.map((l) => (l.trim() === "" ? "" : by + l)).join("\n");

/** The statement of a step, and where the step's text starts (it may take in a `shape` line). */
function stepText(
  program: CheckResult,
  at: number,
  span: Span | undefined,
): { s: Stmt; from: number } | undefined {
  const found = find(program.file.items, at);
  const s = found?.items[found.index];
  if (!found || !s) return undefined;
  // A `shape` line that goes with a lay is the statement just above it.
  const above = span && span.start < s.span.start ? found.items[found.index - 1] : undefined;
  return { s, from: startOf(above ?? s) };
}

/**
 * Puts the step at `at` inside a `branch`, a `symmetric x` or a `repeat 2`. A side branch that is
 * mirrored becomes the mirror itself, since each side of a mirror is a branch already. `span` is
 * the step's (`Step.span`).
 */
export function wrapStep(
  program: CheckResult,
  at: number,
  wrapper: Wrapper,
  span?: Span,
): StepChange | undefined {
  const it = stepText(program, at, span);
  if (!it) return undefined;
  const { text } = program;
  if (wrapper === "mirror" && it.s.kind === "Branch") {
    const word = { start: it.s.span.start, end: it.s.span.start + "branch".length };
    return { edits: [{ span: word, text: WRAPPERS.mirror }], at };
  }
  const r = regionOf(text, it.from, endOf(it.s));
  const code = `${r.lead}${r.indent}${WRAPPERS[wrapper]} {\n${inset(r.lines, `${r.indent}  `)}\n${r.indent}}`;
  return {
    edits: [{ span: { start: r.start, end: r.end }, text: code }],
    at: r.start + r.lead.length + r.indent.length,
  };
}

/**
 * Makes the step at `at` a part called `name`: its code moves into `part name { }` at the end of
 * the file, and a call takes its place. For a branch, a mirror or a repeat, what's inside it
 * becomes the part, and the call goes inside. Gives an `error`, in plain words, when it can't.
 */
export function makePart(
  program: CheckResult,
  at: number,
  name: string,
  span?: Span,
): StepChange | { error: string } {
  if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)) {
    return { error: "A name is one word: letters, digits and _, not starting with a digit." };
  }
  const it = stepText(program, at, span);
  if (!it) return { error: "There's no step here to make a part of." };
  const { text } = program;
  let from = it.from;
  let to = endOf(it.s);
  if (it.s.kind === "Branch" || it.s.kind === "Symmetric" || it.s.kind === "Repeat") {
    const items = it.s.block.items;
    if (items.length === 0) return { error: "There's nothing inside it to make a part of." };
    from = startOf(items[0]!);
    to = endOf(items[items.length - 1]!);
  }
  const r = regionOf(text, from, to);
  const gap = text.endsWith("\n") || text === "" ? "\n" : "\n\n";
  const edits: TextEdit[] = [
    { span: { start: r.start, end: r.end }, text: `${r.lead}${r.indent}${name}` },
    {
      span: { start: text.length, end: text.length },
      text: `${gap}part ${name} {\n${inset(r.lines, "  ")}\n}\n`,
    },
  ];
  const made = check(applyEdits(text, edits));
  if (!made.ok) {
    const taken = program.file.items.some(
      (s) => (s.kind === "Part" || s.kind === "Function" || s.kind === "Gene") && s.name === name,
    );
    return {
      error: taken
        ? `There's a ${name} already. Pick another name.`
        : (made.diagnostics.find((d) => d.severity === "error")?.message ??
          "These steps can't be a part by themselves."),
    };
  }
  return { edits, at: r.start + r.lead.length + r.indent.length };
}

/** Uses a part (one called without values) after the step at `at`, as a shape is laid. */
export function usePart(
  program: CheckResult,
  at: number | undefined,
  name: string,
  placing: Placing = "aside",
): StepChange | undefined {
  // A part leaves the turtle where it ends, so by itself it would move what's built after it.
  const lines = placing === "aside" ? ["branch {", `  ${name}`, "}"] : [name];
  return insert(program, at, lines, 0, placing);
}
