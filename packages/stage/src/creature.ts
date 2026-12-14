// A creature in the app: a checked program and the values of its genes, which may differ from the
// values written in the program after mutating, breeding or morphing. A background file is shown
// and bred the same way, as a creature with no shapes.

import {
  build,
  buildBackground,
  check,
  patternOnBall,
  valuesOf,
  type BuildOptions,
  type BuildResult,
  type CheckResult,
  type Value,
} from "@genocode/core";

export interface Creature {
  program: CheckResult;
  values: Map<string, Value>;
  /** The variant it is, for creatures from a family. */
  variant?: string;
}

/** A creature with the gene values written in its program. */
export function fromProgram(program: CheckResult): Creature {
  return { program, values: valuesOf(program.genes) };
}

/**
 * The creature's family: the creature itself, then each of its variants (docs/LANGUAGE.md section
 * 6.6). Just the creature when it has none.
 */
export function familyOf(c: Creature): Creature[] {
  const variants = c.program.variants.map((v) => ({
    program: c.program,
    values: valuesOf(c.program.genes, v.values),
    variant: v.name,
  }));
  return [c, ...variants];
}

/**
 * Checks text, reusing the last result when neither the text nor the kits have changed: the editor
 * and the view share it. A creature that says `use Sea` finds Sea through `setKits`.
 */
export function checkText(text: string): CheckResult {
  if (lastChecked?.text !== text || lastStamp !== kitStamp) {
    lastChecked = check(text, { kits: kitSource });
    lastStamp = kitStamp;
  }
  return lastChecked;
}
let lastChecked: CheckResult | undefined;
let lastStamp = 0;

let kitSource: (name: string) => string | undefined = () => undefined;
let kitStamp = 0;

/**
 * Where checks find the kits creatures use (docs/LANGUAGE.md section 3.1): the text of the kit
 * called `name`, or undefined. Call it again whenever a kit changes, so creatures are checked again.
 */
export function setKits(source: (name: string) => string | undefined): void {
  kitSource = source;
  kitStamp++;
}

/**
 * The kit files a program uses, and those they use, by name: what another place needs to check it
 * the same way (the build worker). Kits that come as blocks in the text aren't needed.
 */
export function kitTexts(program: CheckResult): Record<string, string> {
  const out: Record<string, string> = {};
  const visit = (p: CheckResult) => {
    for (const kit of p.kits) {
      if (kit.from !== "library" || kit.name in out) continue;
      out[kit.name] = kit.program.text;
      visit(kit.program);
    }
  };
  visit(program);
  return out;
}

/** Builds a creature and its background, by default in the rest pose. */
export function buildCreature(
  c: Creature,
  inputs: BuildOptions["inputs"] = {},
  trace = false,
): { built: BuildResult; background: Value | undefined } {
  const options = { genes: c.values, inputs };
  if (c.program.file.kind === "kit") {
    // A kit is shown as its parts, side by side, with the kit's genes (section 3.1).
    const sheet = kitSheet(c.program);
    if (!sheet)
      return {
        built: { shapes: [], diagnostics: [], printed: [], ok: true },
        background: undefined,
      };
    const genes = new Map([...c.values].map(([k, v]) => [`${c.program.file.name}.${k}`, v]));
    return { built: build(sheet, { ...options, genes }), background: undefined };
  }
  if (c.program.file.kind === "pattern") {
    // A pattern file is shown on a ball that wears it, with the same genes (section 14.1).
    const ball = previewOf(c.program);
    return { built: build(ball, options), background: undefined };
  }
  const built =
    c.program.file.kind === "creature"
      ? build(c.program, { ...options, trace })
      : { shapes: [], diagnostics: [], printed: [], ok: true };
  return { built, background: buildBackground(c.program, options).fill };
}

const sheets = new Map<string, CheckResult | undefined>();

/**
 * A kit as a creature that uses it and lays each of its parts once, side by side, every parameter
 * given 3 (enough for a count to show a few), so a kit can be shown. Undefined when it has no parts or has mistakes.
 */
export function kitSheet(program: CheckResult): CheckResult | undefined {
  const key = `${kitStamp}|${program.text}`;
  if (sheets.has(key)) return sheets.get(key);
  let sheet: CheckResult | undefined;
  const name = program.file.name;
  const parts = [...program.parts.values()];
  if (program.ok && parts.length > 0) {
    const calls = parts.map((p, i) =>
      [
        "branch {",
        `  move (${(i - (parts.length - 1) / 2) * 4}, 0, 0)`,
        `  ${p.name}${p.params.length > 0 ? `(${p.params.map(() => "3").join(", ")})` : ""}`,
        "}",
      ].join("\n"),
    );
    const text = `creature ${name}\nuse ${name}\n\n${calls.join("\n")}\n`;
    const checked = check(text, { kits: (n) => (n === name ? program.text : kitSource(n)) });
    if (checked.ok) sheet = checked;
  }
  if (sheets.size > 32) sheets.clear();
  sheets.set(key, sheet);
  return sheet;
}

const previews = new Map<string, CheckResult>();

/** A pattern file as a creature: a ball wearing it, so it can be shown and bred. */
function previewOf(program: CheckResult): CheckResult {
  let ball = previews.get(program.text);
  if (ball === undefined) {
    ball = patternOnBall(program);
    if (previews.size > 32) previews.clear();
    previews.set(program.text, ball);
  }
  return ball;
}

/** Whether a program can be shown and bred: a creature or background that checked without errors. */
export function breedable(program: CheckResult | undefined): boolean {
  return program !== undefined && program.ok && program.file.kind !== "dance";
}
