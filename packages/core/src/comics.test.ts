// Every comic in comics/ checks, stands still until its gene is changed, and builds its whole story
// as the gene goes through its range.

import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { check } from "./checker.js";
import { valuesOf } from "./genetics.js";
import { build } from "./interpreter.js";

const dir = new URL("../../../comics/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".genie"));
const STEPS = 40;

describe.each(files)("%s", (file) => {
  const program = check(readFileSync(new URL(file, dir), "utf8"));

  it("checks without problems", () => {
    expect(program.diagnostics.map((d) => d.message)).toEqual([]);
  });

  it("is named after its file, which its link uses", () => {
    expect(`${program.file.name}.genie`).toBe(file);
  });

  it("stands still until a gene is changed", () => {
    const at = (time: number) =>
      JSON.stringify(
        build(program, { genes: valuesOf(program.genes), inputs: { time, beat: time } }).shapes,
      );
    expect(at(3.7)).toBe(at(0));
  });

  it("builds, and changes, all through its gene's range", () => {
    for (const g of program.genes) {
      if (typeof g.min !== "number" || typeof g.max !== "number") continue;
      const pictures = new Set<string>();
      for (let i = 0; i <= STEPS; i++) {
        const genes = valuesOf(program.genes).set(
          g.fullName,
          g.min + ((g.max - g.min) * i) / STEPS,
        );
        const built = build(program, { genes });
        expect(
          built.diagnostics.map((d) => d.message),
          `${g.name}, step ${i}`,
        ).toEqual([]);
        pictures.add(JSON.stringify(built.shapes));
      }
      expect(pictures.size).toBeGreaterThan(STEPS / 2);
    }
  }, 60_000);
});
