import { describe, expect, it } from "vitest";
import { check, type CheckResult } from "./checker.js";
import { formatText } from "./format.js";
import { geneEdits, writeGenes } from "./genetics.js";
import { helpAt } from "./help.js";
import { build } from "./interpreter.js";
import { centre, near } from "./test-helpers.js";

const SEA = `kit Sea
// Sea creatures' parts.

gene wet = 1 in 0..2

part tentacle(n) {
  gene reach = 2 in 1..4
  repeat n {
    forward reach * wet
    lay
  }
}

part tentacle(n) version 2 {
  gene reach = 3 in 1..4
  repeat n {
    forward reach
    lay
    lay
  }
}

function half(x) {
  return x / 2
}
`;

const kits: Record<string, string> = { Sea: SEA };
const options = { kits: (name: string) => kits[name] };

function errorsOf(program: CheckResult): string[] {
  return program.diagnostics.filter((d) => d.severity === "error").map((d) => d.message);
}

function ok(text: string, kitTexts = options): CheckResult {
  const program = check(text, kitTexts);
  expect(errorsOf(program)).toEqual([]);
  return program;
}

const zs = (program: CheckResult, genes?: Map<string, number>) =>
  build(program, genes ? { genes } : {}).shapes.map((s) => near(centre(s))[2]);

