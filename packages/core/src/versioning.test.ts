import { describe, expect, it } from "vitest";
import { check } from "./checker.js";
import {
  applyTextEdits,
  keepVersions,
  kitsFromBlocks,
  kitVersions,
  moveToKit,
  newerItems,
  pinEdits,
  removeVersionEdits,
  renameKitEdits,
  staleSettingEdits,
  updateEdits,
  withKitBlocks,
} from "./versioning.js";
import { build } from "./interpreter.js";

const SEA = `kit Sea

gene speed = 2 in 0..5

part tentacle(n) {
  gene reach = 0.6 in 0.2..2
  repeat n {
    forward reach
    lay { grow (0.3, 0.3, reach * bend(1)) }
  }
}

part fin(size) version 2 {
  lay { grow size }
}

function bend(x) {
  return x * speed
}
`;

const kits = (text: string) => (name: string) => (name === "Sea" ? text : undefined);

describe("pins on save", () => {
  it("names the version of each item the creature needs, and those they need", () => {
    const text =
      "creature Squid\n\nuse Sea {\n  tentacle.reach = 0.9\n}\n\nshape ball\ntentacle(3)\n";
    const program = check(text, { kits: kits(SEA) });
    expect(program.ok).toBe(true);
    const pinned = applyTextEdits(text, pinEdits(program));
    expect(pinned).toContain("use Sea speed 1 tentacle 1 bend 1 {");
    expect(check(pinned, { kits: kits(SEA) }).ok).toBe(true);
    expect(pinEdits(check(pinned, { kits: kits(SEA) }))).toEqual([]);
  });

  it("keeps a pin already written, and pins an older version as it is", () => {
    const text = "creature Fish\nuse Sea fin 1\nshape ball\n";
    const withOld = SEA + "\npart fin(size) {\n  lay { grow (size, 1, 1) }\n}\n";
    const program = check(text, { kits: kits(withOld) });
    expect(applyTextEdits(text, pinEdits(program))).toContain("use Sea fin 1\n");
  });
});

describe("keeping old versions", () => {
  it("leaves alone an item nothing uses", () => {
    const after = SEA.replace("grow size", "grow (size, 2, 2)");
    expect(keepVersions(SEA, after, () => false).edits).toEqual([]);
  });

  it("ignores a change of spacing or comments", () => {
    const after = SEA.replace("lay { grow size }", "// grows\n  lay {  grow size }");
    expect(keepVersions(SEA, after, () => true).edits).toEqual([]);
  });

  it("keeps the old code of a used item, and makes the change the next version", () => {
    const after = SEA.replace("forward reach", "forward reach * 2");
    const { edits, kept } = keepVersions(SEA, after, (n, v) => n === "tentacle" && v === 1);
    expect(kept).toEqual([{ name: "tentacle", kept: 1, becomes: 2 }]);
    const saved = applyTextEdits(after, edits);
    expect(saved).toContain(
      "part tentacle(n) {\n  gene reach = 0.6 in 0.2..2\n  repeat n {\n    forward reach\n",
    );
    expect(saved).toContain(
      "part tentacle(n) version 2 {\n  gene reach = 0.6 in 0.2..2\n  repeat n {\n    forward reach * 2\n",
    );
    // The creature that pinned version 1 builds as before; a new one gets version 2.
    const before = check("creature A\nuse Sea tentacle 1\ntentacle(2)\n", { kits: kits(SEA) });
    const old = check("creature A\nuse Sea tentacle 1\ntentacle(2)\n", { kits: kits(saved) });
    expect(old.ok).toBe(true);
    expect(old.kits[0]!.versions.get("tentacle")).toBe(1);
    expect(before.ok).toBe(true);
    expect(
      check("creature B\nuse Sea\ntentacle(2)\n", { kits: kits(saved) }).kits[0]!.versions.get(
        "tentacle",
      ),
    ).toBe(2);
  });

  it("gives a changed version 2 the number 3, and versions a top-level gene", () => {
    const after = SEA.replace("grow size }", "grow size * 2 }").replace(
      "speed = 2 in",
      "speed = 3 in",
    );
    const { edits, kept } = keepVersions(SEA, after, () => true);
    const saved = applyTextEdits(after, edits);
    expect(kept).toEqual([
      { name: "speed", kept: 1, becomes: 2 },
      { name: "fin", kept: 2, becomes: 3 },
    ]);
    expect(saved).toContain("gene speed = 2 in 0..5\ngene speed = 3 in 0..5 version 2\n");
    expect(saved).toContain(
      "part fin(size) version 2 {\n  lay { grow size }\n}\n\npart fin(size) version 3 {",
    );
    expect(check(saved).ok).toBe(true);
  });

  it("puts back a used item that was taken out", () => {
    const after = SEA.replace(/\nfunction bend[\s\S]*$/, "\n").replace("reach * bend(1)", "reach");
    const { edits, kept } = keepVersions(SEA, after, (n) => n === "bend");
    expect(kept).toEqual([{ name: "bend", kept: 1, becomes: undefined }]);
    expect(applyTextEdits(after, edits)).toMatch(
      /\n\nfunction bend\(x\) \{\n  return x \* speed\n\}\n$/,
    );
  });
});

