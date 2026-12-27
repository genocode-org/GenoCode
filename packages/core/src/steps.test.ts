import { describe, expect, it } from "vitest";
import { check } from "./checker.js";
import { build } from "./interpreter.js";
import {
  branchSlid,
  dropGene,
  geneNameFor,
  layShape,
  makeGene,
  makePart,
  placeShape,
  press,
  removeStep,
  setGeneRange,
  setLook,
  setStepValue,
  shapePlacement,
  stepLook,
  stepsOf,
  stepValues,
  usePart,
  wrapStep,
  type StepChange,
} from "./steps.js";
import { applyEdits } from "./symbols.js";

const SIZES = { move: 1, turn: 10, grow: 1.25 };

/** The text after a change, and the line the turtle stands at. */
function after(text: string, change: StepChange | undefined): { text: string; line: string } {
  expect(change).toBeDefined();
  const out = applyEdits(text, change!.edits);
  expect(check(out).ok).toBe(true);
  const at = change!.at;
  return { text: out, line: at === undefined ? "" : out.slice(at).split("\n")[0]! };
}

const atLine = (text: string, line: string): number => {
  const at = text.indexOf(line);
  expect(at).toBeGreaterThanOrEqual(0);
  return at;
};

describe("stepsOf", () => {
  it("lists a creature's statements in plain words", () => {
    const p = check(
      [
        "creature Critter",
        "gene reach = 2 in 1..4",
        "lay { grow 3 }",
        "pitch -50",
        "forward reach",
        "shape cone",
        "symmetric x {",
        "  ear",
        "}",
        "part ear {",
        "  back 1",
        "  lay",
        "}",
      ].join("\n"),
    );
    const steps = stepsOf(p);
    expect(steps.main.map((s) => [s.label, s.detail])).toEqual([
      ["Ball", "reshaped"],
      ["Turn up", "50°"],
      ["Forward", "reach"],
      ["Shape", "cone from here on"],
      ["Mirror", "left and right"],
    ]);
    expect(steps.main[1]!.number?.value).toBe(-50);
    expect(steps.main[2]!.number).toBeUndefined();
    expect(steps.main[4]!.children.map((s) => s.label)).toEqual(["Part ear"]);
    expect(steps.parts[0]!.steps.map((s) => s.label)).toEqual(["Back", "Shape"]);
  });

  it("takes a shape line just above a lay into the lay's step", () => {
    const p = check("creature C\nshape cone\nlay\nlay");
    const steps = stepsOf(p).main;
    expect(steps.map((s) => s.label)).toEqual(["Cone", "Cone"]);
    expect(p.text.slice(steps[0]!.span.start, steps[0]!.span.end)).toBe("shape cone\nlay");
  });
});

describe("layShape", () => {
  it("starts an empty creature", () => {
    const text = "creature C\n// A new one.\n";
    const a = after(text, layShape(check(text), undefined, "ball", "ball"));
    expect(a.text).toBe("creature C\n// A new one.\n\nlay\n");
    expect(a.line).toBe("lay");
  });

  it("sets the shape when it's another one", () => {
    const text = "creature C\nlay\n";
    const a = after(text, layShape(check(text), atLine(text, "lay"), "cone", "ball"));
    expect(a.text).toBe("creature C\nlay\nshape cone\nlay\n");
    expect(a.line).toBe("lay");
    expect(build(check(a.text)).shapes.map((s) => s.shape)).toEqual(["ball", "cone"]);
  });

  it("leaves what comes after where it is", () => {
    const text = "creature C\nlay\nforward 2\nlay\n";
    const p = check(text);
    const a = after(text, layShape(p, atLine(text, "lay"), "cube", "ball"));
    expect(a.text).toBe("creature C\nlay\nbranch {\n  forward 2\n  lay\n}\nshape cube\nlay\n");
    const was = build(p).shapes.map((s) => s.matrix);
    const now = build(check(a.text)).shapes;
    expect(now.slice(0, 2).map((s) => s.matrix)).toEqual(was);
    // The new one is laid where the turtle stood at the chosen step.
    expect(now[2]!.matrix.slice(12, 15)).toEqual([0, 0, 0]);
  });

  it("goes after side branches without wrapping them", () => {
    const text = "creature C\nlay\nbranch {\n  forward 2\n  lay\n}\n";
    const a = after(text, layShape(check(text), atLine(text, "lay"), "ball", "ball"));
    expect(a.text).toBe("creature C\nlay\nbranch {\n  forward 2\n  lay\n}\nlay\n");
  });

  it("keeps later shapes as they were when put in the line", () => {
    const text = "creature C\nlay\nforward 2\nlay\n";
    const a = after(text, layShape(check(text), atLine(text, "lay"), "cube", "ball", "between"));
    expect(a.text).toBe("creature C\nlay\nshape cube\nlay\nshape ball\nforward 2\nlay\n");
    expect(build(check(a.text)).shapes.map((s) => s.shape)).toEqual(["ball", "cube", "ball"]);
  });

  it("works inside a part, keeping its indentation", () => {
    const text = "creature C\near\npart ear {\n  forward 1\n  lay\n}\n";
    const a = after(text, layShape(check(text), atLine(text, "  lay") + 2, "ring", "ball"));
    expect(a.text).toBe(
      "creature C\near\npart ear {\n  forward 1\n  lay\n  shape ring\n  lay\n}\n",
    );
  });
});

