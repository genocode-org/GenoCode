import { check } from "@genocode/core";
import { describe, expect, it } from "vitest";
import { familyOf, fromProgram } from "./creature.js";
import { loopOrder, morphAt, shuffledOrder } from "./morph.js";

const steps = (order: (step: number) => number, from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => order(from + i));

describe("a shuffled loop", () => {
  it("starts with the creature itself and shows every one in each round", () => {
    for (const n of [3, 5, 8]) {
      const order = shuffledOrder(n, 42);
      expect(order(0)).toBe(0);
      for (let r = -3; r < 6; r++) {
        expect(steps(order, r * n, (r + 1) * n).sort((a, b) => a - b)).toEqual(
          Array.from({ length: n }, (_, i) => i),
        );
      }
    }
  });

  it("never shows the same one twice in a row, forwards or backwards", () => {
    for (const n of [2, 3, 4, 5, 7]) {
      for (let seed = 0; seed < 50; seed++) {
        const order = shuffledOrder(n, seed);
        const walk = steps(order, -40, 40);
        walk.slice(1).forEach((k, i) => expect(k).not.toBe(walk[i]));
      }
    }
  });

  it("goes back the way it came, and gives the same order for the same seed", () => {
    const a = shuffledOrder(5, 7);
    const forwards = steps(a, 0, 30);
    const b = shuffledOrder(5, 7);
    expect(steps(b, 0, 30).reverse()).toEqual([...forwards].reverse());
    expect(steps(shuffledOrder(5, 8), 0, 30)).not.toEqual(forwards);
  });

  it("isn't the order they're written in", () => {
    const walk = steps(shuffledOrder(5, 3), 0, 50);
    const inOrder = walk.slice(1).every((k, i) => k === (walk[i]! + 1) % 5);
    expect(inOrder).toBe(false);
  });
});

describe("the loop order", () => {
  const family = (code: string) => familyOf(fromProgram(check(code)));
  const variants =
    "\n\ngene size = 1 in 1..5\nlay { grow size }\n\nvariant B {\n  size = 2\n}\n\nvariant C {\n  size = 3\n}\n\nvariant D {\n  size = 4\n}\n";

  it("is shuffled only when the creature says `shuffle variants`", () => {
    expect(loopOrder(family(`creature A${variants}`))).toBeUndefined();
    expect(loopOrder(family(`creature A\nshuffle variants${variants}`))).toBeDefined();
  });

  it("morphs between the shuffled neighbours", () => {
    const members = family(`creature A\nshuffle variants${variants}`);
    const order = shuffledOrder(members.length, 1);
    const f = morphAt(members, 1.5 / members.length, order);
    expect([f.index, f.next, f.t]).toEqual([order(1), order(2), 0.5]);
    const size = (k: number) => members[k]!.values.get("size") as number;
    expect(f.creature.values.get("size")).toBeCloseTo((size(order(1)) + size(order(2))) / 2);
  });

  it("goes round in the written order otherwise", () => {
    const members = family(`creature A${variants}`);
    const f = morphAt(members, 3.25 / 4);
    expect([f.index, f.next]).toEqual([3, 0]);
  });
});