describe("updating to a newer version", () => {
  const TWO = SEA.replace(
    "function bend",
    "part tentacle(n) version 2 {\n  gene curl = 10 in 0..40\n  repeat n {\n    pitch curl\n    lay { grow 0.3 }\n  }\n}\n\nfunction bend",
  );

  it("finds pins older than the kit's newest, and moves them up", () => {
    const text =
      "creature A\n\nuse Sea tentacle 1 fin 2 {\n  tentacle.reach = 0.9\n}\n\ntentacle(2)\n";
    const program = check(text, { kits: kits(TWO) });
    expect(program.ok).toBe(true);
    const newer = newerItems(program);
    expect(newer.map((n) => [n.name, n.used, n.newest])).toEqual([["tentacle", 1, 2]]);
    const updated = applyTextEdits(text, updateEdits(newer));
    expect(updated).toContain("use Sea tentacle 2 fin 2 {");
    // Version 2 has no reach: its setting goes, with its line.
    const after = check(updated, { kits: kits(TWO) });
    const clean = applyTextEdits(updated, staleSettingEdits(after));
    expect(clean).toContain("use Sea tentacle 2 fin 2\n\ntentacle(2)");
    expect(check(clean, { kits: kits(TWO) }).ok).toBe(true);
    expect(newerItems(check(clean, { kits: kits(TWO) }))).toEqual([]);
  });
});

describe("kit blocks for sharing", () => {
  const REEF =
    "kit Reef\n\n// A rock to stand on.\npart rock() {\n  shape cube\n  lay { grow 0.5 }\n}\n\npart coral() {\n  lay { grow 2 }\n}\n";
  const SEA2 = SEA.replace("kit Sea\n", "kit Sea\n\nuse Reef rock 1\n").replace(
    "part fin(size) version 2 {\n  lay { grow size }\n}",
    "part fin(size) version 2 {\n  lay { grow size }\n  rock()\n}",
  );
  const lib = (name: string) => (name === "Sea" ? SEA2 : name === "Reef" ? REEF : undefined);
  const CREATURE = "creature Fish\n\nuse Sea fin 2 {\n  speed = 3\n}\n\nshape ball\nfin(1)\n";

  it("carries only what it uses, and builds the same with no kits around", () => {
    const program = check(CREATURE, { kits: lib });
    expect(program.ok).toBe(true);
    const shared = withKitBlocks(program);
    expect(shared).toContain("kit Sea {\n  use Reef rock 1\n\n  gene speed");
    expect(shared).toContain(
      "  part fin(size) version 2 {\n    lay { grow size }\n    rock()\n  }\n}",
    );
    expect(shared).not.toContain("tentacle");
    expect(shared).toContain("kit Reef {\n  // A rock to stand on.\n  part rock() {");
    expect(shared).not.toContain("coral");
    const alone = check(shared);
    expect(alone.diagnostics).toEqual([]);
    const a = build(program, {});
    const b = build(alone, {});
    expect(b.shapes).toEqual(a.shapes);
    // Shared twice, it doesn't carry them twice.
    expect(withKitBlocks(alone)).toBe(shared);
  });

  it("takes the blocks back out as kits, merging with kits already kept", () => {
    const shared = withKitBlocks(check(CREATURE, { kits: lib }));
    const fresh = kitsFromBlocks(shared, () => undefined);
    expect(fresh.clashes).toEqual([]);
    expect(fresh.text).toBe(CREATURE);
    expect(fresh.kits.map((k) => k.name)).toEqual(["Sea", "Reef"]);
    const sea = fresh.kits[0]!.text;
    expect(sea.startsWith("kit Sea\n\nuse Reef rock 1\n\ngene speed")).toBe(true);
    const back = (n: string) => fresh.kits.find((k) => k.name === n)?.text;
    expect(check(fresh.text, { kits: back }).ok).toBe(true);

    // A kept Sea with only version 1 of fin gets version 2; Reef, the same, needs nothing.
    const older = "kit Sea\n\npart fin(size) {\n  lay { grow 1 }\n}\n";
    const merged = kitsFromBlocks(shared, (n) =>
      n === "Sea" ? older : n === "Reef" ? REEF : undefined,
    );
    expect(merged.clashes).toEqual([]);
    expect(merged.kits.map((k) => k.name)).toEqual(["Sea"]);
    expect(merged.kits[0]!.text).toContain(
      "part fin(size) {\n  lay { grow 1 }\n}\n\nuse Reef rock 1",
    );
    expect(merged.kits[0]!.text).toContain("part fin(size) version 2 {");

    // A kept Sea whose fin version 2 is other code clashes.
    const other = "kit Sea\n\npart fin(size) version 2 {\n  lay { grow 9 }\n}\n";
    expect(kitsFromBlocks(shared, (n) => (n === "Sea" ? other : undefined)).clashes).toEqual([
      { kit: "Sea", item: "fin", version: 2 },
    ]);
  });
});

