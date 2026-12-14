import { describe, expect, it } from "vitest";
import { buildCreature, checkText, fromProgram, kitSheet, kitTexts, setKits } from "./creature.js";

const SEA = `kit Sea

part tentacle(n) {
  gene reach = 0.6 in 0.2..2
  repeat n {
    forward reach
    lay { grow (0.3, 0.3, reach) }
  }
}
`;

const SQUID = `creature Squid

use Sea {
  tentacle.reach = 0.9
}

shape ball
tentacle(4)
`;

describe("kits in the app", () => {
  it("finds kits through setKits, and checks again when they change", () => {
    setKits(() => undefined);
    expect(checkText(SQUID).ok).toBe(false);
    setKits((name) => (name === "Sea" ? SEA : undefined));
    const program = checkText(SQUID);
    expect(program.ok).toBe(true);
    expect(program.genes.map((g) => g.fullName)).toEqual(["Sea.tentacle.reach"]);
    expect(buildCreature(fromProgram(program)).built.shapes).toHaveLength(4);
  });

  it("gives the kit files a creature uses, for the build worker", () => {
    setKits((name) => (name === "Sea" ? SEA : undefined));
    expect(kitTexts(checkText(SQUID))).toEqual({ Sea: SEA });
  });

  it("shows a kit as its parts", () => {
    setKits(() => undefined);
    const kit = checkText(SEA);
    expect(kitSheet(kit)).toBeDefined();
    expect(buildCreature(fromProgram(kit)).built.shapes).toHaveLength(3);
  });
});
