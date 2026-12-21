// Morphing: a loop through a set of creatures, each blending into the next (docs/LANGUAGE.md
// section 19.3), as the original's genespace did. Creature i sits at position i / n of the loop.
// A creature that says `shuffle variants` visits them in a random order instead.

import { morph, type Diagnostic } from "@genocode/core";
import type { CreatureView } from "@genocode/render";
import { FrameBuilder, type Built } from "./builder.js";
import { buildCreature, type Creature } from "./creature.js";

export interface MorphFrame {
  creature: Creature;
  /** Which creature of the loop it's leaving, which it's heading for, and how far it is. */
  index: number;
  next: number;
  t: number;
  problems: Diagnostic[];
}

/**
 * The order of a shuffled loop of `n` creatures: which one is on show at each step, for any whole
 * step, backwards too, so a dance that reverses goes back the way it came. It goes round in
 * rounds, each showing every creature once in a random order, never the same one twice in a row.
 * Step 0 is the first creature, the creature itself. The same seed gives the same order.
 */
export function shuffledOrder(n: number, seed: number): (step: number) => number {
  if (n < 3) return (step) => ((step % n) + n) % n;
  const rounds = new Map<number, number[]>();
  /** Round r in its random order, before it's fitted to its neighbours. */
  const raw = (r: number): number[] => {
    const random = mulberry(seed * 7919 + r);
    const order = Array.from({ length: n }, (_, i) => i);
    // Round 0 starts with the creature itself.
    const from = r === 0 ? 1 : 0;
    for (let i = n - 1; i > from; i--) {
      const j = from + Math.floor(random() * (i - from + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    return order;
  };
  const round = (r: number): number[] => {
    const known = rounds.get(r);
    if (known) return known;
    const order = raw(r);
    // A round after round 0 mustn't start with the creature the one before ended on, and one
    // before round 0 mustn't end with the one after starts with. Swapping touches only the round's
    // first two or last two, so its other end, which a neighbour looks at, stays as it was.
    if (r > 0 && order[0] === raw(r - 1)[n - 1]) [order[0], order[1]] = [order[1]!, order[0]!];
    if (r < 0 && order[n - 1] === raw(r + 1)[0]) {
      [order[n - 1], order[n - 2]] = [order[n - 2]!, order[n - 1]!];
    }
    if (rounds.size > 8) rounds.clear();
    rounds.set(r, order);
    return order;
  };
  return (step) => {
    const r = Math.floor(step / n);
    return round(r)[step - r * n]!;
  };
}

/** Random numbers from 0 to 1, the same for the same seed. */
function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The order the creatures are visited in: shuffled when the first says `shuffle variants`. */
export function loopOrder(members: readonly Creature[]): ((step: number) => number) | undefined {
  return members[0]?.program.shuffled
    ? shuffledOrder(members.length, Math.floor(Math.random() * 2 ** 31))
    : undefined;
}

/**
 * The creature at a position in a loop of creatures, from 0 up to 1 (and round again). With an
 * order, the loop is shuffled: the position keeps going up (or down), each 1 / n a step.
 */
export function morphAt(
  members: readonly Creature[],
  position: number,
  order?: (step: number) => number,
): MorphFrame {
  const n = members.length;
  let index: number;
  let next: number;
  let t: number;
  if (order) {
    const x = position * n;
    const step = Math.floor(x);
    t = x - step;
    index = order(step);
    next = order(step + 1);
  } else {
    const x = (((position % 1) + 1) % 1) * n;
    index = Math.min(Math.floor(x), n - 1);
    next = (index + 1) % n;
    t = x - index;
  }
  const a = members[index]!;
  const b = members[next]!;
  const m = morph(
    { genes: a.program.genes, values: a.values },
    { genes: b.program.genes, values: b.values },
    t,
  );
  const program = m.from === "a" ? a.program : b.program;
  return { creature: { program, values: m.values }, index, next, t, problems: [] };
}

export class Morpher {
  private members: Creature[] = [];
  private order: ((step: number) => number) | undefined;
  private position = 0;
  private last = 0;
  private frame = 0;
  private started = 0;
  playing = true;
  private readonly builder = new FrameBuilder();
  /** The build on show. */
  private shown: Built | undefined;
  /** Seconds from one creature to the next. */
  secondsEach = 3;

  constructor(
    private readonly view: CreatureView,
    private readonly onFrame: (f: MorphFrame) => void,
  ) {}

  get count(): number {
    return this.members.length;
  }

  member(i: number): Creature {
    return this.members[i]!;
  }

  /** Starts morphing through these creatures, from the first. */
  start(members: Creature[]): void {
    this.members = members;
    this.order = loopOrder(members);
    this.position = 0;
    this.started = performance.now();
    this.last = this.started;
    this.stop();
    this.builder.reset();
    this.draw(true);
  }

  stop(): void {
    cancelAnimationFrame(this.frame);
    this.view.lockCamera(false);
  }

  /**
   * Frames the camera again as when the morph started, on the first creature, whichever is on
   * show: framing a bigger or smaller one would show the rest too small or cut off.
   */
  reframe(): void {
    const first = this.members[0];
    if (first === undefined) return;
    const { built } = buildCreature(first, { time: (performance.now() - this.started) / 1000 });
    this.view.viewFrom(undefined, built);
  }

  resume(): void {
    this.stop();
    this.last = performance.now();
    this.draw(false);
  }

  private draw(first: boolean): void {
    if (this.members.length === 0) return;
    const now = performance.now();
    if (this.playing && !first) {
      this.position += (now - this.last) / 1000 / (this.secondsEach * this.members.length);
    }
    this.last = now;
    const f = morphAt(this.members, this.position, this.order);
    // Built in the background: what's drawn is the newest build, a frame or so behind.
    const next = this.builder.frame(f.creature, { time: (now - this.started) / 1000 }, first);
    const { built, background } = next;
    f.problems = built.diagnostics;
    // While the next build is on its way, the creature on show stays.
    if (first || next !== this.shown) {
      this.shown = next;
      this.view.setCreature(built.shapes, !first, built.focus, built.camera);
      // A creature that places its own camera is always seen from there.
      if (built.camera) this.view.lockCamera(true);
      this.view.setBackground(background);
    }
    this.onFrame(f);
    this.frame = requestAnimationFrame(() => this.draw(false));
  }
}
