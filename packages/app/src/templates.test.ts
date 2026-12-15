import { check } from "@genocode/core";
import { describe, expect, it } from "vitest";
import { NEW_CREATURE, NEW_KIT } from "./templates.js";

describe("new files", () => {
  it("start with no problems", () => {
    expect(check(NEW_CREATURE).diagnostics).toEqual([]);
    expect(check(NEW_KIT).diagnostics).toEqual([]);
  });

  it("give a kit a part that a creature can use", () => {
    const creature = check("creature A\nuse New_Kit\n\nleaf(2)\n", { kits: () => NEW_KIT });
    expect(creature.diagnostics).toEqual([]);
    expect(creature.genes.map((g) => g.fullName)).toEqual(["New_Kit.leaf.width"]);
  });
});