describe("press", () => {
  it("adds a step, then changes its number", () => {
    let text = "creature C\nlay\n";
    let a = after(text, press(check(text), atLine(text, "lay"), "forward", SIZES));
    expect(a.text).toBe("creature C\nlay\nforward 1\n");
    text = a.text;
    a = after(text, press(check(text), atLine(text, "forward"), "forward", SIZES));
    expect(a.text).toBe("creature C\nlay\nforward 2\n");
    expect(a.line).toBe("forward 2");
  });

  it("takes the step out when nothing is left of it", () => {
    const text = "creature C\nlay\nforward 1\n";
    const a = after(text, press(check(text), atLine(text, "forward"), "back", SIZES));
    expect(a.text).toBe("creature C\nlay\n");
    expect(a.line).toBe("lay");
  });

  it("turns, rolls and grows, in the everyday words", () => {
    const text = "creature C\nlay\n";
    const line = (what: Parameters<typeof press>[2]) =>
      after(text, press(check(text), atLine(text, "lay"), what, SIZES)).line;
    expect(line("up")).toBe("turn up 10");
    expect(line("left")).toBe("turn left 10");
    expect(line("roll-left")).toBe("roll left 10");
    expect(line("down")).toBe("turn down 10");
    expect(line("right")).toBe("turn right 10");
    expect(line("roll-right")).toBe("roll right 10");
    expect(line("bigger")).toBe("grow 1.25");
    expect(line("smaller")).toBe("grow 0.8");
  });

  it("undoes a grow by the opposite press", () => {
    const text = "creature C\nlay\ngrow 1.25\n";
    const a = after(text, press(check(text), atLine(text, "grow"), "smaller", SIZES));
    expect(a.text).toBe("creature C\nlay\n");
  });
});

describe("removeStep", () => {
  it("takes out a lay with its shape line", () => {
    const text = "creature C\nlay\nshape cone\nlay // the hat\nforward 1\n";
    const p = check(text);
    const hat = stepsOf(p).main[1]!;
    const a = after(text, removeStep(p, hat.at, hat.span));
    expect(a.text).toBe("creature C\nlay\nforward 1\n");
    expect(a.line).toBe("lay");
  });
});

describe("a traced build", () => {
  it("says where the turtle stood after each statement, and which line laid each shape", () => {
    const text = "creature C\nlay\nforward 2\nshape cone\nlay { grow 2 }\n";
    const p = check(text);
    const built = build(p, { trace: true });
    expect(built.turtles!.get(atLine(text, "forward"))!.position).toEqual([0, 0, 2]);
    expect(built.turtles!.get(atLine(text, "lay {"))!.shape).toBe("cone");
    expect(built.turtles!.get(atLine(text, "lay {"))!.size).toEqual([1, 1, 1]);
    expect(built.shapes.map((s) => s.span!.start)).toEqual([
      atLine(text, "lay"),
      atLine(text, "lay {"),
    ]);
    expect(build(p).shapes[0]!.span).toBeUndefined();
  });
});

