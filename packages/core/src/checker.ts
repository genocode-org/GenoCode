// Checks a parsed file against the rules of docs/LANGUAGE.md: names, genes, where each statement
// may appear, what functions may do, and types wherever they're known without running the program.

import {
  commandWords,
  EFFECT_FLAGS,
  EFFECT_LINES,
  TRIGGER_KINDS,
  type Block,
  type Comment,
  type Effect,
  type Expr,
  type FunctionDecl,
  type GeneDecl,
  type Param,
  type PartDecl,
  type SourceFile,
  type Stmt,
  type UseDecl,
  type VariantDecl,
} from "./ast.js";
import {
  BUILTIN_CONSTANTS,
  BUILTIN_FUNCTIONS,
  isBuiltinName,
  isReservedName,
  PICTURE_FUNCTIONS,
} from "./builtins.js";
import { hexColour } from "./colour.js";
import {
  hueArc,
  inHueArc,
  isSeed,
  MAX_SEED,
  seedGene,
  type GeneInfo,
  type GeneSection,
} from "./genes.js";
import { MUSIC_FIELDS } from "./interpreter.js";
import {
  KitLibrary,
  listWords,
  selectVersions,
  versioned,
  type CheckOptions,
  type KitSource,
  type KitUse,
} from "./kits.js";
import { parse } from "./parser.js";
import type { Diagnostic, LineMap, Span } from "./source.js";
import {
  binaryOp,
  isColour,
  isVec,
  member,
  negate,
  not,
  typeLabel,
  typeOf,
  ValueError,
  valuesEqual,
  withHue,
  type TypeName,
  type Value,
} from "./values.js";

export interface CheckResult {
  text: string;
  file: SourceFile;
  lines: LineMap;
  diagnostics: Diagnostic[];
  /** No errors (warnings are allowed). */
  ok: boolean;
  /** Every gene, in the order they're declared, plus `seed` if the creature uses `random`. */
  genes: GeneInfo[];
  parts: Map<string, PartDecl>;
  functions: Map<string, FunctionDecl>;
  /** The background's statements: a creature's background block, or a background file's items. */
  background: Stmt[] | undefined;
  /** The dance style's statements. */
  dance: Stmt[] | undefined;
  /** The patterns written in GenoCode (section 14.1): each one's statements, by name. */
  patterns: Map<string, Stmt[]>;
  /** The creature reads `time`, `beat` or `music` outside its background and dance (section 16). */
  live: boolean;
  /** The background reads `time`, `beat` or `music`, so it changes while it's shown. */
  backgroundLive: boolean;
  usesRandom: boolean;
  /** The creature's variants (section 6.6), in the order they're written. */
  variants: Variant[];
  /** The app may mutate and breed the creature: false when it says `breed off` (section 19). */
  breedable: boolean;
  /** Morphing and dancing visit the variants in a random order: it says `shuffle variants`. */
  shuffled: boolean;
  /**
   * Every name the checker could tie to its declaration: genes, parts, functions and variables,
   * where they're declared and wherever they're used, in no particular order.
   */
  references: NameReference[];
  /** The kits the file uses, one for each `use` line (section 3.1). */
  kits: KitUse[];
  /**
   * The parts, functions and patterns the file takes from its kits, by name, and the kit each
   * comes from. A name the file defines itself isn't here: its own comes first.
   */
  imports: Map<string, KitUse>;
  /** In a kit: the version of each item it has, the newest unless a `use` line pins another. */
  versions: Map<string, number>;
}

/** A name in the text, and the name in its declaration (the same span for the declaration). */
export interface NameReference {
  span: Span;
  declaration: Span;
}

/** Another set of gene values for the creature: only the genes it sets, by full name. */
export interface Variant {
  name: string;
  values: Map<string, Value>;
  decl: VariantDecl;
}

/**
 * Parses and checks a GenoCode file. A file that uses kits finds them in its own `kit { }` blocks,
 * then through `options.kits`.
 */
export function check(text: string, options: CheckOptions = {}): CheckResult {
  const parsed = parse(text);
  const library = new KitLibrary(options);
  library.addBlocks(parsed.file, text, parsed.lines);
  if (parsed.file.kind === "kit") library.stack.push(parsed.file.name);
  const checker = new Checker(parsed.file, parsed.diagnostics, library, text, undefined);
  checker.run();
  return result(checker, text, parsed.file, parsed.lines, parsed.diagnostics);
}

/** A kit, checked with the versions `pins` asks for, as one file uses it. */
function checkKit(
  source: KitSource,
  pins: ReadonlyMap<string, number>,
  library: KitLibrary,
): CheckResult {
  const diagnostics = [...source.diagnostics];
  const checker = new Checker(source.file, diagnostics, library, source.text, {
    pins,
    block: source.from === "block",
  });
  checker.run();
  return result(checker, source.text, source.file, source.lines, diagnostics);
}

function result(
  checker: Checker,
  text: string,
  file: SourceFile,
  lines: LineMap,
  diagnostics: Diagnostic[],
): CheckResult {
  diagnostics.sort((a, b) => a.span.start - b.span.start);
  return {
    text,
    file,
    lines,
    diagnostics,
    ok: !diagnostics.some((d) => d.severity === "error"),
    genes: checker.genes,
    parts: checker.parts,
    functions: checker.functions,
    background: checker.background,
    dance: checker.dance,
    patterns: checker.patterns,
    live: checker.live,
    backgroundLive: checker.backgroundLive,
    usesRandom: checker.usesRandom,
    variants: checker.variants,
    breedable: checker.breedable,
    shuffled: checker.shuffled,
    references: checker.references,
    kits: checker.kits,
    imports: checker.imports,
    versions: checker.versions,
  };
}

type StaticType = TypeName | "unknown";

type SymbolKind =
  "gene" | "global" | "local" | "param" | "readonly" | "part" | "function" | "partGene" | "pattern";

interface Sym {
  kind: SymbolKind;
  type: StaticType;
  /** Parts, functions and part genes. */
  paramCount?: number;
  /** The name in its declaration. Undefined for `side`, which has none, and for kits' items. */
  decl?: Span;
  /** For a part, function or pattern from a kit: the kit's name. */
  kit?: string;
}

class Scope {
  readonly symbols = new Map<string, Sym>();
  constructor(readonly parent: Scope | undefined) {}

  lookup(name: string): Sym | undefined {
    for (let s: Scope | undefined = this; s; s = s.parent) {
      const sym = s.symbols.get(name);
      if (sym) return sym;
    }
    return undefined;
  }
}

/** What `seed = …` or `let seed` in a creature's code is told. */
const SEED_ONLY_IN_VARIANTS =
  "`seed` picks the creature's random numbers. Set it with `gene seed = 42`, or inside a `variant { }`.";

interface Ctx {
  scope: Scope;
  section: GeneSection;
  /** The kind of body being checked, in a creature. */
  where: "top" | "part" | "function";
  owner: string | undefined;
  /** Inside `reshape { }` or `lay { }`. */
  inShape: boolean;
  /** Inside `symmetric`. */
  inSymmetric: boolean;
  /** Inside `picture { }`, which runs for every pixel (section 14.1). */
  inPicture?: boolean;
  /** Set when a function returns a value. */
  returns: { value: boolean };
}

class ConstError extends Error {
  constructor(
    readonly span: Span,
    message: string,
  ) {
    super(message);
  }
}

const TURTLE_FIELDS: ReadonlyMap<string, TypeName> = new Map<string, TypeName>([
  ["position", "vector"],
  ["heading", "vector"],
  ["up", "vector"],
  ["side", "vector"],
  ["size", "vector"],
  ["mirrored", "bool"],
  ["shape", "shape"],
  ["colour", "colour"],
  ["color", "colour"],
  ["shine", "number"],
  ["sharpness", "number"],
  ["texture", "pattern"],
  ["wear", "number"],
]);

/** Values that are one of a set of words, so their genes choose from options. */
const WORD_TYPES: ReadonlySet<TypeName> = new Set<TypeName>([
  "shape",
  "patternKind",
  "scheme",
  "finish",
  "mixWay",
]);
const MUSIC_NAMES: ReadonlySet<string> = new Set(MUSIC_FIELDS);
const VECTOR_FIELDS = new Set(["x", "y", "z"]);
const COLOUR_FIELDS = new Set(["hue", "sat", "val", "alpha"]);
const SHAPE_STATEMENTS = new Set(["Command", "Rotate", "Mirror", "Let", "Assign", "If"]);
/** What pattern code may hold (section 14.1). */
const PATTERN_STATEMENTS = new Set([
  "Gene",
  "Let",
  "Assign",
  "If",
  "Repeat",
  "For",
  "While",
  "Print",
  "Value",
  "ErrorStmt",
]);

/** What a kit may hold at its top level (section 3.1). */
const KIT_ITEMS = new Set(["Use", "Kit", "Gene", "Part", "Function", "Pattern", "ErrorStmt"]);

const TURTLE_STATEMENTS = new Set([
  "Branch",
  "Symmetric",
  "Lay",
  "FocusPoint",
  "Camera",
  "Reshape",
  "Stroke",
  "Command",
  "Rotate",
  "Mirror",
  "Material",
]);

function sectionName(section: GeneSection): string {
  return section === "background"
    ? "A background"
    : section === "dance"
      ? "A dance block"
      : section === "pattern"
        ? "A pattern"
        : "A creature";
}

function describeSym(kind: SymbolKind): string {
  switch (kind) {
    case "gene":
      return "a gene";
    case "global":
    case "local":
    case "param":
    case "readonly":
      return "a variable";
    case "part":
      return "a part";
    case "function":
      return "a function";
    case "partGene":
      return "a part gene";
    case "pattern":
      return "a pattern";
  }
}

/**
 * For an error about a file's own name used as something it isn't: when it hides a built-in, that
 * may be what was meant.
 */
function hiding(name: string): string {
  return isBuiltinName(name)
    ? ` It hides the built-in \`${name}\`: rename yours to use the built-in.`
    : "";
}

