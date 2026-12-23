// Every comic in comics/ checks, and its whole story builds, at whatever value its genes are set to.

import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { check } from "./checker.js";
import { valuesOf } from "./genetics.js";
import { build } from "./interpreter.js";

const dir = new URL("../../../comics/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".genie"));
const SECONDS = 12;

describe.each(files)("%s", (file) => {
  const program = check(readFileSync(new URL(file, dir), "utf8"));

  it("checks without problems", () => {
    expect(program.diagnostics.map((d) => d.message)).toEqual([]);
  });

  it("is named after its file, which its link uses", () => {
    expect(`${program.file.name}.genie`).toBe(file);
  });

  it("builds from start to end, with its genes as they are and at both ends of their ranges", () => {
    const own = valuesOf(program.genes);
    const low = new Map(own);
    const high = new Map(own);
    for (const g of program.genes) {
      if (typeof g.min === "number") low.set(g.fullName, g.min);
      if (typeof g.max === "number") high.set(g.fullName, g.max);
    }
    for (const genes of [own, low, high]) {
      for (let time = 0; time < SECONDS; time += 0.5) {
        const built = build(program, { genes, inputs: { time } });
        expect(
          built.diagnostics.map((d) => d.message),
          `at ${time} s`,
        ).toEqual([]);
        expect(built.shapes.length).toBeGreaterThan(0);
      }
    }
  }, 60_000);
});