describe("placing a laid shape", () => {
  it("reads a lay's block and writes it back the same", () => {
    const text =
      "creature C\nlay { move (0.5, 0, 1); yaw 30; pitch -20; roll 45; grow (1, 0.5, 2) }\n";
    const p = check(text);
    const at = atLine(text, "lay");
    const placement = shapePlacement(p, at)!;
    expect(after(text, placeShape(p, at, placement)).text).toBe(text);
    // The shape is laid just where it was.
    const was = build(p).shapes[0]!.matrix;
    const now = build(check(after(text, placeShape(p, at, placement)).text)).shapes[0]!.matrix;
    now.forEach((n, i) => expect(n).toBeCloseTo(was[i]!, 6));
  });

  it("keeps a shape where commands in another order put it", () => {
    const text = "creature C\nforward 2\nlay { grow 2; roll 30; forward 1; pitch 40 }\n";
    const p = check(text);
    const at = atLine(text, "lay");
    const a = after(text, placeShape(p, at, shapePlacement(p, at)!));
    const was = build(p).shapes[0]!.matrix;
    const now = build(check(a.text)).shapes[0]!.matrix;
    now.forEach((n, i) => expect(n).toBeCloseTo(was[i]!, 2));
  });

  it("writes a plain lay when nothing is left to say", () => {
    const text = "creature C\nlay { grow 2 } // body\n";
    const p = check(text);
    const at = atLine(text, "lay");
    const plain = { ...shapePlacement(p, at)!, size: [1, 1, 1] as [number, number, number] };
    expect(after(text, placeShape(p, at, plain)).text).toBe("creature C\nlay // body\n");
  });

  it("leaves shapes placed by formulas alone", () => {
    const text = "creature C\ngene w = 1 in 0.5..2\nlay { grow w * 2 }\n";
    expect(shapePlacement(check(text), atLine(text, "lay"))).toBeUndefined();
  });

  it("keeps genes as genes, writing a changed one's new value into it", () => {
    const text = "creature C\ngene w = 1 in 0.5..2\nlay { yaw 30; grow (w, 1, 2) }\n";
    const p = check(text);
    const at = atLine(text, "lay");
    const placement = shapePlacement(p, at)!;
    expect(placement.size).toEqual([1, 1, 2]);
    // Nothing changed: the code stays as it is.
    expect(after(text, placeShape(p, at, placement)).text).toBe(text);
    // Stretched wider than the gene's range, and taller.
    const a = after(text, placeShape(p, at, { ...placement, size: [3, 1.5, 2] }));
    expect(a.text).toBe("creature C\ngene w = 3 in 0.5..3\nlay { yaw 30; grow (w, 1.5, 2) }\n");
    expect(a.line).toBe("lay { yaw 30; grow (w, 1.5, 2) }");
  });

  it("writes out one way of a size that a gene set for all three", () => {
    const text = "creature C\ngene big = 2 in 1..4\nlay { grow big }\n";
    const p = check(text);
    const at = atLine(text, "lay");
    const a = after(text, placeShape(p, at, { ...shapePlacement(p, at)!, size: [2, 2, 5] }));
    expect(a.text).toBe("creature C\ngene big = 2 in 1..4\nlay { grow (big, big, 5) }\n");
    const b = after(text, placeShape(p, at, { ...shapePlacement(p, at)!, size: [3, 3, 3] }));
    expect(b.text).toBe("creature C\ngene big = 3 in 1..4\nlay { grow big }\n");
  });
});

