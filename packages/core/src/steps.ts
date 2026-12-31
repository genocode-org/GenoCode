// A creature's code as a list of steps, and the changes a hands-on editor makes to it: laying a
// shape where the turtle stands, steering the turtle, taking a step out. Each change is a small
// edit to the text, so the code and the editor stay two views of one creature.
//
// Not settled yet: any release may change these functions, also after 1.0.

import {
  commandWords,
  turnSign,
  type Block,
  type Command,
  type CommandName,
  type Expr,
  type GeneDecl,
  type Lay,
  type Material,
  type PartDecl,
  type Stmt,
  type TurnWay,
} from "./ast.js";
import { NAMED_COLOURS } from "./colour.js";
import type { GeneInfo } from "./genes.js";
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
  /** In plain words: "Forward", "Turn up", "Ball". */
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
  "Shuffle",
  "Use",
  "Kit",
  "ErrorStmt",
]);

/** Statements that leave the turtle as they found it. */
const KEEPS_TURTLE: ReadonlySet<Stmt["kind"]> = new Set([
  "Branch",
  "Symmetric",
  "Lay",
  "FocusPoint",
  "Camera",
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

// ---------- turns ----------

/** A turn's words: `turn up`, `roll left`, or `pitch`, `yaw` and `roll`, which have no `way`. */
type TurnWords = { command: "pitch" | "yaw" | "roll"; way: TurnWay | undefined };

/** The words Build writes for a turn that has none yet, for a number that isn't negative. */
const NEW_TURNS = {
  yaw: { command: "yaw", way: "left" },
  pitch: { command: "pitch", way: "up" },
  roll: { command: "roll", way: "right" },
} as const satisfies Record<TurnWords["command"], TurnWords>;

const OPPOSITE: Record<TurnWay, TurnWay> = { up: "down", down: "up", left: "right", right: "left" };

function turnWords(s: Command): TurnWords | undefined {
  if (s.command !== "pitch" && s.command !== "yaw" && s.command !== "roll") return undefined;
  return { command: s.command, way: s.way };
}

const wordsOf = (t: TurnWords): string =>
  commandWords(t.way ? { command: t.command, way: t.way } : { command: t.command });

const signOf = (t: TurnWords): number =>
  turnSign(t.way ? { command: t.command, way: t.way } : { command: t.command });

/**
 * A turn by `n` in these words. With a direction word, a negative number turns into the opposite
 * word: `turn up -10` is written `turn down 10`.
 */
function turnBy(t: TurnWords, n: number): { turn: TurnWords; n: number } {
  return t.way && n < 0 ? { turn: { ...t, way: OPPOSITE[t.way] }, n: -n } : { turn: t, n };
}

/**
 * Which way a turn by `n` goes, in the everyday words: `pitch 30` turns down, and so does
 * `turn up -30`. Without `n` (a formula), the way it goes when the formula isn't negative.
 */
function everyday(t: TurnWords, n = 1): string {
  const own = NEW_TURNS[t.command];
  return wordsOf(turnBy(own, (n < 0 ? -1 : 1) * signOf(t) * signOf(own)).turn);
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
    // The `shape`, `colour` and other look lines just above a `lay` are part of that step.
    let j = i;
    while (items[j]?.kind === "Material") j++;
    const next = items[j];
    if (j > i && next?.kind === "Lay") {
      for (const m of items.slice(i, j)) {
        if (m.kind === "Material" && m.property === "shape") tracking.shape = shapeWritten(m.value);
      }
      const lay = stepOf(next, text, tracking);
      steps.push({ ...lay, span: { start: s.span.start, end: lay.span.end } });
      i = j;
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
          const words = capital(everyday(turnWords(s)!, n));
          return numbered(step("turn", words, n === undefined ? amount : `${amount}°`));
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
      return step("code", capital(s.property), `${written(s.value)} from here on`);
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
    case "Camera":
      return step("look", "Camera", "the camera stands at this spot");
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
      // Below the kits it uses, too.
      const uses = file.items.filter((s) => s.kind === "Use");
      const above = uses.length > 0 ? endOf(uses[uses.length - 1]!) : undefined;
      let end = text.indexOf("\n", above ?? last?.span.end ?? file.nameSpan.end);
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
 * traced build's `turtles`, or `ball` at the start). With `offset`, the shape is laid that far from
 * the turtle (across, up and along, as `move` takes them), in a side branch.
 */
export function layShape(
  program: CheckResult,
  at: number | undefined,
  shape: ShapeName,
  current: ShapeName,
  placing: Placing = "aside",
  offset?: readonly [number, number, number],
): StepChange | undefined {
  if (offset) {
    // Dropped away from the turtle: a side branch that moves there first.
    const lines = [
      "branch {",
      `  move (${offset.map(numberText).join(", ")})`,
      ...(shape === current ? [] : [`  shape ${shape}`]),
      "  lay",
      "}",
    ];
    const change = insert(program, at, lines, lines.length - 2, placing);
    // The turtle stands at the lay, past the two spaces it's set in by.
    return change && { ...change, at: change.at === undefined ? undefined : change.at + 2 };
  }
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

/** Writes a number into a command, at `span`: a turn's direction word follows its sign. */
function numberEdit(s: Command, span: Span, value: number): TextEdit {
  const words = turnWords(s);
  if (!words) return { span, text: numberText(value) };
  const { turn, n } = turnBy(words, value);
  if (turn.way === words.way) return { span, text: numberText(n) };
  return {
    span: { start: s.span.start, end: span.end },
    text: `${wordsOf(turn)} ${numberText(n)}`,
  };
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
  const turned = t.command === "pitch" || t.command === "yaw" || t.command === "roll";
  const found = at === undefined ? undefined : find(program.file.items, at);
  const s = found?.items[found.index];
  if (found && s?.kind === "Command") {
    const n = plainNumber(s.value);
    const same = s.command === t.command || (s.command === "back" && t.command === "forward");
    if (same && n !== undefined) {
      const by = s.command === "back" ? -t.by : t.by * turnSign(s);
      const value = t.times ? n * by : n + by;
      const nothing = Math.abs(value - (t.times ? 1 : 0)) < 1e-6;
      if (nothing) return { edits: [removal(program.text, s.span)], at: before(found) };
      return { edits: [numberEdit(s, s.value.span, value)], at };
    }
  }
  let line = `${t.command} ${numberText(t.by)}`;
  if (turned) {
    const own = NEW_TURNS[t.command as TurnWords["command"]];
    const { turn, n } = turnBy(own, t.by * signOf(own));
    line = `${wordsOf(turn)} ${numberText(n)}`;
  }
  return insert(program, at, [line], 0, placing);
}

/** Takes the step at `at` out. `span` is the step's (`Step.span`), which may take in a `shape` line. */
export function removeStep(
  program: CheckResult,
  at: number,
  span?: Span,
  last?: number,
): StepChange | undefined {
  const it = stepText(program, at, span, last);
  if (!it) return undefined;
  return {
    edits: [removal(program.text, { start: it.from, end: it.to })],
    at: before(it.first),
  };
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
function plainPlacement(program: CheckResult, at: number): Placement | undefined {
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
        turn(f, { pitch: 0, yaw: 1, roll: 2 }[s.command] as 0 | 1 | 2, n * turnSign(s));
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

/**
 * The statement of a step, and where the step's text starts (it may take in a `shape` line) and
 * ends. With `last`, the text runs on through the step there, further down the same list: `several`
 * steps, which must all be statements that run.
 */
function stepText(
  program: CheckResult,
  at: number,
  span: Span | undefined,
  last?: number,
): { s: Stmt; from: number; to: number; several: boolean; first: Found } | undefined {
  const found = find(program.file.items, at);
  const s = found?.items[found.index];
  if (!found || !s) return undefined;
  // The look lines that go with a lay are the statements just above it.
  let index = span ? found.items.findIndex((x) => x.span.start === span.start) : found.index;
  if (index < 0 || index > found.index) index = found.index;
  const first = { ...found, index };
  const from = startOf(found.items[index]!);
  if (last === undefined || last === at) return { s, from, to: endOf(s), several: false, first };
  const end = found.items.findIndex((x) => x.span.start === last);
  if (end < found.index) return undefined;
  const run = found.items.slice(index, end + 1);
  if (!run.every(runs)) return undefined;
  return { s, from, to: endOf(found.items[end]!), several: true, first };
}

/**
 * Puts the step at `at` inside a `branch`, a `symmetric x` or a `repeat 2`. A side branch that is
 * mirrored becomes the mirror itself, since each side of a mirror is a branch already. `span` is
 * the step's (`Step.span`). With `last`, the steps from this one through the one there, further
 * down the same list, all go inside together.
 */
export function wrapStep(
  program: CheckResult,
  at: number,
  wrapper: Wrapper,
  span?: Span,
  last?: number,
): StepChange | undefined {
  const it = stepText(program, at, span, last);
  if (!it) return undefined;
  const { text } = program;
  if (wrapper === "mirror" && it.s.kind === "Branch" && !it.several) {
    const word = { start: it.s.span.start, end: it.s.span.start + "branch".length };
    return { edits: [{ span: word, text: WRAPPERS.mirror }], at };
  }
  const r = regionOf(text, it.from, it.to);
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
  last?: number,
): StepChange | { error: string } {
  if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)) {
    return { error: "A name is one word: letters, digits and _, not starting with a digit." };
  }
  const it = stepText(program, at, span, last);
  if (!it) return { error: "There's no step here to make a part of." };
  const { text } = program;
  let from = it.from;
  let to = it.to;
  if (
    !it.several &&
    (it.s.kind === "Branch" || it.s.kind === "Symmetric" || it.s.kind === "Repeat")
  ) {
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
  offset?: readonly [number, number, number],
): StepChange | undefined {
  // A part that takes values starts with 1 for each, to be changed afterwards.
  const params = program.parts.get(name)?.params.length ?? 0;
  const call = params > 0 ? `${name}(${Array(params).fill("1").join(", ")})` : name;
  if (offset) {
    const move = `  move (${offset.map(numberText).join(", ")})`;
    return insert(program, at, ["branch {", move, `  ${call}`, "}"], 0, placing);
  }
  // A part leaves the turtle where it ends, so by itself it would move what's built after it.
  const lines = placing === "aside" ? ["branch {", `  ${call}`, "}"] : [call];
  return insert(program, at, lines, 0, placing);
}

// ---------- a step's values, and genes ----------

/** One number of a step, as a hands-on editor shows it. */
export interface StepValue {
  /** Names the value within its step. */
  key: string;
  /** In plain words: "How far", "Wide". */
  label: string;
  /** As it's written: a number, a gene's name or a formula. */
  text: string;
  /** What it comes to, when it's a plain number or a number gene. */
  value?: number;
  /** The gene it is, by full name. */
  gene?: string;
  /** The gene's range. */
  range?: [number, number];
  /** Only whole numbers make sense, as for how many times to repeat. */
  whole?: boolean;
}

interface Slot {
  key: string;
  label: string;
  text: string;
  value: number | undefined;
  gene: GeneInfo | undefined;
  /** Where it's written, when it is. */
  span: Span | undefined;
  whole?: boolean;
  /** A turn, in degrees: the words it's written with. The value is the number after them. */
  turn?: TurnWords;
}

/** The number gene a name stands for, if it does. */
function geneNamed(program: CheckResult, e: Expr): GeneInfo | undefined {
  if (e.kind !== "Name") return undefined;
  const ref = program.references.find((r) => r.span.start === e.span.start);
  if (!ref) return undefined;
  return program.genes.find(
    (g) => g.decl?.nameSpan.start === ref.declaration.start && g.kind === "number",
  );
}

function slot(program: CheckResult, key: string, label: string, e: Expr): Slot {
  const n = plainNumber(e);
  if (n !== undefined) {
    return { key, label, text: numberText(n), value: n, gene: undefined, span: e.span };
  }
  const gene = geneNamed(program, e);
  const text = program.text.slice(e.span.start, e.span.end);
  const value = gene && typeof gene.value === "number" ? gene.value : undefined;
  return { key, label, text, value, gene, span: e.span };
}

const unwritten = (key: string, label: string, n: number): Slot => ({
  key,
  label,
  text: numberText(n),
  value: n,
  gene: undefined,
  span: undefined,
});

const LAY_ORDER = ["move", "yaw", "pitch", "roll", "grow"];

/** "Turned up", "Rolled left": how a laid shape is turned. */
const turnedLabel = (t: TurnWords): string => capital(everyday(t)).replace(/^(Turn|Roll)/, "$1ed");

/** A slot of a lay with a new number in it. */
function withNumber(s: Slot, value: number): Slot {
  if (!s.turn) return { ...s, text: numberText(value) };
  const { turn, n } = turnBy(s.turn, value);
  return { ...s, turn, text: numberText(n) };
}

/**
 * A lay's nine numbers (where the shape sits on the turtle, its turns and its size), when its
 * block is written the way `placeShape` writes it, with numbers and number genes: `lay { move
 * (x, y, z); turn left a; turn up b; roll right c; grow k }`, each at most once and in that order.
 * `yaw`, `pitch` and `roll` do as well, and the opposite words.
 */
function laySlots(program: CheckResult, lay: Lay): Map<string, Slot> | undefined {
  const slots = new Map<string, Slot>();
  const put = (s: Slot) => slots.set(s.key, s);
  for (const [key, label] of [
    ["x", "Across"],
    ["y", "Up"],
    ["z", "Along"],
  ] as const) {
    put(unwritten(key, label, 0));
  }
  for (const key of ["yaw", "pitch", "roll"] as const) {
    put({ ...unwritten(key, turnedLabel(NEW_TURNS[key]), 0), turn: NEW_TURNS[key] });
  }
  for (const [key, label] of [
    ["w", "Wide"],
    ["h", "High"],
    ["l", "Long"],
  ] as const) {
    put(unwritten(key, label, 1));
  }
  let last = -1;
  for (const s of lay.block?.items ?? []) {
    if (s.kind !== "Command") return undefined;
    const order = LAY_ORDER.indexOf(s.command);
    if (order <= last) return undefined;
    last = order;
    const v = s.value;
    if (s.command === "move") {
      if (v.kind !== "Vector") return undefined;
      put(slot(program, "x", "Across", v.x));
      put(slot(program, "y", "Up", v.y));
      put(slot(program, "z", "Along", v.z));
    } else if (s.command === "grow") {
      const parts = v.kind === "Vector" ? [v.x, v.y, v.z] : [v, v, v];
      put(slot(program, "w", "Wide", parts[0]!));
      put(slot(program, "h", "High", parts[1]!));
      put(slot(program, "l", "Long", parts[2]!));
    } else {
      const words = turnWords(s)!;
      put({ ...slot(program, words.command, turnedLabel(words), v), turn: words });
    }
  }
  for (const s of slots.values()) if (s.value === undefined) return undefined;
  return slots;
}

/** A lay written from its nine numbers, leaving out whatever does nothing. */
function layCode(slots: ReadonlyMap<string, Slot>, indent: string): string {
  const t = (key: string) => slots.get(key)!.text;
  const lines: string[] = [];
  if (!["x", "y", "z"].every((k) => t(k) === "0")) {
    lines.push(`move (${t("x")}, ${t("y")}, ${t("z")})`);
  }
  for (const key of ["yaw", "pitch", "roll"]) {
    if (t(key) !== "0") lines.push(`${wordsOf(slots.get(key)!.turn!)} ${t(key)}`);
  }
  if (t("w") === t("h") && t("h") === t("l")) {
    if (t("w") !== "1") lines.push(`grow ${t("w")}`);
  } else lines.push(`grow (${t("w")}, ${t("h")}, ${t("l")})`);
  if (lines.length === 0) return "lay";
  const one = `lay { ${lines.join("; ")} }`;
  if (indent.length + one.length <= 100) return one;
  return `lay {\n${lines.map((l) => `${indent}  ${l}`).join("\n")}\n${indent}}`;
}

/** A lay's slot for a number that isn't written. */
function unplaced(key: string): Slot {
  if (key !== "yaw" && key !== "pitch" && key !== "roll") return unwritten(key, "", 0);
  return { ...unwritten(key, "", 0), turn: NEW_TURNS[key] };
}

/** Where `at` is once the edits are made: edits before it move it along. */
function shifted(at: number, edits: readonly TextEdit[]): number {
  let by = 0;
  for (const e of edits) {
    if (e.span.end <= at) by += e.text.length - (e.span.end - e.span.start);
  }
  return at + by;
}

/** The edits that give a number gene a new value, widening its range to hold it. */
function geneValueEdits(g: GeneInfo, n: number): TextEdit[] {
  const decl = g.decl;
  if (!decl) return [];
  const edits: TextEdit[] = [{ span: decl.value.span, text: numberText(n) }];
  if (decl.range?.kind === "Range") {
    if (typeof g.min === "number" && n < g.min) {
      edits.push({ span: decl.range.min.span, text: numberText(n) });
    }
    if (typeof g.max === "number" && n > g.max) {
      edits.push({ span: decl.range.max.span, text: numberText(n) });
    }
  }
  return edits;
}

/**
 * How the `lay` at `at` places its shape on the turtle: what its `{ }` block comes to. Undefined
 * when that can't be changed by hand: the block has formulas in it, or more than moves, turns and
 * growing, or it mirrors the shape.
 */
export function shapePlacement(program: CheckResult, at: number): Placement | undefined {
  const lay = findLay(program, at);
  if (!lay) return undefined;
  const slots = laySlots(program, lay);
  if (!slots) return plainPlacement(program, at);
  const n = (key: string) => {
    const s = slots.get(key)!;
    return s.value! * (s.turn ? signOf(s.turn) : 1);
  };
  if (n("w") <= 0 || n("h") <= 0 || n("l") <= 0) return undefined;
  const f = newFrame();
  move(f, [n("x"), n("y"), n("z")]);
  turn(f, 1, n("yaw"));
  turn(f, 0, n("pitch"));
  turn(f, 2, n("roll"));
  grow(f, [n("w"), n("h"), n("l")]);
  return { position: f.pos, axes: f.ax, size: f.size };
}

/**
 * Writes the `lay` at `at` so its shape is placed this way: `lay { move …; turn left …; turn up …;
 * roll right …; grow … }`, leaving out whatever does nothing, down to a plain `lay`. Turns keep the
 * words they were written with. Numbers that are genes stay genes: one that changed gets the new
 * value written into its gene.
 */
export function placeShape(
  program: CheckResult,
  at: number,
  placement: Placement,
): StepChange | undefined {
  const lay = findLay(program, at);
  if (!lay) return undefined;
  const turns = turnsOf(placement.axes);
  const tenth = (n: number) => Math.round(n * 10) / 10;
  const now = new Map<string, number>([
    ["x", placement.position[0]],
    ["y", placement.position[1]],
    ["z", placement.position[2]],
    ["yaw", tenth(turns.yaw)],
    ["pitch", tenth(turns.pitch)],
    ["roll", tenth(turns.roll)],
    ["w", placement.size[0]],
    ["h", placement.size[1]],
    ["l", placement.size[2]],
  ]);
  const slots = laySlots(program, lay);
  const placed = new Map<string, Slot>();
  const edits: TextEdit[] = [];
  for (const [key, own] of now) {
    const was = slots?.get(key) ?? unplaced(key);
    // The number after the slot's own words: 20 for `turn up 20`, which is a pitch of -20.
    const n = was.turn ? own * signOf(was.turn) : own;
    now.set(key, n);
    const same = slots !== undefined && Math.abs(n - was.value!) <= (was.turn ? 0.05 : 0.0005);
    placed.set(key, same ? was : withNumber(was, n));
  }
  // A gene that changed keeps its name, and takes the new value, when every number it stands for
  // here changed to the same one. Otherwise the numbers that changed are written out.
  const genes = new Set([...(slots?.values() ?? [])].map((s) => s.gene).filter((g) => g));
  for (const g of genes) {
    const uses = [...slots!.values()].filter((s) => s.gene === g);
    const first = now.get(uses[0]!.key)!;
    const together = uses.every((s) => Math.abs(now.get(s.key)! - first) <= 0.0005);
    if (!together || Math.abs(first - uses[0]!.value!) <= 0.0005) continue;
    for (const s of uses) placed.set(s.key, s);
    edits.push(...geneValueEdits(g!, first));
  }
  edits.push({ span: lay.span, text: layCode(placed, indentAt(program.text, lay.span.start)) });
  return { edits, at: shifted(at, edits) };
}

/** The statement at `at` and its numbers. */
function slotsAt(program: CheckResult, at: number): { s: Stmt; slots: Slot[] } | undefined {
  const found = find(program.file.items, at);
  const s = found?.items[found.index];
  if (!s) return undefined;
  if (s.kind === "Lay") {
    const all = laySlots(program, s);
    if (!all) return { s, slots: [] };
    const written = (key: string) => all.get(key)!.span !== undefined;
    const slots = [...all.values()].filter((x) => written(x.key));
    const [w, h, l] = [all.get("w")!, all.get("h")!, all.get("l")!];
    if (w.text === h.text && h.text === l.text) {
      // One size for all three ways.
      return {
        s,
        slots: [
          ...slots.filter((x) => !"whl".includes(x.key)),
          { ...w, key: "size", label: "Size" },
        ],
      };
    }
    return { s, slots };
  }
  if (s.kind === "Repeat") {
    return { s, slots: [{ ...slot(program, "n", "How many times", s.count), whole: true }] };
  }
  if (s.kind === "PartCall") {
    // The values a part is used with, under the names the part gives them.
    const part =
      program.parts.get(s.name) ?? program.imports.get(s.name)?.program.parts.get(s.name);
    const params = part?.params ?? [];
    return {
      s,
      slots: s.args.map((a, i) => slot(program, `a${i}`, params[i]?.name ?? `Value ${i + 1}`, a)),
    };
  }
  if (s.kind !== "Command") return { s, slots: [] };
  const v = s.value;
  switch (s.command) {
    case "forward":
    case "back":
      return { s, slots: [slot(program, "n", "How far", v)] };
    case "pitch":
    case "yaw":
    case "roll":
      return { s, slots: [{ ...slot(program, "n", "Degrees", v), turn: turnWords(s)! }] };
    case "move":
      if (v.kind !== "Vector") return { s, slots: [slot(program, "n", "Move", v)] };
      return {
        s,
        slots: [
          slot(program, "x", "Across", v.x),
          slot(program, "y", "Up", v.y),
          slot(program, "z", "Along", v.z),
        ],
      };
    case "grow":
      if (v.kind !== "Vector") return { s, slots: [slot(program, "n", "Times the size", v)] };
      return {
        s,
        slots: [
          slot(program, "w", "Wide", v.x),
          slot(program, "h", "High", v.y),
          slot(program, "l", "Long", v.z),
        ],
      };
  }
}

/** The numbers of the step at `at`, to show and change: none for steps that have none. */
export function stepValues(program: CheckResult, at: number): StepValue[] {
  return (slotsAt(program, at)?.slots ?? []).map((s) => ({
    key: s.key,
    label: s.label,
    text: s.text,
    ...(s.value === undefined ? {} : { value: s.value }),
    ...(s.gene ? { gene: s.gene.fullName } : {}),
    ...(s.gene && typeof s.gene.min === "number" && typeof s.gene.max === "number"
      ? { range: [s.gene.min, s.gene.max] as [number, number] }
      : {}),
    ...(s.whole ? { whole: true } : {}),
  }));
}

/** Writes a number, or a gene's name, in place of one of a step's numbers. */
function writeValue(
  program: CheckResult,
  s: Stmt,
  which: Slot,
  to: number | string,
): TextEdit | undefined {
  if (s.kind !== "Lay") {
    if (!which.span) return undefined;
    if (typeof to === "string") return { span: which.span, text: to };
    if (s.kind === "Command") return numberEdit(s, which.span, to);
    return { span: which.span, text: numberText(to) };
  }
  const all = laySlots(program, s);
  if (!all) return undefined;
  for (const k of which.key === "size" ? ["w", "h", "l"] : [which.key]) {
    const was = all.get(k)!;
    all.set(k, typeof to === "string" ? { ...was, text: to } : withNumber(was, to));
  }
  return { span: s.span, text: layCode(all, indentAt(program.text, s.span.start)) };
}

/** Gives one of a step's numbers a new value. A gene gets the value written into it. */
export function setStepValue(
  program: CheckResult,
  at: number,
  key: string,
  value: number,
): StepChange | undefined {
  const it = slotsAt(program, at);
  const which = it?.slots.find((x) => x.key === key);
  if (!it || !which || which.value === undefined) return undefined;
  const n = which.whole ? Math.max(0, Math.round(value)) : value;
  if (which.gene) {
    const edits = geneValueEdits(which.gene, n);
    return { edits, at: shifted(at, edits) };
  }
  const edit = writeValue(program, it.s, which, n);
  return edit && { edits: [edit], at };
}

const GENE_NAMES: Record<string, string> = {
  "How far": "reach",
  Degrees: "angle",
  "Times the size": "growth",
  "How many times": "count",
  Across: "across",
  Up: "up",
  Along: "along",
  "Turned left": "facing",
  "Turned right": "facing",
  "Turned up": "tilt",
  "Turned down": "tilt",
  "Rolled left": "lean",
  "Rolled right": "lean",
  Wide: "wide",
  High: "high",
  Long: "long",
  Size: "size",
  Move: "shift",
};

/** The part whose body holds `at`, if one does. */
function partAround(program: CheckResult, at: number): PartDecl | undefined {
  return program.file.items.find(
    (s): s is PartDecl => s.kind === "Part" && s.span.start < at && at < s.span.end,
  );
}

/** A name to offer for a gene made from one of a step's numbers: one that can be used. */
export function geneNameFor(program: CheckResult, at: number, key: string): string {
  const which = slotsAt(program, at)?.slots.find((x) => x.key === key);
  const label = which?.label ?? "";
  const base = GENE_NAMES[label] ?? (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(label) ? label : "amount");
  for (let i = 1; i < 50; i++) {
    const name = i === 1 ? base : `${base}_${i}`;
    if (!("error" in makeGene(program, at, key, name))) return name;
  }
  return base;
}

/** A range to start a new gene with: room either side of the value it has. */
function rangeFor(which: Slot, v: number): string {
  if (which.whole) return `${Math.max(1, Math.floor(v / 2))}..${Math.max(v * 2, v + 1)} step 1`;
  if (which.turn) return `${numberText(v - 45)}..${numberText(v + 45)}`;
  if (v > 0) return `${numberText(v / 2)}..${numberText(v * 2)}`;
  if (v < 0) return `${numberText(v * 2)}..${numberText(v / 2)}`;
  return "-1..1";
}

/**
 * Makes one of a step's numbers a gene called `name`: the gene is declared with that value and a
 * range around it (in the step's part, or else with the creature's own genes), and its name takes
 * the number's place. Gives an `error`, in plain words, when it can't.
 */
export function makeGene(
  program: CheckResult,
  at: number,
  key: string,
  name: string,
): StepChange | { error: string } {
  if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)) {
    return { error: "A name is one word: letters, digits and _, not starting with a digit." };
  }
  const it = slotsAt(program, at);
  const which = it?.slots.find((x) => x.key === key);
  if (!it || !which || which.value === undefined || which.gene) {
    return { error: "Only a plain number can be made a gene." };
  }
  const use = writeValue(program, it.s, which, name);
  if (!use) return { error: "Only a plain number can be made a gene." };
  const { text, file } = program;
  const line = `gene ${name} = ${numberText(which.value)} in ${rangeFor(which, which.value)}`;
  const part = partAround(program, at);
  const scope = part ? part.body.items : file.items;
  const genes = scope.filter((s): s is GeneDecl => s.kind === "Gene");
  const lastGene = genes[genes.length - 1];
  let declare: TextEdit;
  if (lastGene) {
    const end = endOf(lastGene);
    declare = {
      span: { start: end, end },
      text: `\n${indentAt(text, lastGene.span.start)}${line}`,
    };
  } else if (part) {
    const open = part.body.open?.span.end ?? part.body.span.start + 1;
    declare = {
      span: { start: open, end: open },
      text: `\n${indentAt(text, part.span.start)}  ${line}`,
    };
  } else {
    const last = file.description[file.description.length - 1];
    let end = text.indexOf("\n", last?.span.end ?? file.nameSpan.end);
    if (end < 0) end = text.length;
    // A blank line between the creature's line and its genes, and before what follows them.
    const follows = text.slice(end + 1).split("\n")[0] ?? "";
    declare = {
      span: { start: end, end },
      text: `\n\n${line}${follows.trim() === "" ? "" : "\n"}`,
    };
  }
  const edits = [declare, use];
  const made = check(applyEdits(text, edits));
  if (!made.ok) {
    const error = made.diagnostics.find((d) => d.severity === "error")?.message;
    return { error: error ?? "This number can't be made a gene." };
  }
  return { edits, at: shifted(at, edits) };
}

/**
 * Makes one of a step's numbers plain again: the gene's value takes the place of its name, and
 * the gene's own line goes too, unless something else still uses the gene.
 */
export function dropGene(program: CheckResult, at: number, key: string): StepChange | undefined {
  const it = slotsAt(program, at);
  const which = it?.slots.find((x) => x.key === key);
  const decl = which?.gene?.decl;
  if (!it || !which?.gene || !decl || which.value === undefined) return undefined;
  const plain = writeValue(program, it.s, which, which.value);
  if (!plain) return undefined;
  const gone = removal(program.text, { start: decl.span.start, end: endOf(decl) });
  // A blank line above and below the gene's line: one of them goes with it.
  const { text } = program;
  if (text.slice(0, gone.span.start).endsWith("\n\n") && text[gone.span.end] === "\n") {
    gone.span = { start: gone.span.start, end: gone.span.end + 1 };
  }
  const both = [gone, plain];
  const edits = check(applyEdits(program.text, both)).ok ? both : [plain];
  return { edits, at: shifted(at, edits) };
}

// ---------- a gene's range ----------

/** Gives a number gene a new range. A value left outside it moves to the nearest end. */
export function setGeneRange(
  program: CheckResult,
  fullName: string,
  min: number,
  max: number,
): StepChange | { error: string } {
  const g = program.genes.find((x) => x.fullName === fullName);
  const decl = g?.decl;
  if (!g || !decl || decl.range?.kind !== "Range" || typeof g.value !== "number") {
    return { error: "This gene has no range of numbers to change." };
  }
  if (!(min < max)) return { error: "The range's first number must be less than its second." };
  const edits: TextEdit[] = [
    { span: decl.range.min.span, text: numberText(min) },
    { span: decl.range.max.span, text: numberText(max) },
  ];
  const value = Math.min(max, Math.max(min, g.value));
  if (value !== g.value) edits.push({ span: decl.value.span, text: numberText(value) });
  const made = check(applyEdits(program.text, edits));
  if (!made.ok) {
    const error = made.diagnostics.find((d) => d.severity === "error")?.message;
    return { error: error ?? "The gene can't have this range." };
  }
  return { edits, at: undefined };
}

// ---------- a slid shape ----------

/**
 * A shape slid off the turtle becomes a side branch: the `move` in the block of the `lay` at `at`
 * goes into a `branch` round the lay, so more can be built on from where the shape is. A shape
 * already in such a branch has the move added to the branch's own. Undefined when the lay has no
 * move to take out.
 */
export function branchSlid(program: CheckResult, at: number): StepChange | undefined {
  const found = find(program.file.items, at);
  const lay = found?.items[found.index];
  if (!found || lay?.kind !== "Lay") return undefined;
  const slots = laySlots(program, lay);
  if (!slots) return undefined;
  const xyz = ["x", "y", "z"].map((k) => slots.get(k)!);
  if (xyz.every((x) => x.text === "0")) return undefined;
  const { text } = program;
  const turned = new Map(slots);
  for (const s of xyz) turned.set(s.key, { ...s, text: "0" });
  const indent = indentAt(text, lay.span.start);

  // Already slid: the branch holds just its move and this lay.
  const parent = found.parent;
  const inside = parent?.kind === "Branch" ? parent.block.items.filter(runs) : [];
  const first = inside[0];
  if (
    inside.length === 2 &&
    inside[1] === lay &&
    first?.kind === "Command" &&
    first.command === "move"
  ) {
    const was = plainVector(first.value);
    if (was && xyz.every((x) => x.gene === undefined)) {
      const sum = was.map((n, i) => numberText(n + xyz[i]!.value!));
      const edits: TextEdit[] = [
        { span: first.value.span, text: `(${sum.join(", ")})` },
        { span: lay.span, text: layCode(turned, indent) },
      ];
      return { edits, at: shifted(at, edits) };
    }
  }

  const head = `branch {\n${indent}  move (${xyz.map((x) => x.text).join(", ")})\n${indent}  `;
  const code = `${head}${layCode(turned, `${indent}  `)}\n${indent}}`;
  return { edits: [{ span: lay.span, text: code }], at: lay.span.start + head.length };
}

// ---------- a shape's look ----------

/** One thing about a shape's look, as it's set on the lines just above its `lay`. */
export interface LookValue {
  /** As written, when a line sets it. */
  text: string | undefined;
  /** Set by a gene or a formula: changed there, not by hand here. */
  fixed: boolean;
}

/** The look of the shape a `lay` lays: what the lines just above it set. */
export interface StepLook {
  colour: LookValue;
  shine: LookValue & { value?: number };
  /** `kind` is the pattern's kind, or `none`, when the line says so plainly. */
  texture: LookValue & { kind?: string };
}

export type LookProperty = "colour" | "shine" | "texture";

/** The look lines just above the lay at `at`, from the step's first line on. */
function lookLines(program: CheckResult, at: number, span: Span | undefined): Material[] {
  const it = stepText(program, at, span);
  if (!it || it.s.kind !== "Lay") return [];
  const found = find(program.file.items, at)!;
  return found.items
    .slice(it.first.index, found.index)
    .filter((x): x is Material => x.kind === "Material");
}

const calls = (e: Expr, ...names: string[]): e is Expr & { kind: "Call" } =>
  e.kind === "Call" && e.callee.kind === "Name" && names.includes(e.callee.name);

/** A colour written out: a hex colour, a colour's name, or `hsv`/`rgb` of plain numbers. */
function plainColour(program: CheckResult, e: Expr): boolean {
  if (e.kind === "Hex") return true;
  if (e.kind === "Name") {
    return (
      NAMED_COLOURS.has(e.name) && !program.references.some((r) => r.span.start === e.span.start)
    );
  }
  return calls(e, "hsv", "rgb") && e.args.every((a) => plainNumber(a) !== undefined);
}

/** The look of the shape laid by the lay at `at`. Undefined when the step isn't a lay. */
export function stepLook(program: CheckResult, at: number, span?: Span): StepLook | undefined {
  if (!findLay(program, at)) return undefined;
  const lines = lookLines(program, at, span);
  const written = (e: Expr) => program.text.slice(e.span.start, e.span.end);
  const line = (property: Material["property"]) =>
    [...lines].reverse().find((m) => m.property === property);
  const colour = line("colour");
  const shine = line("shine");
  const texture = line("texture");
  const n = shine && plainNumber(shine.value);
  const t = texture?.value;
  const kind =
    t === undefined
      ? undefined
      : t.kind === "Name" && t.name === "none"
        ? "none"
        : calls(t, "pattern") && t.args[0]?.kind === "Name" && t.args.length === 3
          ? t.args[0].name
          : undefined;
  return {
    colour: {
      text: colour && written(colour.value),
      fixed: colour !== undefined && !plainColour(program, colour.value),
    },
    shine: {
      text: shine && written(shine.value),
      fixed: shine !== undefined && n === undefined,
      ...(n === undefined ? {} : { value: n }),
    },
    texture: {
      text: t && written(t),
      fixed: t !== undefined && kind === undefined,
      ...(kind === undefined ? {} : { kind }),
    },
  };
}

/**
 * Sets the colour, shine or texture of the shape laid at `at`, with `text` as it's written in
 * code (`#ff8800`, `0.5`, `pattern(marble, 30, 1)`): on the line just above the lay that sets it,
 * or on a new one. Like the shape, it stays for the shapes laid after, until it's set again.
 */
export function setLook(
  program: CheckResult,
  at: number,
  property: LookProperty,
  text: string,
  span?: Span,
): StepChange | undefined {
  const lay = findLay(program, at);
  const it = stepText(program, at, span);
  if (!lay || !it) return undefined;
  const line = lookLines(program, at, span)
    .reverse()
    .find((m) => m.property === property);
  const edit: TextEdit = line
    ? { span: line.value.span, text }
    : {
        span: { start: it.from, end: it.from },
        text: `${property} ${text}\n${indentAt(program.text, lay.span.start)}`,
      };
  return { edits: [edit], at: shifted(at, [edit]) };
}
