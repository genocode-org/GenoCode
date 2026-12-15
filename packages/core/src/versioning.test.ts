import { describe, expect, it } from "vitest";
import { check } from "./checker.js";
import {
  applyTextEdits,
  keepVersions,
  newerItems,
  pinEdits,
  staleSettingEdits,
  updateEdits,
} from "./versioning.js";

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