describe("grouping steps", () => {
  const text = "creature C\nlay\nshape cone\nlay { move (1, 1, 0) } // ear\nforward 1\n";
  const ear = () => {
    const p = check(text);
    return { p, step: stepsOf(p).main[1]! };
  };

  it("puts a step in a side branch, then mirrors the branch", () => {
    const { p, step } = ear();
    const a = after(text, wrapStep(p, step.at, "branch", step.span));
    expect(a.text).toBe(
      "creature C\nlay\nbranch {\n  shape cone\n  lay { move (1, 1, 0) } // ear\n}\nforward 1\n",
    );
    expect(a.line).toBe("branch {");
    const b = after(a.text, wrapStep(check(a.text), atLine(a.text, "branch"), "mirror"));
    expect(b.text).toContain("symmetric x {\n  shape cone");
    expect(build(check(b.text)).shapes).toHaveLength(3);
  });

  it("repeats a step", () => {
    const { p, step } = ear();
    const a = after(text, wrapStep(p, step.at, "repeat", step.span));
    expect(a.text).toContain("repeat 2 {\n  shape cone\n  lay { move (1, 1, 0) } // ear\n}");
  });

  it("makes a part of what's inside a mirror, and uses it again", () => {
    const start = "creature C\nlay\nsymmetric x {\n  shape cone\n  lay { move (1, 1, 0) }\n}\n";
    const p = check(start);
    const made = makePart(p, atLine(start, "symmetric"), "ear");
    expect("error" in made).toBe(false);
    const a = after(start, made as StepChange);
    expect(a.text).toBe(
      "creature C\nlay\nsymmetric x {\n  ear\n}\n\npart ear {\n  shape cone\n  lay { move (1, 1, 0) }\n}\n",
    );
    expect(a.line).toBe("ear");
    expect(build(check(a.text)).shapes.map((s) => s.matrix)).toEqual(
      build(p).shapes.map((s) => s.matrix),
    );
    expect(stepsOf(check(a.text)).parts).toMatchObject([{ name: "ear", params: 0 }]);
    const used = after(a.text, usePart(check(a.text), atLine(a.text, "lay"), "ear"));
    expect(used.text).toContain("}\nbranch {\n  ear\n}\n\npart ear {");
  });

  it("says why a part can't be made", () => {
    const { p, step } = ear();
    expect(makePart(p, step.at, "two words", step.span)).toHaveProperty("error");
    const twice = "creature C\nlay\npart ear {\n  lay\n}\n";
    expect(makePart(check(twice), atLine(twice, "lay"), "ear")).toEqual({
      error: "There's a ear already. Pick another name.",
    });
    // A part can't see a value that belongs to the branch around it.
    const local = "creature C\nbranch {\n  let w = 2\n  lay { grow w }\n}\n";
    expect(makePart(check(local), atLine(local, "lay"), "blob")).toHaveProperty("error");
  });
});