/** The blocks inside a statement, each with whether the turtle is put back at its end. */
function nestedBlocks(s: Stmt): [Block, boolean][] {
  switch (s.kind) {
    case "Branch":
    case "Symmetric":
      return [[s.block, true]];
    case "Repeat":
    case "For":
    case "While":
    case "Stroke":
      return [[s.block, false]];
    case "If":
      return [
        ...s.branches.map((b): [Block, boolean] => [b.block, false]),
        ...(s.elseBlock ? [[s.elseBlock, false] as [Block, boolean]] : []),
      ];
    default:
      return [];
  }
}

/** The statement might lay a shape (or leave the block, for `return`). */
function mayLay(s: Stmt): boolean {
  if (s.kind === "Lay" || s.kind === "PartCall" || s.kind === "Return") return true;
  return nestedBlocks(s).some(([block]) => block.items.some(mayLay));
}

/** The statement might lay a shape that isn't a point of a stroke (or leave the block). */
function mayLayShape(s: Stmt, inStroke: boolean): boolean {
  if (s.kind === "Return") return true;
  if (s.kind === "Lay" || s.kind === "PartCall") return !inStroke;
  return nestedBlocks(s).some(([block]) =>
    block.items.some((item) => mayLayShape(item, inStroke || s.kind === "Stroke")),
  );
}

/** The statement might add points to a stroke. */
function mayStroke(s: Stmt, inStroke: boolean): boolean {
  if (inStroke || s.kind === "Stroke") return mayLay(s);
  return nestedBlocks(s).some(([block]) => block.items.some((item) => mayStroke(item, false)));
}

/** A `texture` line with nothing laid in it so far but perhaps strokes. */
interface UnseenTexture {
  line: Stmt;
  stroked: boolean;
}

/**
 * The statements move, turn, grow or mirror the turtle where it isn't put back: outside any
 * `branch` or `symmetric`, directly or through a part call.
 */