describe("kits", () => {
  it("lets a creature use a kit's parts and functions, newest version first", () => {
    const program = ok("creature Jelly\nuse Sea\n\ntentacle(2)\nforward half(2)\nlay\n");
    expect(zs(program)).toEqual([3, 3, 6, 6, 7]);
    expect(program.kits.map((k) => [k.name, k.versions.get("tentacle")])).toEqual([["Sea", 2]]);
  });

  it("uses the version a `use` line pins", () => {
    const program = ok("creature Jelly\nuse Sea tentacle 1\n\ntentacle(2)\n");
    expect(zs(program)).toEqual([2, 4]);
    expect(program.genes.map((g) => g.fullName)).toEqual(["Sea.wet", "Sea.tentacle.reach"]);
  });

  it("keeps the creature's own values for kit genes in the `use` block", () => {
    const text = "creature Jelly\nuse Sea tentacle 1 {\n  tentacle.reach = 3\n}\n\ntentacle(1)\n";
    const program = ok(text);
    expect(zs(program)).toEqual([3]);
    expect(
      zs(
        program,
        new Map([
          ["Sea.tentacle.reach", 1.5],
          ["Sea.wet", 2],
        ]),
      ),
    ).toEqual([3]);
    const reach = program.genes.find((g) => g.fullName === "Sea.tentacle.reach")!;
    expect(reach.value).toBe(3);
    expect(reach.kit?.setting).toBeDefined();
  });

  it("writes kit genes into the `use` block", () => {
    const program = ok("creature Jelly\nuse Sea tentacle 1 {\n  wet = 0.5\n}\n\ntentacle(1)\n");
    const written = writeGenes(
      program,
      new Map([
        ["Sea.wet", 1.5],
        ["Sea.tentacle.reach", 2.5],
      ]),
    );
    expect(written).toBe(
      "creature Jelly\nuse Sea tentacle 1 {\n  wet = 1.5\n  tentacle.reach = 2.5\n}\n\ntentacle(1)\n",
    );
    const plain = ok("creature Jelly\nuse Sea\n\ntentacle(1)\n");
    expect(writeGenes(plain, new Map([["Sea.wet", 2]]))).toBe(
      "creature Jelly\nuse Sea {\n  wet = 2\n}\n\ntentacle(1)\n",
    );
    expect(geneEdits(plain, new Map([["Sea.wet", 1]]))).toEqual([]);
  });

  it("lets variants set kit genes by their full names", () => {
    const program = ok(
      "creature Jelly\nuse Sea\n\ntentacle(1)\n\nvariant Long {\n  Sea.tentacle.reach = 4\n}\n",
    );
    expect(program.variants[0]!.values.get("Sea.tentacle.reach")).toBe(4);
  });

  it("puts the creature's own parts before a kit's", () => {
    const program = ok("creature Jelly\nuse Sea\n\ntentacle(1)\n\npart tentacle(n) {\n  lay\n}\n");
    expect(zs(program)).toEqual([0]);
  });

  it("finds a kit block in the file before the kit library", () => {
    const text = `creature Jelly
use Sea

tentacle(1)

kit Sea {
  part tentacle(n) {
    forward 5
    lay
  }
}
`;
    const program = ok(text);
    expect(zs(program)).toEqual([5]);
    expect(program.kits[0]!.from).toBe("block");
  });

  it("shows a kit block's mistakes where they are", () => {
    const text =
      "creature Jelly\nuse Sea\n\nkit Sea {\n  part tentacle {\n    lay\n    nope\n  }\n}\n";
    const program = check(text);
    const [d] = program.diagnostics.filter((x) => x.severity === "error");
    expect(text.slice(d!.span.start, d!.span.end)).toBe("nope");
  });

  it("sums up a kit file's mistakes on the `use` line", () => {
    const program = check("creature Jelly\nuse Bad\n", {
      kits: () => "kit Bad\n\npart p {\n  nope\n}\n",
    });
    expect(errorsOf(program)).toEqual([
      "The kit `Bad` has a mistake on its line 4: There's no part called `nope`.",
    ]);
  });

  it("explains what's wrong with `use` lines", () => {
    const errs = (text: string) => errorsOf(check(`creature Jelly\n${text}\n`, options));
    expect(errs("use Reef")[0]).toMatch(/There's no kit called `Reef`/);
    expect(errs("use Sea fin 1")).toEqual(["The kit `Sea` has no `fin`."]);
    expect(errs("use Sea tentacle 3")).toEqual([
      "The kit `Sea` has no version 3 of `tentacle`; it has 1 and 2.",
    ]);
    expect(errs("use Sea {\n  arms = 2\n}")).toEqual(["The kit `Sea` has no gene called `arms`."]);
    expect(errs("use Sea {\n  wet = 5\n}")).toEqual(["This is outside `Sea.wet`'s range."]);
    expect(errs("part p {\n  use Sea\n}")[0]).toMatch(/top level/);
    expect(errs("part p version 2 {\n  lay\n}")[0]).toMatch(/Only a kit's/);
  });

  it("keeps kits to genes, parts, functions and patterns", () => {
    const program = check("kit Odd\n\nlay\n");
    expect(errorsOf(program)[0]).toMatch(/A kit only holds/);
    expect(errorsOf(check("kit Twice\n\npart p {\n  lay\n}\n\npart p {\n  lay\n}\n"))).toEqual([
      "There's already a version 1 of `p` in this kit.",
    ]);
  });

  it("lets kits use kits, with the genes named after both", () => {
    const reef = "kit Reef\nuse Sea tentacle 1 {\n  wet = 2\n}\n\npart coral {\n  tentacle(1)\n}\n";
    const program = ok("creature Jelly\nuse Reef\n\ncoral\n", {
      kits: (name) => (name === "Reef" ? reef : kits[name]),
    });
    expect(zs(program)).toEqual([4]);
    expect(program.genes.map((g) => [g.fullName, g.value])).toEqual([
      ["Reef.Sea.wet", 2],
      ["Reef.Sea.tentacle.reach", 2],
    ]);
    expect(zs(program, new Map([["Reef.Sea.wet", 1]]))).toEqual([2]);
    // Only the kit's own items: Sea's come through Reef.
    const loader = { kits: (name: string) => (name === "Reef" ? reef : kits[name]) };
    expect(errorsOf(check("creature Jelly\nuse Reef\n\ntentacle(1)\n", loader))).toEqual([
      "There's no part called `tentacle`.",
    ]);
  });

  it("refuses a kit that uses itself", () => {
    const program = check("creature Jelly\nuse A\n", {
      kits: (name) => (name === "A" ? "kit A\nuse B\n" : "kit B\nuse A\n"),
    });
    expect(errorsOf(program)[0]).toMatch(/`A` uses `B` uses `A`/);
  });

  it("can't tell which of two kits' items is meant", () => {
    const program = check("creature Jelly\nuse Sea\nuse Lake\n\ntentacle(1)\n", {
      kits: (name) => (name === "Lake" ? "kit Lake\n\npart tentacle(n) {\n  lay\n}\n" : SEA),
    });
    expect(errorsOf(program)[0]).toMatch(/in more than one kit: `Sea` and `Lake`/);
  });

  it("formats `use` lines, kit blocks and versions", () => {
    const text =
      "creature Jelly\nuse  Sea  tentacle  2 { wet = 2 }\n\nkit Sea {\n  gene wet = 1 in 0..2  version 2\n  part tentacle(n)  version 2 {\n    lay\n  }\n}\n";
    expect(formatText(text).text).toBe(
      "creature Jelly\nuse Sea tentacle 2 {\n  wet = 2\n}\n\nkit Sea {\n  gene wet = 1 in 0..2 version 2\n\n  part tentacle(n) version 2 {\n    lay\n  }\n}\n",
    );
    expect(formatText(SEA).text).toBe(SEA);
  });

  it("gives runtime mistakes in a kit file at the creature's call", () => {
    const text = "creature Jelly\nuse Sea\n\ntentacle(1, 2)\n";
    expect(errorsOf(check(text, options))[0]).toMatch(/takes 1 argument/);
    const bad = "kit Bad\n\nfunction f(i) {\n  return [1, 2][i]\n}\n";
    const program = ok("creature Jelly\nuse Bad\n\nforward f(5)\nlay\n", { kits: () => bad });
    const result = build(program);
    const [d] = result.diagnostics;
    expect(d!.message).toMatch(/^In the kit `Bad`: /);
    expect(program.text.slice(d!.span.start, d!.span.end)).toBe("f");
  });

  it("lends its patterns, drawn with the kit's genes", () => {
    const kit = `kit Shells

pattern Rings version 3 {
  gene count = 8 in 2..20
  value picture {
    value sin(r * count * 180) * 0.5 + 0.5
  }
}
`;
    const text =
      "creature Snail\nuse Shells {\n  Rings.count = 5\n}\n\ntexture pattern(Rings, 30, 4)\nlay\n";
    const program = ok(text, { kits: () => kit });
    const texture = build(program).shapes[0]!.texture!;
    expect(texture.kind).toBe("Rings");
    expect(texture.source!.text).toMatch(/^pattern Rings\n/);
    expect(texture.source!.genes).toEqual([["Rings.count", 5]]);
  });

  it("has no seed of its own in a kit", () => {
    const messages = check("kit K\ngene seed = 3\n").diagnostics.map((d) => d.message);
    expect(messages[0]).toContain("A kit has no seed");
  });

  it("gives a kit's `random` the creature's seed", () => {
    const kit = "kit Dice\n\nfunction throw() {\n  return random(0, 10)\n}\n";
    const program = ok("creature Dot\nuse Dice\n\nforward throw()\nlay\n", { kits: () => kit });
    expect(program.genes.map((g) => g.fullName)).toEqual(["seed"]);
    const z = (seed: number) => zs(program, new Map([["seed", seed]]))[0];
    expect(z(1)).not.toBe(z(2));
    expect(z(1)).toBe(z(1));
  });

  it("explains `kit`, `use` and `version`, and what comes from a kit", () => {
    const text =
      "creature Jelly\nuse Sea\n\ntentacle(1)\n\nkit Sea {\n  part tentacle(n) version 2 {\n    lay\n  }\n}\n";
    const program = ok(text);
    const at = (word: string, nth = 0) => {
      let i = -1;
      for (let k = 0; k <= nth; k++) i = text.indexOf(word, i + 1);
      return helpAt(program, i + 1)?.help.title;
    };
    expect(at("use")).toBe("use Name");
    expect(at("kit")).toBe("kit Name");
    expect(at("version")).toBe("version 2");
    expect(at("tentacle")).toBe("part tentacle(n)");
    expect(helpAt(check(SEA), 1)?.help.title).toBe("kit Name");
  });
});