describe("a step's values and genes", () => {
  it("lists the numbers of a step", () => {
    const text =
      "creature C\ngene n = 3 in 1..6 step 1\nforward 2\nrepeat n {\n  lay { move (1, 0, 0); grow (1, 2, 3) }\n}\nlay\n";
    const p = check(text);
    expect(stepValues(p, atLine(text, "forward"))).toEqual([
      { key: "n", label: "How far", text: "2", value: 2 },
    ]);
    expect(stepValues(p, atLine(text, "repeat"))).toEqual([
      {
        key: "n",
        label: "How many times",
        text: "n",
        value: 3,
        gene: "n",
        range: [1, 6],
        whole: true,
      },
    ]);
    expect(stepValues(p, atLine(text, "lay {")).map((v) => v.label)).toEqual([
      "Across",
      "Up",
      "Along",
      "Wide",
      "High",
      "Long",
    ]);
    expect(stepValues(p, atLine(text, "lay\n")).map((v) => [v.label, v.value])).toEqual([
      ["Size", 1],
    ]);
  });

  it("makes a number a gene, and plain again", () => {
    const text = "creature C\n// A thing.\nlay\nforward 2\n";
    const p = check(text);
    const at = atLine(text, "forward");
    expect(geneNameFor(p, at, "n")).toBe("reach");
    const a = after(text, makeGene(p, at, "n", "reach") as StepChange);
    expect(a.text).toBe(
      "creature C\n// A thing.\n\ngene reach = 2 in 1..4\n\nlay\nforward reach\n",
    );
    expect(a.line).toBe("forward reach");
    const made = check(a.text);
    // A second number of the same kind gets another name.
    const two = "creature C\ngene reach = 2 in 1..4\nforward 3\n";
    expect(geneNameFor(check(two), atLine(two, "forward"), "n")).toBe("reach_2");
    const b = after(a.text, dropGene(made, atLine(a.text, "forward"), "n"));
    expect(b.text).toBe("creature C\n// A thing.\n\nlay\nforward 2\n");
  });

  it("declares a part's gene in the part", () => {
    const text = "creature C\near\n\npart ear {\n  lay { grow (0.5, 0.5, 1) }\n}\n";
    const p = check(text);
    const at = atLine(text, "lay");
    const a = after(text, makeGene(p, at, "l", "long") as StepChange);
    expect(a.text).toBe(
      "creature C\near\n\npart ear {\n  gene long = 1 in 0.5..2\n  lay { grow (0.5, 0.5, long) }\n}\n",
    );
    expect(check(a.text).genes.map((g) => g.fullName)).toEqual(["ear.long"]);
    // A second gene goes below the first.
    const b = after(
      a.text,
      makeGene(check(a.text), atLine(a.text, "lay"), "w", "wide") as StepChange,
    );
    expect(b.text).toContain("  gene long = 1 in 0.5..2\n  gene wide = 0.5 in 0.25..1\n  lay {");
  });

  it("keeps a gene's line while something else uses it", () => {
    const text = "creature C\ngene r = 2 in 1..4\nforward r\nback r\n";
    const p = check(text);
    const a = after(text, dropGene(p, atLine(text, "forward"), "n"));
    expect(a.text).toBe("creature C\ngene r = 2 in 1..4\nforward 2\nback r\n");
  });

  it("gives a number, or its gene, a new value", () => {
    const text = "creature C\ngene r = 2 in 1..4\nforward r\nyaw 10\nlay\n";
    const p = check(text);
    expect(after(text, setStepValue(p, atLine(text, "yaw"), "n", 25)).text).toContain("yaw 25");
    expect(after(text, setStepValue(p, atLine(text, "forward"), "n", 5)).text).toContain(
      "gene r = 5 in 1..5\nforward r",
    );
    expect(after(text, setStepValue(p, atLine(text, "lay"), "size", 3)).text).toContain(
      "lay { grow 3 }",
    );
  });

  it("says why a gene can't be made", () => {
    const text = "creature C\ngene reach = 2 in 1..4\nforward 3\n";
    const p = check(text);
    expect(makeGene(p, atLine(text, "forward"), "n", "reach")).toHaveProperty("error");
    expect(makeGene(p, atLine(text, "forward"), "n", "2x")).toHaveProperty("error");
  });
});

describe("several steps together", () => {
  const text = "creature C\nlay\npitch -30\nforward 2\nshape cone\nlay\nforward 1\n";
  const run = () => {
    const p = check(text);
    const steps = stepsOf(p).main;
    return { p, first: steps[1]!, last: steps[3]! };
  };

  it("go in a branch together", () => {
    const { p, first, last } = run();
    const a = after(text, wrapStep(p, first.at, "branch", first.span, last.at));
    expect(a.text).toBe(
      "creature C\nlay\nbranch {\n  pitch -30\n  forward 2\n  shape cone\n  lay\n}\nforward 1\n",
    );
  });

  it("become one part", () => {
    const { p, first, last } = run();
    const a = after(text, makePart(p, first.at, "horn", first.span, last.at) as StepChange);
    expect(a.text).toBe(
      "creature C\nlay\nhorn\nforward 1\n\npart horn {\n  pitch -30\n  forward 2\n  shape cone\n  lay\n}\n",
    );
  });

  it("are taken out together", () => {
    const { p, first, last } = run();
    const a = after(text, removeStep(p, first.at, first.span, last.at));
    expect(a.text).toBe("creature C\nlay\nforward 1\n");
    expect(a.line).toBe("lay");
  });
});