function movesTurtle(items: Stmt[], partMoves: (name: string) => boolean): boolean {
  return items.some((s) => {
    if (s.kind === "Command" || s.kind === "Rotate" || s.kind === "Mirror") return true;
    if (s.kind === "PartCall") return partMoves(s.name);
    return nestedBlocks(s).some(
      ([block, putBack]) => !putBack && movesTurtle(block.items, partMoves),
    );
  });
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function commentText(c: Comment | undefined): string | undefined {
  if (c === undefined) return undefined;
  const text = c.text.startsWith("//") ? c.text.slice(2) : c.text.slice(2, -2);
  const trimmed = text.trim();
  return trimmed === "" ? undefined : trimmed;
}

class Checker {
  genes: GeneInfo[] = [];
  parts = new Map<string, PartDecl>();
  functions = new Map<string, FunctionDecl>();
  background: Stmt[] | undefined;
  dance: Stmt[] | undefined;
  patterns = new Map<string, Stmt[]>();
  private readonly patternDecls = new Map<string, Span>();
  live = false;
  backgroundLive = false;
  usesRandom = false;
  variants: Variant[] = [];
  breedable = true;
  private breedSpan: Span | undefined;
  shuffled = false;
  references: NameReference[] = [];
  private randomSpan: Span | undefined;
  private readonly fullNames = new Set<string>();
  kits: KitUse[] = [];
  imports = new Map<string, KitUse>();
  versions = new Map<string, number>();
  /** Parts and patterns taken from kits. */
  private readonly kitParts = new Map<string, PartDecl>();
  private readonly kitPatterns = new Set<string>();
  /** Names that more than one kit has, and the kits. */
  private readonly kitClashes = new Map<string, string[]>();
  /** Checking a kit: a kit file, or a kit as a `use` line asks for it. */
  private readonly kitMode: boolean;

  constructor(
    private readonly file: SourceFile,
    private readonly diagnostics: Diagnostic[],
    private readonly library: KitLibrary,
    private readonly text: string,
    /** A kit being used: the versions asked for, and whether it's a block in a file. */
    private readonly use: { pins: ReadonlyMap<string, number>; block: boolean } | undefined,
  ) {
    this.kitMode = file.kind === "kit";
  }

  private error(span: Span, message: string): void {
    this.diagnostics.push({ severity: "error", message, span });
  }

  private warn(span: Span, message: string): void {
    this.diagnostics.push({ severity: "warning", message, span });
  }

  /** Notes that the name at `span` means `sym`. */
  private refer(sym: Sym | undefined, span: Span): void {
    if (sym?.decl) this.references.push({ span, declaration: sym.decl });
  }

  /** Defines a name in a scope, and notes the declaration itself as a reference. */
  private define(scope: Scope, name: string, sym: Sym): void {
    scope.symbols.set(name, sym);
    this.refer(sym, sym.decl!);
  }

  run(): void {
    const file = this.file;
    if (file.kind === "background") {
      this.background = file.items;
      this.checkSection(file.items, "background");
    } else if (file.kind === "dance") {
      this.dance = file.items;
      this.checkSection(file.items, "dance");
    } else if (file.kind === "pattern") {
      this.patterns.set(file.name, file.items);
      this.checkPattern(file.items, file.name, file.nameSpan);
    } else {
      this.checkCreature(file.items);
    }
    if (this.usesRandom && !this.kitMode) {
      if (this.fullNames.has("seed")) {
        const g = this.genes.find((x) => x.fullName === "seed");
        if (g && !isSeed(g))
          this.error(
            g.span,
            "The gene name `seed` is kept for `random`'s seed, which has no range: write `gene seed = 42`, or choose another name.",
          );
      } else {
        this.genes.push(seedGene(this.randomSpan ?? { start: 0, end: 0 }));
      }
    }
    // After every gene is known, including `seed`.
    if (file.kind === "creature") this.checkVariants(file.items);
  }

  // ---------- variants ----------

  private checkVariants(items: Stmt[]): void {
    const names = new Set<string>();
    for (const item of items) {
      if (item.kind !== "Variant") continue;
      if (names.has(item.name)) {
        this.error(item.nameSpan, `There's already a variant called \`${item.name}\`.`);
        continue;
      }
      names.add(item.name);
      const values = new Map<string, Value>();
      for (const s of item.body.items) {
        if (s.kind !== "GeneSetting") continue;
        const gene = this.genes.find((g) => g.fullName === s.gene);
        if (!gene) {
          this.error(
            s.geneSpan,
            s.gene === "seed"
              ? "There's no `seed` here: a creature only has one when it uses `random`."
              : `There's no gene called \`${s.gene}\`.`,
          );
          continue;
        }
        this.referToGene(gene, s.geneSpan);
        if (values.has(s.gene)) {
          this.error(s.geneSpan, `\`${s.gene}\` is already set in this variant.`);
          continue;
        }
        try {
          values.set(s.gene, this.variantValue(gene, s.value));
        } catch (e) {
          if (!(e instanceof ConstError)) throw e;
          this.error(e.span, e.message);
        }
      }
      this.variants.push({ name: item.name, values, decl: item });
    }
  }

  /** `whorl.petals` in a variant: `petals` means the gene, and `whorl` the part, function or
   * pattern it's in. */
  private referToGene(gene: GeneInfo, span: Span): void {
    if (!gene.decl) return;
    const end = span.end;
    this.references.push({ span: { start: end - gene.name.length, end }, declaration: gene.span });
    if (!gene.owner) return;
    const owner =
      this.parts.get(gene.owner)?.nameSpan ??
      this.functions.get(gene.owner)?.nameSpan ??
      this.patternDecls.get(gene.owner);
    if (owner) {
      const start = span.start;
      this.references.push({
        span: { start, end: start + gene.owner.length },
        declaration: owner,
      });
    }
  }

  /** A value set in a variant, which must be one the gene itself could have (section 6.6). */
  private variantValue(g: GeneInfo, expr: Expr): Value {
    const outside = () => {
      throw new ConstError(expr.span, `This is outside \`${g.fullName}\`'s range.`);
    };
    if (g.kind === "part") {
      const name = expr.kind === "Name" ? expr.name : undefined;
      const option = g.options!.find(
        (o) => typeof o === "object" && o.type === "part" && o.name === name,
      );
      if (!option) throw new ConstError(expr.span, `\`${g.fullName}\` must be one of its parts.`);
      return option;
    }
    const value = this.constant(expr);
    const type = typeOf(value);
    if (type !== typeOf(g.value)) {
      throw new ConstError(
        expr.span,
        `\`${g.fullName}\` is ${typeLabel(typeOf(g.value))}, not ${typeLabel(type)}.`,
      );
    }
    if (g.kind === "choice") {
      if (!g.options!.some((o) => valuesEqual(o, value)))
        throw new ConstError(expr.span, `\`${g.fullName}\` must be one of its options.`);
    } else if (typeof value === "number") {
      const [min, max] = [g.min as number, g.max as number];
      if (value < min || value > max) outside();
      if (g.step !== undefined) {
        const k = (value - min) / g.step;
        if (Math.abs(k - Math.round(k)) > 1e-9)
          this.warn(expr.span, `This isn't a whole number of steps of ${g.step} above ${min}.`);
      }
    } else if (isVec(value)) {
      const [min, max] = [g.min as Value, g.max as Value];
      if (!isVec(min) || !isVec(max)) outside();
      for (const axis of ["x", "y", "z"] as const) {
        if (value[axis] < (min as typeof value)[axis] || value[axis] > (max as typeof value)[axis])
          outside();
      }
    } else if (isColour(value)) {
      const [min, max] = [g.min as Value, g.max as Value];
      if (!isColour(min) || !isColour(max)) outside();
      for (const key of ["s", "v", "a"] as const) {
        if (value[key] < (min as typeof value)[key] || value[key] > (max as typeof value)[key])
          outside();
      }
      if (!inHueArc(value.h, g.hue!)) outside();
      return withHue(value);
    }
    return value;
  }

  // ---------- creatures ----------

  private checkCreature(items: Stmt[]): void {
    if (this.kitMode) items = this.selectItems(items);
    const kitScope = new Scope(undefined);
    const module = new Scope(kitScope);

    // Parts and functions first, so genes and code can refer to them in any order.
    for (const item of items) {
      if (item.kind !== "Part" && item.kind !== "Function") continue;
      if (
        !this.checkNewName(
          item.name,
          item.nameSpan,
          module,
          item.kind === "Part" ? "part" : "function",
        )
      )
        continue;
      this.define(module, item.name, {
        kind: item.kind === "Part" ? "part" : "function",
        type: "unknown",
        paramCount: item.params.length,
        decl: item.nameSpan,
      });
      if (item.kind === "Part") this.parts.set(item.name, item);
      else this.functions.set(item.name, item);
    }
    // Patterns: their names are pattern kinds, usable anywhere in the creature.
    for (const item of items) {
      if (item.kind !== "Pattern") continue;
      if (!this.checkNewName(item.name, item.nameSpan, module, "pattern")) continue;
      this.define(module, item.name, { kind: "pattern", type: "patternKind", decl: item.nameSpan });
      this.patterns.set(item.name, item.body.items);
      this.patternDecls.set(item.name, item.nameSpan);
    }

    // Kits: their parts, functions and patterns, where the file has none of the same name.
    this.useKits(items, module, kitScope);

    for (const item of items) {
      if (item.kind === "Gene") this.declareGene(item, module, "creature", undefined);
    }

    // Globals: every top-level let, visible from parts and functions whatever the order.
    const all = new Scope(module);
    for (const item of items) {
      if (item.kind !== "Let") continue;
      if (all.symbols.has(item.name)) continue;
      const existing = module.lookup(item.name);
      if (existing || isReservedName(item.name)) continue; // reported when the let is checked
      all.symbols.set(item.name, { kind: "global", type: "unknown", decl: item.nameSpan });
    }

    const top = new Scope(module);
    const ctx: Ctx = {
      scope: top,
      section: "creature",
      where: "top",
      owner: undefined,
      inShape: false,
      inSymmetric: false,
      returns: { value: false },
    };
    for (const item of items) this.checkStmt(item, ctx, true);

    for (const item of items) {
      if (item.kind === "Part" || item.kind === "Function") {
        if (
          module.lookup(item.name) &&
          (this.parts.get(item.name) === item || this.functions.get(item.name) === item)
        ) {
          this.checkDefinition(item, all);
        }
      } else if (item.kind === "Background") {
        if (this.background !== undefined)
          this.error(item.span, "A creature can only have one background block.");
        else {
          this.background = item.body.items;
          this.checkSection(item.body.items, "background");
        }
      } else if (item.kind === "Dance") {
        if (this.dance !== undefined)
          this.error(item.span, "A creature can only have one dance block.");
        else {
          this.dance = item.body.items;
          this.checkSection(item.body.items, "dance");
        }
      } else if (item.kind === "Pattern") {
        if (this.patterns.get(item.name) === item.body.items)
          this.checkPattern(item.body.items, item.name, item.nameSpan);
      }
    }

    this.warnUnusedShapes(items, true);
    for (const part of this.parts.values()) this.warnUnusedShapes(part.body.items, false);
    this.warnStrokeTextures(items, true, false);
    for (const part of this.parts.values()) this.warnStrokeTextures(part.body.items, false, false);
    this.warnUnbranchedCalls(items);
  }

  // ---------- kits (section 3.1) ----------

  /** A part, the file's own or from a kit. */
  private partOf(name: string): PartDecl | undefined {
    return this.parts.get(name) ?? this.kitParts.get(name);
  }

  /** A kit's items, with one version of each: the newest, or the one asked for. */
  private selectItems(items: Stmt[]): Stmt[] {
    const seen = new Map<string, Set<number>>();
    for (const s of items) {
      if (!versioned(s)) continue;
      const v = s.version?.value ?? 1;
      const versions = seen.get(s.name) ?? new Set<number>();
      seen.set(s.name, versions);
      if (versions.has(v)) {
        this.error(
          s.version?.span ?? s.nameSpan,
          `There's already a version ${v} of \`${s.name}\` in this kit.`,
        );
      }
      versions.add(v);
    }
    const pins = new Map(
      [...(this.use?.pins ?? new Map<string, number>())].map(([name, version]) => [
        name,
        { version, nameSpan: this.file.nameSpan, versionSpan: this.file.nameSpan },
      ]),
    );
    // Pins that don't fit were reported on the `use` line, and the newest is used instead.
    const selection = selectVersions(this.file.name, items, pins);
    this.versions = selection.versions;
    return selection.items;
  }

  /** The `use` lines: checks each kit and takes in its items and genes. */
  private useKits(items: Stmt[], module: Scope, kitScope: Scope): void {
    const used = new Set<string>();
    for (const item of items) {
      if (item.kind !== "Use") continue;
      if (used.has(item.name)) {
        this.error(item.nameSpan, `\`${item.name}\` is already used above.`);
        continue;
      }
      used.add(item.name);
      const kit = this.useKit(item);
      if (kit === undefined) continue;
      this.kits.push(kit);
      const program = kit.program;
      const take = (name: string, sym: Sym) => {
        if (module.symbols.has(name)) return; // the file's own comes first
        const other = this.imports.get(name);
        if (other || this.kitClashes.has(name)) {
          const kits = this.kitClashes.get(name) ?? [other!.name];
          this.kitClashes.set(name, [...kits, kit.name]);
          this.imports.delete(name);
          kitScope.symbols.delete(name);
          this.kitParts.delete(name);
          this.kitPatterns.delete(name);
          return;
        }
        this.imports.set(name, kit);
        kitScope.symbols.set(name, { ...sym, kit: kit.name });
        if (sym.kind === "part") this.kitParts.set(name, program.parts.get(name)!);
        if (sym.kind === "pattern") this.kitPatterns.add(name);
      };
      for (const [name, decl] of program.parts) {
        take(name, { kind: "part", type: "unknown", paramCount: decl.params.length });
      }
      for (const [name, decl] of program.functions) {
        take(name, { kind: "function", type: "unknown", paramCount: decl.params.length });
      }
      for (const name of program.patterns.keys()) {
        take(name, { kind: "pattern", type: "patternKind" });
      }
      this.kitGenes(kit);
      this.usesRandom ||= program.usesRandom;
      if (program.usesRandom) this.randomSpan ??= item.nameSpan;
      this.live ||= program.live;
    }
  }

  /** Finds and checks the kit a `use` line asks for. */
  private useKit(use: UseDecl): KitUse | undefined {
    const name = use.name;
    if (this.library.stack.includes(name)) {
      const path = [...this.library.stack.slice(this.library.stack.indexOf(name)), name];
      this.error(
        use.nameSpan,
        `\`${name}\` would use itself: ${path.map((k) => `\`${k}\``).join(" uses ")}.`,
      );
      return undefined;
    }
    const source = this.library.source(name);
    if (source === undefined) {
      this.error(
        use.nameSpan,
        `There's no kit called \`${name}\`. Add it to your kits, or put its \`kit ${name} { … }\` block in this file.`,
      );
      return undefined;
    }
    if (source.file.kind !== "kit") {
      this.error(
        use.nameSpan,
        `\`${name}\` is a ${source.file.kind}, not a kit, so it can't be used.`,
      );
      return undefined;
    }
    const pins = new Map<string, { version: number; nameSpan: Span; versionSpan: Span }>();
    for (const p of use.pins) {
      if (pins.has(p.name)) {
        this.error(p.nameSpan, `The version of \`${p.name}\` is already given.`);
        continue;
      }
      pins.set(p.name, p);
    }
    const selection = selectVersions(name, source.file.items, pins);
    for (const problem of selection.problems) this.error(problem.span, problem.message);
    const program = this.library.instance(name, selection.versions, () =>
      checkKit(source, selection.versions, this.library),
    );
    this.reportKitProblems(use, program);
    return { name, use, program, from: source.from, versions: selection.versions };
  }

  /**
   * A kit's mistakes. A block's are in this file, so they're shown where they are; a kit file's
   * are summed up on the `use` line.
   */
  private reportKitProblems(use: UseDecl, program: CheckResult): void {
    if (program.text === this.text) {
      for (const d of program.diagnostics) {
        const already = this.diagnostics.some(
          (e) => e.span.start === d.span.start && e.message === d.message,
        );
        if (!already) this.diagnostics.push(d);
      }
      return;
    }
    const errors = program.diagnostics.filter((d) => d.severity === "error");
    if (errors.length === 0) return;
    const first = errors[0]!;
    const line = program.lines.position(first.span.start).line;
    const more = errors.length > 1 ? ` (and ${errors.length - 1} more)` : "";
    this.error(
      use.nameSpan,
      `The kit \`${use.name}\` has a mistake on its line ${line}${more}: ${first.message}`,
    );
  }

  /**
   * A kit's genes become the file's, named after the kit: `Sea.tentacle.length`. The `use` block
   * gives the file's own values; the others keep the kit's.
   */
  private kitGenes(kit: KitUse): void {
    const use = kit.use;
    const settings = new Map<string, Extract<Stmt, { kind: "GeneSetting" }>>();
    for (const s of use.body?.items ?? []) {
      if (s.kind !== "GeneSetting") continue;
      const gene = kit.program.genes.find((g) => g.fullName === s.gene && g.fullName !== "seed");
      if (!gene) {
        this.error(s.geneSpan, `The kit \`${kit.name}\` has no gene called \`${s.gene}\`.`);
        continue;
      }
      if (settings.has(s.gene)) {
        this.error(s.geneSpan, `\`${s.gene}\` is already set here.`);
        continue;
      }
      settings.set(s.gene, s);
    }
    for (const g of kit.program.genes) {
      if (g.fullName === "seed") continue;
      const fullName = `${kit.name}.${g.fullName}`;
      if (this.fullNames.has(fullName)) {
        this.error(
          use.nameSpan,
          `The kit's gene \`${g.fullName}\` would be called \`${fullName}\`, but there's already a gene of that name.`,
        );
        continue;
      }
      this.fullNames.add(fullName);
      const setting = settings.get(g.fullName);
      let value = g.value;
      if (setting) {
        try {
          value = this.variantValue({ ...g, fullName }, setting.value);
        } catch (e) {
          if (!(e instanceof ConstError)) throw e;
          this.error(e.span, e.message);
        }
      }
      this.genes.push({
        ...g,
        fullName,
        value,
        span: setting?.geneSpan ?? use.nameSpan,
        decl: undefined,
        kit: { use, name: g.fullName, setting },
      });
    }
  }

  // ---------- warnings: code that builds, but rarely does what it says ----------

  /**
   * A `shape` with nothing laid before the shape is set again, or before the end of a block that
   * puts the turtle back (a branch, a symmetric body or the creature itself), is never used: usually
   * it was meant to come before a `lay`. `atEnd` is whether that holds for the end of `items`. Loop
   * bodies, `if` blocks and parts pass the shape on, so their ends don't count.
   */
  private warnUnusedShapes(items: Stmt[], atEnd: boolean): void {
    let pending: Stmt | undefined;
    const unused = (s: Stmt) =>
      this.warn(
        s.span,
        "This `shape` is never used: nothing is laid before the shape changes or the turtle is " +
          "put back. Set the shape before the `lay` it's for.",
      );
    for (const item of items) {
      if (item.kind === "Material" && item.property === "shape") {
        if (pending) unused(pending);
        pending = item;
        continue;
      }
      for (const [block, ends] of nestedBlocks(item)) this.warnUnusedShapes(block.items, ends);
      if (mayLay(item)) pending = undefined;
    }
    if (pending && atEnd) unused(pending);
  }

  /**
   * A stroke shows its plain colour (section 12.1), so a `texture` that only strokes are laid with,
   * before it's set again or the turtle is put back, is never seen. Nothing is said when a shape
   * might wear it too, as when a creature with a textured body has plain hair. Returns the textures
   * still set after `items`.
   */
  private warnStrokeTextures(items: Stmt[], putBack: boolean, inStroke: boolean): UnseenTexture[] {
    let unseen: UnseenTexture[] = [];
    const over = () => {
      for (const { line, stroked } of unseen) {
        if (!stroked) continue;
        this.warn(
          line.span,
          "This `texture` is never seen: only a stroke is laid with it, and a stroke shows its " +
            "plain colour. Use `colour` to colour a stroke.",
        );
      }
      unseen = [];
    };
    for (const item of items) {
      if (item.kind === "Material" && item.property === "texture") {
        over();
        const none = item.value.kind === "Name" && item.value.name === "none";
        if (!none) unseen.push({ line: item, stroked: false });
        continue;
      }
      if (mayLayShape(item, inStroke)) unseen = [];
      else if (mayStroke(item, inStroke)) for (const t of unseen) t.stroked = true;
      const within = inStroke || item.kind === "Stroke";
      const loop = item.kind === "Repeat" || item.kind === "For" || item.kind === "While";
      for (const [block, ends] of nestedBlocks(item)) {
        const after = this.warnStrokeTextures(block.items, ends, within);
        // The next time round a loop, a shape before the `texture` line may wear it.
        if (!loop || !block.items.some((s) => mayLayShape(s, within))) unseen.push(...after);
      }
    }
    if (putBack) over();
    return unseen;
  }

  /**
   * A part call doesn't put the turtle back (section 10), so a part that moves or turns it, called
   * among the creature's top-level statements, moves everything after it too. It's legal, but in a
   * creature built from separate pieces it's usually a missing `branch`.
   */
  private warnUnbranchedCalls(items: Stmt[]): void {
    const moves = new Map<string, boolean>();
    const partMoves = (name: string): boolean => {
      const known = moves.get(name);
      if (known !== undefined) return known;
      const part = this.parts.get(name);
      moves.set(name, false); // a part that calls itself doesn't move because of that call
      const result = part !== undefined && movesTurtle(part.body.items, partMoves);
      moves.set(name, result);
      return result;
    };
    items.forEach((item, i) => {
      if (item.kind !== "PartCall" || !partMoves(item.name)) return;
      if (!items.slice(i + 1).some(mayLay)) return;
      this.warn(
        item.span,
        `\`${item.name}\` moves or turns the turtle and a part call doesn't put it back, so ` +
          `everything after this starts where \`${item.name}\` ends. If it should start from ` +
          `here, put the call in a \`branch { … }\`.`,
      );
    });
  }

  private checkDefinition(def: PartDecl | FunctionDecl, all: Scope): void {
    const scope = new Scope(all);
    for (const p of def.params) this.declareVariable(p, scope, "param", "unknown");
    for (const item of def.body.items) {
      if (item.kind === "Gene") this.declareGene(item, scope, "creature", def.name);
    }
    const ctx: Ctx = {
      scope,
      section: "creature",
      where: def.kind === "Part" ? "part" : "function",
      owner: def.name,
      inShape: false,
      inSymmetric: false,
      returns: { value: false },
    };
    for (const item of def.body.items) this.checkStmt(item, ctx, true);
    if (def.kind === "Function" && !ctx.returns.value) {
      this.error(
        def.nameSpan,
        `The function \`${def.name}\` never returns a value. End it with \`return <value>\`.`,
      );
    }
  }

  // ---------- backgrounds and dance styles ----------

  private checkSection(items: Stmt[], section: "background" | "dance"): void {
    const scope = new Scope(undefined);
    for (const item of items) {
      if (item.kind === "Gene") this.declareGene(item, scope, section, undefined);
    }
    const ctx: Ctx = {
      scope: new Scope(scope),
      section,
      where: "top",
      owner: undefined,
      inShape: false,
      inSymmetric: false,
      returns: { value: false },
    };
    for (const item of items) this.checkStmt(item, ctx, true);

    if (section === "dance") {
      const seen = new Set<string>();
      for (const item of items) {
        if (item.kind !== "Effect") continue;
        if (seen.has(item.name)) {
          this.error(item.span, `A dance style has only one \`${item.name}\` line.`);
        }
        seen.add(item.name);
      }
    }

    if (section === "background") {
      const fills = items.filter((i) => i.kind === "Fill");
      const last = items[items.length - 1];
      if (fills.length === 0) {
        const where = items.length > 0 ? items[0]!.span : this.file.nameSpan;
        this.error(where, "A background needs a `fill` statement at the end.");
      } else if (fills.length > 1) {
        for (const f of fills.slice(1))
          this.error(f.span, "A background can only have one `fill`.");
      } else if (last !== fills[0]) {
        this.error(fills[0]!.span, "`fill` must be the last statement in the background.");
      }
    }
  }

  // ---------- patterns ----------

  /** A pattern written in GenoCode (section 14.1): self-contained, ending with `value`. */
  private checkPattern(items: Stmt[], name: string, nameSpan: Span): void {
    const scope = new Scope(undefined);
    for (const item of items) {
      if (item.kind === "Gene") this.declareGene(item, scope, "pattern", name);
    }
    const ctx: Ctx = {
      scope: new Scope(scope),
      section: "pattern",
      where: "top",
      owner: name,
      inShape: false,
      inSymmetric: false,
      returns: { value: false },
    };
    for (const item of items) this.checkStmt(item, ctx, true);
    this.checkValueLast(items, items.length > 0 ? items[0]!.span : nameSpan, "A pattern");
  }

  /** A pattern or `picture` block ends with exactly one `value`. */
  private checkValueLast(items: Stmt[], where: Span, what: string): void {
    const values = items.filter((i) => i.kind === "Value");
    const last = items[items.length - 1];
    if (values.length === 0) {
      this.error(where, `${what} needs a \`value\` statement at the end.`);
    } else if (values.length > 1) {
      for (const v of values.slice(1)) this.error(v.span, `${what} can only have one \`value\`.`);
    } else if (last !== values[0]) {
      this.error(values[0]!.span, `\`value\` must be the last statement of ${what.toLowerCase()}.`);
    }
  }

  /** `picture { … }`: its block runs for every pixel, with `x`, `y`, `r` and `a`. */
  private checkPicture(expr: Extract<Expr, { kind: "Picture" }>, ctx: Ctx): StaticType {
    if (ctx.section !== "pattern") {
      this.error(expr.span, "`picture { }` can only be used in a pattern.");
      return "picture";
    }
    if (ctx.inPicture) {
      this.error(
        expr.span,
        "A picture can't be made inside `picture { }`, which runs for every pixel.",
      );
      return "picture";
    }
    const scope = new Scope(ctx.scope);
    for (const n of ["x", "y", "r", "a"])
      scope.symbols.set(n, { kind: "readonly", type: "number" });
    const inner: Ctx = { ...ctx, scope, inPicture: true };
    for (const item of expr.body.items) this.checkStmt(item, inner, true);
    this.checkValueLast(expr.body.items, expr.span, "A picture");
    return "picture";
  }

  // ---------- names ----------

  /** Checks a name that's about to be defined. Returns false if it can't be used. */
  private checkNewName(name: string, span: Span, scope: Scope, what: string): boolean {
    if (isReservedName(name)) {
      this.error(span, `\`${name}\` is built in, so it can't be used as the name of a ${what}.`);
      return false;
    }
    const here = scope.symbols.get(name);
    if (here) {
      this.error(span, `\`${name}\` is already ${describeSym(here.kind)} here.`);
      return false;
    }
    const outer = scope.lookup(name);
    if (
      outer &&
      outer.kit === undefined &&
      (outer.kind === "gene" ||
        outer.kind === "part" ||
        outer.kind === "function" ||
        outer.kind === "partGene")
    ) {
      this.error(span, `\`${name}\` is already ${describeSym(outer.kind)}.`);
      return false;
    }
    return true;
  }

  private declareVariable(p: Param, scope: Scope, kind: SymbolKind, type: StaticType): void {
    if (this.checkNewName(p.name, p.span, scope, "variable"))
      this.define(scope, p.name, { kind, type, decl: p.span });
  }

  // ---------- genes ----------

  private declareGene(
    decl: GeneDecl,
    scope: Scope,
    section: GeneSection,
    owner: string | undefined,
  ): void {
    const fullName =
      section === "background"
        ? `background.${decl.name}`
        : section === "dance"
          ? `dance.${decl.name}`
          : owner !== undefined
            ? `${owner}.${decl.name}`
            : decl.name;
    // A pattern's genes are its own, named after it: `Ripples.rings`.
    if (!this.checkNewName(decl.name, decl.nameSpan, scope, "gene")) return;
    if (this.fullNames.has(fullName)) {
      this.error(decl.nameSpan, `There's already a gene called \`${fullName}\`.`);
      return;
    }
    this.fullNames.add(fullName);
    const info = this.geneInfo(decl, fullName, section, owner, scope);
    if (info === undefined) {
      this.define(scope, decl.name, { kind: "gene", type: "unknown", decl: decl.nameSpan });
      return;
    }
    this.genes.push(info);
    if (info.kind === "part") {
      const first = info.options?.[0];
      const part =
        first && typeof first === "object" && first.type === "part"
          ? this.partOf(first.name)
          : undefined;
      this.define(scope, decl.name, {
        kind: "partGene",
        type: "unknown",
        paramCount: part?.params.length ?? 0,
        decl: decl.nameSpan,
      });
    } else {
      this.define(scope, decl.name, {
        kind: "gene",
        type: typeOf(info.value),
        decl: decl.nameSpan,
      });
    }
  }

  private geneInfo(
    decl: GeneDecl,
    fullName: string,
    section: GeneSection,
    owner: string | undefined,
    scope: Scope,
  ): GeneInfo | undefined {
    const base = {
      fullName,
      name: decl.name,
      owner,
      section,
      min: undefined,
      max: undefined,
      step: undefined,
      log: false,
      hue: undefined,
      options: undefined,
      description: commentText(decl.trailing),
      span: decl.nameSpan,
      decl,
    };
    try {
      // Part choice genes name parts.
      if (
        decl.value.kind === "Name" &&
        this.partOf(decl.value.name) &&
        scope.lookup(decl.value.name)?.kind === "part"
      ) {
        return { ...base, ...this.partGene(decl) };
      }

      const value = this.constant(decl.value);
      const type = typeOf(value);
      const range = decl.range;

      if (type === "bool") {
        if (range)
          throw new ConstError(
            decl.value.span,
            "A bool gene has no range: write `gene name = true` or `= false`.",
          );
        return { ...base, kind: "bool", value };
      }
      const wordType = WORD_TYPES.has(type);
      if (type !== "number" && type !== "vector" && type !== "colour" && !wordType) {
        throw new ConstError(decl.value.span, `${typeLabel(type)} can't be a gene.`);
      }
      if (range === undefined && fullName === "seed" && type === "number") {
        if (this.kitMode)
          throw new ConstError(
            decl.nameSpan,
            "A kit has no seed: its `random` follows the seed of the creature that uses it.",
          );
        const seed = seedGene(decl.nameSpan);
        if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > MAX_SEED)
          throw new ConstError(
            decl.value.span,
            `The seed is a whole number from 0 to ${MAX_SEED.toLocaleString("en-US")}.`,
          );
        return { ...seed, value, decl, description: base.description ?? seed.description };
      }
      if (range === undefined) {
        throw new ConstError(
          decl.nameSpan,
          wordType
            ? `This gene needs its options: \`from [a, b, …]\`.`
            : "This gene needs a range: `in <lowest>..<highest>`.",
        );
      }

      if (range.kind === "Choice") {
        const options = range.options.map((o) => this.constant(o));
        if (options.length < 2)
          throw new ConstError(decl.nameSpan, "A choice gene needs at least two options.");
        range.options.forEach((o, i) => {
          if (typeOf(options[i]!) !== type) {
            throw new ConstError(
              o.span,
              `Every option must be ${typeLabel(type)}, like the gene's value.`,
            );
          }
        });
        if (!options.some((o) => valuesEqual(o, value))) {
          throw new ConstError(decl.value.span, "The gene's value must be one of its options.");
        }
        return { ...base, kind: "choice", value, options };
      }

      if (wordType) {
        throw new ConstError(
          decl.nameSpan,
          `${typeLabel(type)} gene needs options, \`from [a, b, …]\`, not a range.`,
        );
      }
      const min = this.constant(range.min);
      const max = this.constant(range.max);
      if (typeOf(min) !== type)
        throw new ConstError(
          range.min.span,
          `The lowest value must be ${typeLabel(type)}, like the gene's value.`,
        );
      if (typeOf(max) !== type)
        throw new ConstError(
          range.max.span,
          `The highest value must be ${typeLabel(type)}, like the gene's value.`,
        );
      if (range.step && range.log)
        throw new ConstError(range.step.span, "A gene can't have both `step` and `log`.");

      if (typeof value === "number" && typeof min === "number" && typeof max === "number") {
        if (!(min < max))
          throw new ConstError(range.min.span, "The lowest value must be less than the highest.");
        if (value < min || value > max)
          throw new ConstError(decl.value.span, `The value must be between ${min} and ${max}.`);
        if (range.log && !(min > 0))
          throw new ConstError(range.min.span, "A `log` gene's range must be above zero.");
        let step: number | undefined;
        if (range.step) {
          const s = this.constant(range.step);
          if (typeof s !== "number" || !(s > 0))
            throw new ConstError(range.step.span, "`step` must be a number above zero.");
          step = s;
          const k = (value - min) / s;
          if (Math.abs(k - Math.round(k)) > 1e-9) {
            this.warn(
              decl.value.span,
              `The value isn't a whole number of steps of ${s} above ${min}.`,
            );
          }
        }
        return { ...base, kind: "number", value, min, max, step, log: range.log };
      }

      if (range.step) throw new ConstError(range.step.span, "Only number genes can have a `step`.");

      if (isVec(value) && isVec(min) && isVec(max)) {
        for (const axis of ["x", "y", "z"] as const) {
          if (min[axis] > max[axis]) {
            throw new ConstError(
              range.min.span,
              `On the ${axis} axis, the lowest value is more than the highest.`,
            );
          }
          if (value[axis] < min[axis] || value[axis] > max[axis]) {
            throw new ConstError(decl.value.span, `The value's ${axis} is outside the range.`);
          }
          if (range.log && !(min[axis] > 0))
            throw new ConstError(
              range.min.span,
              "A `log` gene's range must be above zero on every axis.",
            );
        }
        return { ...base, kind: "vector", value, min, max, log: range.log };
      }

      if (isColour(value) && isColour(min) && isColour(max)) {
        if (range.log) throw new ConstError(decl.nameSpan, "Colour genes can't be `log`.");
        const channels = [
          ["s", "saturation"],
          ["v", "value"],
          ["a", "alpha"],
        ] as const;
        for (const [key, label] of channels) {
          if (min[key] > max[key])
            throw new ConstError(range.min.span, `The lowest ${label} is more than the highest.`);
          if (value[key] < min[key] || value[key] > max[key]) {
            throw new ConstError(decl.value.span, `The colour's ${label} is outside the range.`);
          }
        }
        const hue = hueArc(this.rawHue(range.min, min.h), this.rawHue(range.max, max.h));
        if (!inHueArc(value.h, hue))
          throw new ConstError(decl.value.span, "The colour's hue is outside the range.");
        // A colour gene always has a hue, so its blends stay smooth while it morphs through grey.
        return { ...base, kind: "colour", value: withHue(value), min, max, hue };
      }
      throw new ConstError(decl.value.span, "This gene's value and range don't fit together.");
    } catch (e) {
      if (!(e instanceof ConstError)) throw e;
      this.error(e.span, e.message);
      return undefined;
    }
  }

  private partGene(decl: GeneDecl): Pick<GeneInfo, "kind" | "value" | "options"> {
    const range = decl.range;
    if (range?.kind !== "Choice") {
      throw new ConstError(decl.nameSpan, "A part gene lists its parts: `from [leg, fin, wing]`.");
    }
    const options: Value[] = [];
    let count: number | undefined;
    for (const o of range.options) {
      if (o.kind !== "Name" || !this.partOf(o.name))
        throw new ConstError(o.span, "Every option of a part gene must be a part.");
      const n = this.partOf(o.name)!.params.length;
      if (count !== undefined && n !== count) {
        throw new ConstError(
          o.span,
          "Every part in a part gene must take the same number of parameters.",
        );
      }
      count = n;
      options.push({ type: "part", name: o.name });
      this.referToPart(o.name, o.span);
    }
    if (options.length < 2)
      throw new ConstError(decl.nameSpan, "A part gene needs at least two parts.");
    const name = (decl.value as { name: string }).name;
    this.referToPart(name, decl.value.span);
    if (!options.some((o) => typeof o === "object" && o.type === "part" && o.name === name)) {
      throw new ConstError(decl.value.span, "The gene's value must be one of its parts.");
    }
    return { kind: "part", value: { type: "part", name }, options };
  }

  private referToPart(name: string, span: Span): void {
    const part = this.parts.get(name);
    if (part) this.references.push({ span, declaration: part.nameSpan });
  }

  /** A hue bound as written, before wrapping (section 6.4). */
  private rawHue(expr: Expr, wrapped: number): number {
    if (
      expr.kind === "Call" &&
      expr.callee.kind === "Name" &&
      expr.callee.name === "hsv" &&
      expr.args.length >= 3
    ) {
      const h = this.constant(expr.args[0]!);
      if (typeof h === "number") return h;
    }
    return wrapped;
  }

  /** Evaluates a constant expression (section 6.1). */
  private constant(expr: Expr): Value {
    const fail = (message: string): never => {
      throw new ConstError(expr.span, message);
    };
    const guard = <T>(f: () => T): T => {
      try {
        return f();
      } catch (e) {
        if (e instanceof ValueError) return fail(e.message);
        throw e;
      }
    };
    switch (expr.kind) {
      case "Number":
        return expr.value;
      case "Bool":
        return expr.value;
      case "Hex":
        return guard(() => hexColour(expr.raw));
      case "Name": {
        if (this.patternDecls.has(expr.name)) {
          this.references.push({ span: expr.span, declaration: this.patternDecls.get(expr.name)! });
          return { type: "patternKind", name: expr.name };
        }
        if (this.kitPatterns.has(expr.name)) return { type: "patternKind", name: expr.name };
        const v = BUILTIN_CONSTANTS.get(expr.name);
        if (v === undefined) {
          return fail(`Gene values must be constant: \`${expr.name}\` isn't a built-in constant.`);
        }
        return v;
      }
      case "Vector": {
        const parts = [this.constant(expr.x), this.constant(expr.y), this.constant(expr.z)];
        if (!parts.every((p) => typeof p === "number"))
          return fail("A vector is made of three numbers.");
        return {
          type: "vector",
          x: parts[0] as number,
          y: parts[1] as number,
          z: parts[2] as number,
        };
      }
      case "Unary": {
        const v = this.constant(expr.operand);
        return guard(() => (expr.op === "-" ? negate(v) : not(v)));
      }
      case "Binary": {
        const a = this.constant(expr.left);
        const b = this.constant(expr.right);
        return guard(() => binaryOp(expr.op, a, b));
      }
      case "Member": {
        const v = this.constant(expr.object);
        return guard(() => member(v, expr.name));
      }
      case "Call": {
        const callee = expr.callee;
        const f = callee.kind === "Name" ? BUILTIN_FUNCTIONS.get(callee.name) : undefined;
        if (f === undefined || !f.constant) {
          return fail("Gene values must be constant: only built-in maths can be used here.");
        }
        if (expr.args.length < f.minArgs || expr.args.length > f.maxArgs)
          return fail(this.arityMessage(f.name, f.minArgs, f.maxArgs));
        const args = expr.args.map((a) => this.constant(a));
        return guard(() =>
          f.call(args, {
            random: () => {
              throw new ValueError("`random` can't be used in a gene's value.");
            },
          }),
        );
      }
      default:
        return fail("Gene values must be constant: numbers, built-in constants and arithmetic.");
    }
  }

  private arityMessage(name: string, min: number, max: number): string {
    const n = min === max ? `${min}` : `${min} or ${max}`;
    return `\`${name}\` takes ${n} argument${max === 1 ? "" : "s"}.`;
  }

  // ---------- statements ----------

  private checkBlock(block: Block, ctx: Ctx, extra?: (scope: Scope) => void): void {
    const inner: Ctx = { ...ctx, scope: new Scope(ctx.scope) };
    extra?.(inner.scope);
    for (const item of block.items) this.checkStmt(item, inner, false);
  }

  private checkStmt(stmt: Stmt, ctx: Ctx, bodyLevel: boolean): void {
    const creatureTop = ctx.section === "creature" && ctx.where === "top" && bodyLevel;

    // Where each statement may appear.
    if (
      ctx.section === "background" &&
      !["Gene", "Let", "Assign", "If", "Fill", "ErrorStmt"].includes(stmt.kind)
    ) {
      this.error(
        stmt.span,
        "A background can only hold genes, `let`, assignments, `if` and `fill`.",
      );
      return;
    }
    if (ctx.section === "dance" && !["Gene", "Let", "Effect", "ErrorStmt"].includes(stmt.kind)) {
      this.error(stmt.span, "A dance block can only hold genes, `let` and effect lines.");
      return;
    }
    if (ctx.section === "pattern" && !PATTERN_STATEMENTS.has(stmt.kind)) {
      this.error(
        stmt.span,
        "Pattern code can only hold genes, `let`, assignments, `if`, `repeat`, `for`, `while`, `print` and `value`.",
      );
      return;
    }
    if (ctx.inShape && !SHAPE_STATEMENTS.has(stmt.kind) && stmt.kind !== "ErrorStmt") {
      this.error(
        stmt.span,
        "Inside `reshape` and `lay` blocks, only moving, turning, growing, mirroring, `let`, assignments and `if` are allowed.",
      );
      return;
    }
    if (ctx.where === "function" && ctx.section === "creature" && stmt.kind === "FocusPoint") {
      this.error(stmt.span, "A function can't set the focus point; use a part for that.");
      return;
    }
    if (ctx.where === "function" && ctx.section === "creature" && stmt.kind === "Camera") {
      this.error(stmt.span, "A function can't place the camera; use a part for that.");
      return;
    }
    if (
      ctx.where === "function" &&
      ctx.section === "creature" &&
      TURTLE_STATEMENTS.has(stmt.kind)
    ) {
      this.error(
        stmt.span,
        "A function can't change the turtle or lay shapes; use a part for that.",
      );
      return;
    }

    if (this.kitMode && creatureTop && !KIT_ITEMS.has(stmt.kind)) {
      this.error(
        stmt.span,
        "A kit only holds `use` lines, genes, parts, functions and patterns. The creatures that use it do the rest.",
      );
      return;
    }
    if (versioned(stmt) && stmt.version) {
      if (!this.kitMode) {
        this.error(
          stmt.version.span,
          "Only a kit's parts, functions, patterns and genes have versions.",
        );
      } else if (!creatureTop) {
        this.error(
          stmt.version.span,
          "Only the genes at the top of a kit have versions. A part's genes go with the part's version.",
        );
      }
    }

    switch (stmt.kind) {
      case "Use":
        if (!creatureTop)
          this.error(stmt.span, "A `use` line can only be at the top level of a creature or kit.");
        return;
      case "Kit":
        if (!creatureTop || this.use?.block)
          this.error(
            stmt.span,
            "A kit block can only be at the top level of a creature or kit file, not inside anything.",
          );
        return;
      case "Gene":
        if (ctx.inPicture) {
          this.error(stmt.span, "Genes can't be declared inside `picture { }`.");
        } else if (!bodyLevel) {
          this.error(
            stmt.span,
            "Genes can only be declared at the top level of a file, part, function, background or dance block.",
          );
        }
        return;
      case "Part":
      case "Function":
        if (!creatureTop)
          this.error(
            stmt.span,
            `A ${stmt.kind === "Part" ? "part" : "function"} can only be defined at the top level of a creature.`,
          );
        return;
      case "Variant":
        if (!creatureTop || ctx.section !== "creature")
          this.error(stmt.span, "A variant can only be at the top level of a creature.");
        return;
      case "Breed":
        if (!creatureTop) {
          this.error(stmt.span, "`breed` can only be at the top level of a creature.");
        } else if (this.breedSpan) {
          this.error(stmt.span, "The creature already says whether it can be bred.");
        } else {
          this.breedSpan = stmt.span;
          this.breedable = stmt.on;
        }
        return;
      case "Shuffle":
        if (!creatureTop) {
          this.error(stmt.span, "`shuffle variants` can only be at the top level of a creature.");
        } else if (this.shuffled) {
          this.error(stmt.span, "The creature already says `shuffle variants`.");
        } else {
          this.shuffled = true;
        }
        return;
      case "GeneSetting":
        return;
      case "Pattern":
        if (!creatureTop)
          this.error(stmt.span, "A pattern block can only be at the top level of a creature.");
        return;
      case "Value": {
        const t = this.checkExpr(stmt.value, ctx);
        if (!bodyLevel)
          this.error(stmt.span, "`value` must be the last statement, not inside a block.");
        if (ctx.inPicture)
          this.expect(t, ["number"], stmt.value.span, "A pixel's value must be a number");
        else this.expect(t, ["picture"], stmt.value.span, "A pattern's value must be a picture");
        return;
      }
      case "Background":
      case "Dance":
        if (!creatureTop)
          this.error(
            stmt.span,
            `A ${stmt.kind === "Background" ? "background" : "dance"} block can only be at the top level of a creature.`,
          );
        return;
      case "Let": {
        this.checkExpr(stmt.value, ctx);
        // A variable called `seed` would look like the seed that `random` uses, but change nothing.
        // It is still declared, so the lines that use it aren't errors as well.
        if (stmt.name === "seed" && ctx.section === "creature")
          this.error(stmt.nameSpan, SEED_ONLY_IN_VARIANTS);
        const kind: SymbolKind = creatureTop ? "global" : "local";
        this.declareVariable({ name: stmt.name, span: stmt.nameSpan }, ctx.scope, kind, "unknown");
        return;
      }
      case "Assign": {
        this.checkExpr(stmt.value, ctx);
        const sym = ctx.scope.lookup(stmt.name);
        this.refer(sym, stmt.nameSpan);
        if (sym === undefined) {
          if (BUILTIN_CONSTANTS.has(stmt.name) || BUILTIN_FUNCTIONS.has(stmt.name)) {
            this.error(stmt.nameSpan, `\`${stmt.name}\` is built in and can't be changed.`);
          } else if (stmt.name === "seed" && ctx.section === "creature") {
            this.error(stmt.nameSpan, SEED_ONLY_IN_VARIANTS);
          } else {
            this.error(
              stmt.nameSpan,
              `There's no variable called \`${stmt.name}\`. Create it first with \`let ${stmt.name} = …\`.`,
            );
          }
          return;
        }
        if (sym.kind === "gene")
          this.error(stmt.nameSpan, `\`${stmt.name}\` is a gene, and genes can't be changed.`);
        else if (sym.kind === "readonly")
          this.error(stmt.nameSpan, `\`${stmt.name}\` can't be changed.`);
        else if (sym.kind === "part" || sym.kind === "function" || sym.kind === "partGene") {
          this.error(
            stmt.nameSpan,
            `\`${stmt.name}\` is ${describeSym(sym.kind)}, not a variable.`,
          );
        } else if (sym.kind === "global" && ctx.where === "function") {
          this.error(stmt.nameSpan, `A function can't change the global \`${stmt.name}\`.`);
        }
        return;
      }
      case "PartCall": {
        for (const a of stmt.args) this.checkExpr(a, ctx);
        const sym = ctx.scope.lookup(stmt.name);
        this.refer(sym, stmt.nameSpan);
        if (sym?.kind === "part" || sym?.kind === "partGene") {
          if (ctx.where === "function") {
            this.error(stmt.span, "A function can't call parts.");
          } else if (sym.paramCount !== stmt.args.length) {
            this.error(
              stmt.nameSpan,
              `\`${stmt.name}\` takes ${sym.paramCount} argument${sym.paramCount === 1 ? "" : "s"}, not ${stmt.args.length}.`,
            );
          }
        } else if (sym?.kind === "function" || BUILTIN_FUNCTIONS.has(stmt.name)) {
          this.error(
            stmt.nameSpan,
            `\`${stmt.name}\` is a function, which gives a value. Use it in an expression, such as \`let x = ${stmt.name}(…)\`.`,
          );
        } else if (sym !== undefined || BUILTIN_CONSTANTS.has(stmt.name)) {
          this.error(stmt.nameSpan, `\`${stmt.name}\` isn't a part, so it can't be called.`);
        } else {
          this.error(
            stmt.nameSpan,
            this.clashMessage(stmt.name) ?? `There's no part called \`${stmt.name}\`.`,
          );
        }
        return;
      }
      case "Return":
        if (ctx.where === "top" || ctx.section !== "creature") {
          this.error(stmt.span, "`return` can only be used in a part or a function.");
        } else if (ctx.where === "part" && stmt.value) {
          this.error(
            stmt.value.span,
            "A part doesn't return a value. Use a function to calculate one.",
          );
        } else if (ctx.where === "function" && !stmt.value) {
          this.error(stmt.span, "A function must return a value: `return <value>`.");
          ctx.returns.value = true; // already reported; don't also say it never returns
        }
        if (stmt.value) {
          this.checkExpr(stmt.value, ctx);
          ctx.returns.value = true;
        }
        return;
      case "Print":
        for (const a of stmt.args) {
          if (a.kind !== "String") this.checkExpr(a, ctx);
        }
        return;
      case "If":
        for (const b of stmt.branches) {
          this.expect(
            this.checkExpr(b.condition, ctx),
            ["bool"],
            b.condition.span,
            "A condition must be a bool",
          );
          this.checkBlock(b.block, ctx);
        }
        if (stmt.elseBlock) this.checkBlock(stmt.elseBlock, ctx);
        return;
      case "Repeat":
        this.expect(
          this.checkExpr(stmt.count, ctx),
          ["number"],
          stmt.count.span,
          "`repeat` needs a number",
        );
        this.checkBlock(stmt.block, ctx, (scope) => {
          if (stmt.as) this.declareVariable(stmt.as, scope, "readonly", "number");
        });
        return;
      case "For":
        this.expect(
          this.checkExpr(stmt.from, ctx),
          ["number"],
          stmt.from.span,
          "`for` needs numbers",
        );
        this.expect(this.checkExpr(stmt.to, ctx), ["number"], stmt.to.span, "`for` needs numbers");
        if (stmt.by) {
          this.expect(
            this.checkExpr(stmt.by, ctx),
            ["number"],
            stmt.by.span,
            "`for` needs numbers",
          );
          if (stmt.by.kind === "Number" && stmt.by.value === 0)
            this.error(stmt.by.span, "`by 0` would never finish.");
        }
        this.checkBlock(stmt.block, ctx, (scope) =>
          this.declareVariable(stmt.variable, scope, "readonly", "number"),
        );
        return;
      case "While":
        this.expect(
          this.checkExpr(stmt.condition, ctx),
          ["bool"],
          stmt.condition.span,
          "A condition must be a bool",
        );
        this.checkBlock(stmt.block, ctx);
        return;
      case "Branch":
        this.checkBlock(stmt.block, ctx);
        return;
      case "Symmetric":
        this.checkBlock(stmt.block, { ...ctx, inSymmetric: true }, (scope) => {
          scope.symbols.set("side", { kind: "readonly", type: "number" });
        });
        return;
      case "Lay":
        if (stmt.block) this.checkBlock(stmt.block, { ...ctx, inShape: true });
        return;
      case "Reshape":
        this.checkBlock(stmt.block, { ...ctx, inShape: true });
        return;
      case "Stroke":
        this.checkBlock(stmt.block, ctx);
        return;
      case "FocusPoint":
        return;
      case "Camera":
        if (this.parts.has("camera")) {
          this.error(
            stmt.span,
            "This creature has a part called `camera`, so `camera` on its own places the camera. Write `camera()` to call the part.",
          );
        }
        return;
      case "Command": {
        const t = this.checkExpr(stmt.value, ctx);
        const wanted: TypeName[] =
          stmt.command === "move"
            ? ["vector"]
            : stmt.command === "grow"
              ? ["number", "vector"]
              : ["number"];
        this.expect(
          t,
          wanted,
          stmt.value.span,
          `\`${commandWords(stmt)}\` needs ${wanted.map(typeLabel).join(" or ")}`,
        );
        return;
      }
      case "Rotate":
        this.expect(
          this.checkExpr(stmt.angle, ctx),
          ["number"],
          stmt.angle.span,
          "`rotate` needs an angle (a number)",
        );
        this.expect(
          this.checkExpr(stmt.axis, ctx),
          ["vector"],
          stmt.axis.span,
          "`around` needs a vector",
        );
        return;
      case "Mirror":
        return;
      case "Material": {
        const t = this.checkExpr(stmt.value, ctx);
        const wanted: Record<string, TypeName[]> = {
          shape: ["shape", "number"],
          colour: ["colour"],
          shine: ["number"],
          sharpness: ["number"],
          texture: ["pattern"],
          wear: ["number"],
        };
        const w = wanted[stmt.property]!;
        if (stmt.property === "colour" && t === "gradient") {
          this.error(
            stmt.value.span,
            "To colour with a gradient, pick a point on it, such as `colour skin(0.5)`.",
          );
          return;
        }
        this.expect(
          t,
          w,
          stmt.value.span,
          `\`${stmt.keyword}\` needs ${w.map(typeLabel).join(" or ")}`,
        );
        return;
      }
      case "Fill": {
        if (ctx.section !== "background") {
          this.error(stmt.span, "`fill` can only be used in a background.");
          return;
        }
        if (!bodyLevel)
          this.error(
            stmt.span,
            "`fill` must be the last statement of the background, not inside a block.",
          );
        this.expect(
          this.checkExpr(stmt.value, ctx),
          ["pattern", "colour", "gradient"],
          stmt.value.span,
          "`fill` needs a pattern, a colour or a gradient",
        );
        return;
      }
      case "Effect":
        this.checkEffect(stmt, ctx);
        return;
      case "ErrorStmt":
        return;
    }
  }

  /** An effect line: its lead word, then settings it takes, each once, with number values. */
  private checkEffect(stmt: Effect, ctx: Ctx): void {
    const line = EFFECT_LINES.get(stmt.name)!;
    const list = (words: readonly string[]): string =>
      words.map((w) => `\`${w}\``).join(words.length === 2 ? " and " : ", ");
    const seen = new Set<string>();
    let trigger = false;
    stmt.args.forEach((a, i) => {
      if (a.kind === "Value") {
        this.expect(
          this.checkExpr(a.expr, ctx),
          ["number"],
          a.expr.span,
          "A setting must be a number",
        );
        return;
      }
      if (i === 0) {
        if (a.text !== line.lead) {
          this.error(a.span, `\`${stmt.name}\` starts with \`${line.lead}\` and its input.`);
        }
        return;
      }
      if (TRIGGER_KINDS.has(a.text)) {
        if (line.lead !== "on") {
          this.error(
            a.span,
            `\`${a.text}\` is for effects that trigger: \`turn\`, \`reverse\` and \`flat\`.`,
          );
        } else if (trigger) {
          this.error(a.span, "An effect line can say only one of `changes`, `drops` and `rises`.");
        }
        trigger = true;
        return;
      }
      const owner = EFFECT_FLAGS.get(a.text);
      if (owner !== undefined) {
        if (owner !== stmt.name) {
          this.error(a.span, `\`${a.text}\` is for \`${owner}\` lines.`);
        } else if (seen.has(a.text)) {
          this.error(a.span, `\`${a.text}\` is said twice.`);
        }
        seen.add(a.text);
        return;
      }
      if (!line.settings.includes(a.text)) {
        this.error(
          a.span,
          `\`${stmt.name}\` has no setting \`${a.text}\`. It takes ${list(line.settings)}.`,
        );
      } else if (seen.has(a.text)) {
        this.error(a.span, `\`${a.text}\` is set twice.`);
      }
      seen.add(a.text);
    });
    if (stmt.args.length === 0) {
      this.error(stmt.span, `\`${stmt.name}\` needs its input: \`${stmt.name} ${line.lead} …\`.`);
    }
    if ((seen.has("on") || seen.has("off")) && !(seen.has("on") && seen.has("off"))) {
      this.error(stmt.span, "Bursts need both counts: `on n off m`.");
    }
  }

  private expect(got: StaticType, wanted: TypeName[], span: Span, what: string): void {
    if (got === "unknown" || wanted.includes(got)) return;
    this.error(span, `${what}, not ${typeLabel(got)}.`);
  }

  // ---------- expressions ----------

  private checkExpr(expr: Expr, ctx: Ctx): StaticType {
    switch (expr.kind) {
      case "Number":
        return "number";
      case "Bool":
        return "bool";
      case "String":
        this.error(expr.span, "Strings can only be used in `print`.");
        return "string";
      case "Hex":
        try {
          hexColour(expr.raw);
        } catch {
          // the lexer has already reported it
        }
        return "colour";
      case "Name":
        return this.checkName(expr.name, expr.span, ctx);
      case "Turtle": {
        const t = TURTLE_FIELDS.get(expr.field);
        if (ctx.section !== "creature") {
          this.error(expr.span, `${sectionName(ctx.section)} can't read the turtle.`);
        }
        if (t === undefined) {
          this.error(
            expr.fieldSpan,
            `The turtle has no \`${expr.field}\`. It has ${[...TURTLE_FIELDS.keys()]
              .filter((k) => k !== "color")
              .map((k) => `\`${k}\``)
              .join(", ")}.`,
          );
          return "unknown";
        }
        return t;
      }
      case "Time":
      case "Beat":
        if (ctx.section === "pattern") {
          this.error(
            expr.span,
            "A pattern can't read `time` or `beat`: its picture is drawn once.",
          );
        }
        this.markLive(ctx);
        return "number";
      case "Music":
        if (ctx.section === "pattern") {
          this.error(expr.span, "A pattern can't read `music`: its picture is drawn once.");
        }
        if (!MUSIC_NAMES.has(expr.field)) {
          this.error(
            expr.fieldSpan,
            `\`music\` has no \`${expr.field}\`. It has ${MUSIC_FIELDS.map((f) => `\`${f}\``).join(", ")}.`,
          );
        }
        this.markLive(ctx);
        return "number";
      case "Vector":
        for (const e of [expr.x, expr.y, expr.z]) {
          this.expect(this.checkExpr(e, ctx), ["number"], e.span, "A vector is made of numbers");
        }
        return "vector";
      case "Unary": {
        const t = this.checkExpr(expr.operand, ctx);
        if (expr.op === "not") {
          this.expect(t, ["bool"], expr.operand.span, "`not` needs a bool");
          return "bool";
        }
        this.expect(t, ["number", "vector"], expr.operand.span, "`-` needs a number or a vector");
        return t === "vector" ? "vector" : t === "number" ? "number" : "unknown";
      }
      case "Binary":
        return this.checkBinary(expr, ctx);
      case "Member": {
        const t = this.checkExpr(expr.object, ctx);
        const ok =
          t === "vector"
            ? VECTOR_FIELDS.has(expr.name)
            : t === "colour"
              ? COLOUR_FIELDS.has(expr.name)
              : t === "unknown"
                ? VECTOR_FIELDS.has(expr.name) || COLOUR_FIELDS.has(expr.name)
                : false;
        if (!ok) {
          const owner = t === "unknown" ? "No value" : capitalise(typeLabel(t));
          this.error(expr.nameSpan, `${owner} has no part called \`${expr.name}\`.`);
        }
        return "number";
      }
      case "Call":
        return this.checkCall(expr, ctx);
      case "List":
        for (const item of expr.items) this.checkExpr(item, ctx);
        return "list";
      case "Index": {
        this.expect(
          this.checkExpr(expr.object, ctx),
          ["list"],
          expr.object.span,
          "Only a list has items",
        );
        this.expect(
          this.checkExpr(expr.index, ctx),
          ["number"],
          expr.index.span,
          "A position in a list must be a number",
        );
        return "unknown";
      }
      case "Picture":
        return this.checkPicture(expr, ctx);
      case "Gradient":
        if (expr.stops.length < 2) this.error(expr.span, "A gradient needs at least two colours.");
        for (const s of expr.stops) {
          this.expect(
            this.checkExpr(s.colour, ctx),
            ["colour"],
            s.colour.span,
            "A gradient is made of colours",
          );
          if (s.at)
            this.expect(
              this.checkExpr(s.at, ctx),
              ["number"],
              s.at.span,
              "A position must be a number",
            );
        }
        return "gradient";
      case "ErrorExpr":
        return "unknown";
    }
  }

  private markLive(ctx: Ctx): void {
    if (ctx.section === "creature") this.live = true;
    else if (ctx.section === "background") this.backgroundLive = true;
  }

  private checkName(name: string, span: Span, ctx: Ctx): StaticType {
    const sym = ctx.scope.lookup(name);
    this.refer(sym, span);
    if (sym) {
      if (sym.kind === "part" || sym.kind === "partGene") {
        this.error(
          span,
          `\`${name}\` is ${describeSym(sym.kind)}. Call it as a statement on its own line.${hiding(name)}`,
        );
        return "unknown";
      }
      if (sym.kind === "function") {
        this.error(span, `\`${name}\` is a function. Call it with brackets: \`${name}(…)\`.`);
        return "unknown";
      }
      return sym.type;
    }
    // The creature's own patterns are pattern kinds, in its background too (section 14.1).
    const pattern = this.patternDecls.get(name);
    if (pattern && (ctx.section === "creature" || ctx.section === "background")) {
      this.references.push({ span, declaration: pattern });
      return "patternKind";
    }
    const constant = BUILTIN_CONSTANTS.get(name);
    if (constant !== undefined) return typeOf(constant);
    if (BUILTIN_FUNCTIONS.has(name)) {
      this.error(span, `\`${name}\` is a function. Call it with brackets: \`${name}(…)\`.`);
      return "unknown";
    }
    if (name === "gradient" || name === "spectrum") {
      this.error(span, `Write a ${name} as \`${name}(colour, colour, …)\`.`);
      return "unknown";
    }
    if (name === "side" && !ctx.inSymmetric) {
      this.error(span, "`side` only exists inside a `symmetric` block.");
    } else if (ctx.section !== "creature" && this.fullNames.has(name)) {
      this.error(
        span,
        `${sectionName(ctx.section)} can't use the creature's \`${name}\`; it must be self-contained.`,
      );
    } else {
      this.error(span, this.clashMessage(name) ?? `There's nothing called \`${name}\`.`);
    }
    return "unknown";
  }

  /** When `name` is in more than one kit the file uses, which ones, and what to do. */
  private clashMessage(name: string): string | undefined {
    const kits = this.kitClashes.get(name);
    if (!kits) return undefined;
    return `\`${name}\` is in more than one kit: ${listWords(kits.map((k) => `\`${k}\``))}. so it can't tell which one you mean. Use only one of them, or write your own \`${name}\`.`;
  }

  private checkCall(expr: Extract<Expr, { kind: "Call" }>, ctx: Ctx): StaticType {
    const argTypes = expr.args.map((a) => this.checkExpr(a, ctx));
    const callee = expr.callee;
    if (callee.kind === "Name") {
      const sym = ctx.scope.lookup(callee.name);
      if (sym === undefined) {
        const f = BUILTIN_FUNCTIONS.get(callee.name) ?? PICTURE_FUNCTIONS.get(callee.name);
        if (f) {
          if (expr.args.length < f.minArgs || expr.args.length > f.maxArgs) {
            this.error(callee.span, this.arityMessage(f.name, f.minArgs, f.maxArgs));
          }
          if (f.name === "random" && ctx.inPicture) {
            this.error(
              callee.span,
              "`random` can't be used inside `picture { }`: draw random settings before it, and keep them in lists.",
            );
          } else if (f.name === "random" && ctx.section !== "pattern") {
            // A pattern's `random` draws from the recipe's seed, not the creature's (section 18.5).
            this.usesRandom = true;
            this.randomSpan ??= expr.span;
          }
          if (PICTURE_FUNCTIONS.has(f.name)) {
            if (ctx.section !== "pattern") {
              this.error(callee.span, `\`${f.name}\` makes pictures, which only patterns can use.`);
            } else if (ctx.inPicture) {
              this.error(
                callee.span,
                `\`${f.name}\` can't be used inside \`picture { }\`, which runs for every pixel.`,
              );
            }
          }
          if (f.returns) return f.returns;
          return argTypes[0] ?? "unknown";
        }
      }
      if (sym?.kind === "function") {
        this.refer(sym, callee.span);
        if (sym.paramCount !== expr.args.length) {
          this.error(
            callee.span,
            `\`${callee.name}\` takes ${sym.paramCount} argument${sym.paramCount === 1 ? "" : "s"}, not ${expr.args.length}.`,
          );
        }
        return "unknown";
      }
      if (sym?.kind === "part" || sym?.kind === "partGene") {
        this.refer(sym, callee.span);
        this.error(
          callee.span,
          `\`${callee.name}\` is ${describeSym(sym.kind)}, which draws. Call it as a statement on its own line.${hiding(callee.name)}`,
        );
        return "unknown";
      }
    }
    // A variable or gene that hides a built-in function, called as if it were the function: a
    // gradient would be sampled at one number, and a picture at two.
    if (
      callee.kind === "Name" &&
      BUILTIN_FUNCTIONS.has(callee.name) &&
      !(ctx.section === "pattern" && expr.args.length === 2) &&
      (expr.args.length !== 1 || (argTypes[0] !== "number" && argTypes[0] !== "unknown"))
    ) {
      this.checkExpr(callee, ctx);
      const own = ctx.scope.lookup(callee.name);
      this.error(
        callee.span,
        `\`${callee.name}\` is ${own ? describeSym(own.kind) : "a name of your own"} here, not a function.${hiding(callee.name)}`,
      );
      return "unknown";
    }
    // Anything else is a gradient or a picture being sampled.
    const t = this.checkExpr(callee, ctx);
    if (t !== "unknown" && t !== "gradient" && t !== "picture") {
      this.error(
        callee.span,
        `${typeLabel(t)} can't be called. Only functions can be called, and gradients and pictures sampled.${
          callee.kind === "Name" && ctx.scope.lookup(callee.name) ? hiding(callee.name) : ""
        }`,
      );
      return "unknown";
    }
    if (
      t === "picture" ||
      (t === "unknown" && ctx.section === "pattern" && expr.args.length === 2)
    ) {
      if (expr.args.length !== 2) {
        this.error(expr.span, "A picture is read at a point, such as `lumps(x, y)`.");
      }
      expr.args.forEach((a, i) =>
        this.expect(argTypes[i]!, ["number"], a.span, "A point in a picture is two numbers"),
      );
      return "number";
    }
    if (expr.args.length !== 1) {
      this.error(expr.span, "A gradient is sampled at one position, such as `skin(0.5)`.");
    } else {
      this.expect(
        argTypes[0]!,
        ["number"],
        expr.args[0]!.span,
        "A gradient's position must be a number",
      );
    }
    return "colour";
  }

  private checkBinary(expr: Extract<Expr, { kind: "Binary" }>, ctx: Ctx): StaticType {
    const a = this.checkExpr(expr.left, ctx);
    const b = this.checkExpr(expr.right, ctx);
    const op = expr.op;
    const bad = (): StaticType => {
      this.error(
        expr.opSpan,
        `\`${op}\` can't be used on ${typeLabel(a as TypeName)} and ${typeLabel(b as TypeName)}.`,
      );
      return "unknown";
    };
    switch (op) {
      case "and":
      case "or":
        this.expect(a, ["bool"], expr.left.span, `\`${op}\` needs bools`);
        this.expect(b, ["bool"], expr.right.span, `\`${op}\` needs bools`);
        return "bool";
      case "==":
      case "!=":
        if (a !== "unknown" && b !== "unknown" && a !== b) {
          this.error(
            expr.opSpan,
            `\`${op}\` compares two values of the same type, not ${typeLabel(a)} and ${typeLabel(b)}.`,
          );
        } else if (a === "gradient" || b === "gradient") {
          this.error(expr.opSpan, "Gradients can't be compared.");
        } else if (a === "picture" || b === "picture") {
          this.error(expr.opSpan, "Pictures can't be compared.");
        }
        return "bool";
      case "<":
      case "<=":
      case ">":
      case ">=":
        this.expect(a, ["number"], expr.left.span, `\`${op}\` compares numbers`);
        this.expect(b, ["number"], expr.right.span, `\`${op}\` compares numbers`);
        return "bool";
      case "^":
        this.expect(a, ["number"], expr.left.span, "`^` needs numbers");
        this.expect(b, ["number"], expr.right.span, "`^` needs numbers");
        return "number";
    }
    if (op === "+" && (a === "list" || b === "list")) {
      if ((a === "list" || a === "unknown") && (b === "list" || b === "unknown")) return "list";
      return bad();
    }
    if (a === "unknown" || b === "unknown") {
      const known = a === "unknown" ? b : a;
      if (known !== "unknown" && known !== "number" && known !== "vector") return bad();
      if (known === "vector") return "vector";
      return "unknown";
    }
    if (a === "number" && b === "number") return "number";
    if (op === "+" || op === "-") return a === "vector" && b === "vector" ? "vector" : bad();
    if (op === "%") return bad();
    if (a === "vector" && (b === "vector" || b === "number")) return "vector";
    if (op === "*" && a === "number" && b === "vector") return "vector";
    return bad();
  }
}