describe("renaming a kit", () => {
  it("moves the use line and the variants' kit genes to the new name", () => {
    const text =
      "creature A\n\nuse Sea tentacle 1 {\n  tentacle.reach = 0.9\n}\n\ntentacle(2)\n\nvariant Long {\n  Sea.tentacle.reach = 1.5\n}\n";
    const program = check(text, { kits: kits(SEA) });
    expect(program.ok).toBe(true);
    const renamed = applyTextEdits(text, renameKitEdits(program, "Sea", "Ocean"));
    expect(renamed).toContain("use Ocean tentacle 1 {");
    expect(renamed).toContain("  Ocean.tentacle.reach = 1.5\n");
    const ocean = SEA.replace("kit Sea", "kit Ocean");
    const after = check(renamed, { kits: (n) => (n === "Ocean" ? ocean : undefined) });
    expect(after.ok).toBe(true);
    expect(after.variants[0]!.values.get("Ocean.tentacle.reach")).toBe(1.5);
    expect(renameKitEdits(program, "Reef", "Rock")).toEqual([]);
  });
});

describe("old versions in a kit", () => {
  const TWO = SEA.replace(
    "part fin(size) version 2 {",
    "// The first fin.\npart fin(size) {\n  lay { grow 1 }\n}\n\npart fin(size) version 2 {",
  );

  it("lists every version, and which is newest", () => {
    const list = kitVersions(TWO);
    expect(list.map((v) => [v.name, v.version, v.newest])).toEqual([
      ["speed", 1, true],
      ["tentacle", 1, true],
      ["fin", 1, false],
      ["fin", 2, true],
      ["bend", 1, true],
    ]);
    const fin = list[2]!;
    expect(TWO.slice(fin.start, fin.end)).toBe(
      "// The first fin.\npart fin(size) {\n  lay { grow 1 }\n}",
    );
    expect(TWO.slice(fin.inside!.start, fin.inside!.end)).toBe("\n  lay { grow 1 }\n");
    expect(list[0]!.inside).toBeUndefined();
    expect(kitVersions("creature A\n")).toEqual([]);
  });

  it("takes out one version with its comment and a blank line", () => {
    expect(applyTextEdits(TWO, removeVersionEdits(TWO, "fin", 1))).toBe(SEA);
    expect(removeVersionEdits(TWO, "fin", 3)).toEqual([]);
  });
});

describe("putting a part in a kit", () => {
  const SQUID = `creature Squid
// A squid.

shape ball
lay { grow 2 }
repeat 4 as i {
  branch {
    roll i * 90
    tentacle(3)
  }
}

// One arm.
part tentacle(n) {
  gene reach = 0.6 in 0.2..2
  repeat n {
    forward reach
    lay { grow (0.3, 0.3, bend(reach)) }
  }
}

function bend(x) {
  return x * 2
}

variant Long {
  tentacle.reach = 1.5
}
`;

  it("moves the part and what it calls, and the creature looks the same", () => {
    const moved = moveToKit(check(SQUID), "tentacle", "Sea", undefined);
    if ("problem" in moved) throw new Error(moved.problem);
    expect(moved.moved).toEqual(["tentacle", "bend"]);
    expect(moved.kit).toBe(
      "kit Sea\n\n// One arm.\npart tentacle(n) {\n  gene reach = 0.6 in 0.2..2\n  repeat n {\n    forward reach\n    lay { grow (0.3, 0.3, bend(reach)) }\n  }\n}\n\nfunction bend(x) {\n  return x * 2\n}\n",
    );
    expect(moved.text).toBe(
      "creature Squid\n// A squid.\n\nuse Sea\n\nshape ball\nlay { grow 2 }\nrepeat 4 as i {\n  branch {\n    roll i * 90\n    tentacle(3)\n  }\n}\n\nvariant Long {\n  Sea.tentacle.reach = 1.5\n}\n",
    );
  });

  it("adds to a kit that's there, unless it has the name already", () => {
    const kit = "kit Sea\n\npart fin() {\n  lay\n}\n";
    const moved = moveToKit(check(SQUID), "tentacle", "Sea", kit);
    if ("problem" in moved) throw new Error(moved.problem);
    expect(
      moved.kit.startsWith("kit Sea\n\npart fin() {\n  lay\n}\n\n// One arm.\npart tentacle(n) {"),
    ).toBe(true);
    expect(moveToKit(check(SQUID), "tentacle", "Sea", moved.kit)).toEqual({
      problem: "The kit Sea already has a tentacle.",
    });
  });

  it("refuses a part that uses the creature's own genes", () => {
    const text = SQUID.replace("gene reach = 0.6 in 0.2..2\n", "")
      .replace("shape ball", "gene reach = 0.6 in 0.2..2\nshape ball")
      .replace("variant Long {\n  tentacle.reach = 1.5\n}\n", "");
    expect(check(text).ok).toBe(true);
    const moved = moveToKit(check(text), "tentacle", "Sea", undefined);
    expect("problem" in moved && moved.problem).toMatch(
      /^tentacle uses reach, which belongs to Squid, and a kit can't see/,
    );
  });
});