describe("a shape's look", () => {
  it("takes the look lines above a lay into its step", () => {
    const text = "creature C\ncolour red\nshape cone\nshine 0.5\nlay\nlay\n";
    const p = check(text);
    const steps = stepsOf(p).main;
    expect(steps.map((s) => s.label)).toEqual(["Cone", "Cone"]);
    expect(p.text.slice(steps[0]!.span.start, steps[0]!.span.end)).toBe(
      "colour red\nshape cone\nshine 0.5\nlay",
    );
    expect(stepLook(p, steps[0]!.at, steps[0]!.span)).toEqual({
      colour: { text: "red", fixed: false },
      shine: { text: "0.5", fixed: false, value: 0.5 },
      texture: { text: undefined, fixed: false },
    });
    // The second lay has no lines of its own.
    expect(stepLook(p, steps[1]!.at, steps[1]!.span)!.colour.text).toBeUndefined();
    // The whole step goes when it's taken out.
    expect(after(text, removeStep(p, steps[0]!.at, steps[0]!.span)).text).toBe("creature C\nlay\n");
  });

  it("sets a colour on a new line, then changes that line", () => {
    const text = "creature C\nlay\nshape cone\nlay\n";
    const p = check(text);
    const cone = stepsOf(p).main[1]!;
    const a = after(text, setLook(p, cone.at, "colour", "#ff8800", cone.span));
    expect(a.text).toBe("creature C\nlay\ncolour #ff8800\nshape cone\nlay\n");
    expect(a.line).toBe("lay");
    const p2 = check(a.text);
    const again = stepsOf(p2).main[1]!;
    const b = after(a.text, setLook(p2, again.at, "colour", "#00ff00", again.span));
    expect(b.text).toBe("creature C\nlay\ncolour #00ff00\nshape cone\nlay\n");
    const shapes = build(check(b.text)).shapes;
    expect(shapes[0]!.colour.s).toBe(0);
    expect(shapes[1]!.colour.s).toBe(1);
  });

  it("sets shine and a texture, and knows a gene's colour is the gene's", () => {
    const text =
      "creature C\ngene skin = hsv(10, 1, 1) in hsv(0, 0.5, 0.5)..hsv(40, 1, 1)\ncolour skin\nlay\n";
    const p = check(text);
    const step = stepsOf(p).main[0]!;
    expect(stepLook(p, step.at, step.span)!.colour).toEqual({ text: "skin", fixed: true });
    const a = after(text, setLook(p, step.at, "shine", "0.6", step.span));
    const p2 = check(a.text);
    const s2 = stepsOf(p2).main[0]!;
    const b = after(a.text, setLook(p2, s2.at, "texture", "pattern(marble, 10, 1)", s2.span));
    const p3 = check(b.text);
    const s3 = stepsOf(p3).main[0]!;
    expect(stepLook(p3, s3.at, s3.span)).toMatchObject({
      shine: { value: 0.6 },
      texture: { kind: "marble", fixed: false },
    });
    expect(build(p3).shapes[0]!.texture).not.toBeNull();
    const c = after(b.text, setLook(p3, s3.at, "texture", "none", s3.span));
    expect(build(check(c.text)).shapes[0]!.texture).toBeNull();
  });
});

describe("a slid shape", () => {
  it("becomes a side branch, and slides on from there", () => {
    const text = "creature C\nlay\nshape cone\nlay { move (1, 0.5, 0); grow 2 }\n";
    const p = check(text);
    const a = after(text, branchSlid(p, atLine(text, "lay {")));
    expect(a.text).toBe(
      "creature C\nlay\nshape cone\nbranch {\n  move (1, 0.5, 0)\n  lay { grow 2 }\n}\n",
    );
    expect(a.line).toBe("lay { grow 2 }");
    expect(build(check(a.text)).shapes[1]!.matrix).toEqual(build(p).shapes[1]!.matrix);
    // Slid again: the branch's own move takes it.
    const again = a.text.replace("lay { grow 2 }", "lay { move (0, 0, 2); grow 2 }");
    const b = after(again, branchSlid(check(again), atLine(again, "lay {")));
    expect(b.text).toContain("branch {\n  move (1, 0.5, 2)\n  lay { grow 2 }\n}");
    expect(b.line).toBe("lay { grow 2 }");
  });

  it("is left alone when it hasn't moved", () => {
    const text = "creature C\nlay { grow 2 }\n";
    expect(branchSlid(check(text), atLine(text, "lay"))).toBeUndefined();
  });
});

describe("parts with values", () => {
  it("are used with 1 for each value, which then show as the step's numbers", () => {
    const text =
      "creature C\nlay\n\npart leg(reach, bend) {\n  pitch bend\n  forward reach\n  lay\n}\n";
    const p = check(text);
    const a = after(text, usePart(p, atLine(text, "lay"), "leg"));
    expect(a.text).toContain("lay\nbranch {\n  leg(1, 1)\n}\n");
    const p2 = check(a.text);
    const at = atLine(a.text, "leg(1");
    expect(stepValues(p2, at).map((v) => [v.label, v.value])).toEqual([
      ["reach", 1],
      ["bend", 1],
    ]);
    expect(after(a.text, setStepValue(p2, at, "a1", 30)).text).toContain("leg(1, 30)");
  });
});

describe("a gene's range", () => {
  it("is changed, keeping the value inside it", () => {
    const text = "creature C\ngene reach = 2 in 1..4\nforward reach\n";
    const p = check(text);
    expect(after(text, setGeneRange(p, "reach", 0.5, 8) as StepChange).text).toContain(
      "gene reach = 2 in 0.5..8",
    );
    expect(after(text, setGeneRange(p, "reach", 3, 6) as StepChange).text).toContain(
      "gene reach = 3 in 3..6",
    );
    expect(setGeneRange(p, "reach", 5, 5)).toHaveProperty("error");
  });
});

describe("dropping a shape away from the turtle", () => {
  it("lays it in a side branch that moves there", () => {
    const text = "creature C\nlay\n";
    const p = check(text);
    const a = after(text, layShape(p, atLine(text, "lay"), "cone", "ball", "aside", [1, 0.5, 0]));
    expect(a.text).toBe("creature C\nlay\nbranch {\n  move (1, 0.5, 0)\n  shape cone\n  lay\n}\n");
    expect(a.line).toBe("lay");
    expect(build(check(a.text)).shapes[1]!.matrix.slice(12, 15)).toEqual([1, 0.5, 0]);
  });

  it("uses a part there", () => {
    const text = "creature C\nlay\n\npart ear {\n  lay\n}\n";
    const a = after(text, usePart(check(text), atLine(text, "lay"), "ear", "aside", [0, 2, 0]));
    expect(a.text).toContain("branch {\n  move (0, 2, 0)\n  ear\n}");
  });
});

describe("the everyday turning words", () => {
  const WAYS = ["turn up", "turn down", "turn left", "turn right", "roll left", "roll right"];

  it("are listed by the way they turn, however they're written", () => {
    const label = (line: string) => {
      const s = stepsOf(check(`creature C\ngene a = 5 in 1..9\n${line}\nlay\n`)).main[0]!;
      return `${s.label} ${s.detail}`;
    };
    expect(label("turn up 30")).toBe("Turn up 30°");
    expect(label("turn up -30")).toBe("Turn down 30°");
    expect(label("turn up a")).toBe("Turn up a");
    expect(label("roll left a")).toBe("Roll left a");
    expect(label("pitch 30")).toBe("Turn down 30°");
    expect(label("pitch a")).toBe("Turn down a");
    expect(label("yaw -30")).toBe("Turn right 30°");
    expect(label("roll -30")).toBe("Roll left 30°");
  });

  it("grow with a press the same way, and swap for the opposite word past nothing", () => {
    const pressed = (line: string, what: Parameters<typeof press>[2]) => {
      const text = `creature C\nlay\n${line}\n`;
      return after(text, press(check(text), atLine(text, line), what, SIZES)).line;
    };
    expect(pressed("turn up 30", "up")).toBe("turn up 40");
    expect(pressed("turn up 30", "down")).toBe("turn up 20");
    expect(pressed("turn up 5", "down")).toBe("turn down 5");
    expect(pressed("turn right 5", "left")).toBe("turn left 5");
    expect(pressed("roll left 5", "roll-right")).toBe("roll right 5");
    expect(pressed("turn up 10", "down")).toBe("lay");
    // Written with `pitch`, it stays that way.
    expect(pressed("pitch -30", "up")).toBe("pitch -40");
  });

  it("place a laid shape as the creature shows it, and are written back the same", () => {
    for (const words of WAYS) {
      const text = `creature C\nlay { ${words} 30; grow (1, 0.5, 2) }\n`;
      const p = check(text);
      const at = atLine(text, "lay");
      const placed = shapePlacement(p, at)!;
      const matrix = build(p).shapes[0]!.matrix;
      for (let axis = 0; axis < 3; axis++) {
        for (let i = 0; i < 3; i++) {
          expect(placed.axes[axis]![i]! * placed.size[axis]!).toBeCloseTo(matrix[axis * 4 + i]!);
        }
      }
      expect(after(text, placeShape(p, at, placed)).text).toBe(text);
    }
  });

  it("are what a handle writes, and a gene keeps the word it's used with", () => {
    const plain = "creature C\nlay\n";
    const turned = shapePlacement(check("creature C\nlay { pitch -20 }\n"), 11)!;
    expect(after(plain, placeShape(check(plain), 11, turned)).text).toBe(
      "creature C\nlay { turn up 20 }\n",
    );
    const text = "creature C\ngene a = 30 in 0..45\nlay { turn up a }\n";
    const a = after(text, placeShape(check(text), atLine(text, "lay"), turned));
    expect(a.text).toBe("creature C\ngene a = 20 in 0..45\nlay { turn up a }\n");
  });

  it("follow a number typed in below nothing", () => {
    const text = "creature C\nturn up 30\nlay { roll left 10 }\n";
    const p = check(text);
    expect(after(text, setStepValue(p, atLine(text, "turn"), "n", -15)).line).toBe("turn down 15");
    expect(after(text, setStepValue(p, atLine(text, "lay"), "roll", -15)).line).toBe(
      "lay { roll right 15 }",
    );
    expect(stepValues(p, atLine(text, "lay")).map((v) => v.label)).toContain("Rolled left");
    expect(geneNameFor(p, atLine(text, "turn"), "n")).toBe("angle");
  });
});

describe("kits and cameras", () => {
  const kits = (name: string) =>
    name === "Sea"
      ? "kit Sea\n\npart tentacle(reach) {\n  forward reach\n  lay\n  forward reach\n  lay\n}\n"
      : undefined;

  it("keep the turtle at the creature's own steps", () => {
    const text = "creature C\nuse Sea\n\nlay\ntentacle(2)\nforward 1\nlay\n";
    const inFile = `${text}\n${kits("Sea")!.replace("kit Sea\n\n", "kit Sea {\n")}}\n`;
    for (const p of [check(text, { kits }), check(inFile)]) {
      expect(p.ok).toBe(true);
      expect(stepsOf(p).main.map((s) => s.label)).toEqual([
        "Ball",
        "Part tentacle",
        "Forward",
        "Shape",
      ]);
      const built = build(p, { trace: true });
      const call = atLine(text, "tentacle");
      const ats = ["lay", "tentacle", "forward"].map((l) => atLine(text, l));
      expect(ats.map((at) => built.turtles!.get(at)!.position[2])).toEqual([0, 4, 5]);
      // None of the kit's own statements are in it.
      const own = p.file.items.map((s) => s.span.start);
      expect([...built.turtles!.keys()].filter((at) => !own.includes(at))).toEqual([]);
      // A kit's shapes belong to the call that used it.
      expect(built.shapes.map((s) => s.span!.start).slice(1, 3)).toEqual([call, call]);
      expect(stepValues(p, call).map((v) => v.label)).toEqual(["reach"]);
    }
  });

  it("have the first steps go below the kits a creature uses", () => {
    const text = "creature C\nuse Sea\n";
    const change = layShape(check(text, { kits }), undefined, "ball", "ball")!;
    expect(applyEdits(text, change.edits)).toBe("creature C\nuse Sea\n\nlay\n");
  });

  it("list a camera, and leave out lines that aren't steps", () => {
    const text = "creature C\nshuffle variants\nlay\nbranch {\n  forward 5\n  camera\n}\n";
    const steps = stepsOf(check(text)).main;
    expect(steps.map((s) => s.label)).toEqual(["Ball", "Side branch"]);
    expect(steps[1]!.children.map((s) => s.label)).toEqual(["Forward", "Camera"]);
  });
});
