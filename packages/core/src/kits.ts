// Kits (docs/LANGUAGE.md section 3.1): finding the kits a file uses, and choosing the version of
// each of their items. The checker checks each kit it finds, with the versions a `use` line asks
// for, as a program of its own; this file only finds the text and picks the items.

import type { KitDecl, SourceFile, Stmt, UseDecl } from "./ast.js";
import type { CheckResult } from "./checker.js";
import { parse } from "./parser.js";
import type { Diagnostic, LineMap, Span } from "./source.js";

export interface CheckOptions {
  /**
   * The text of the kit called `name`, or undefined if there's none: from the app's kits, or a
   * file beside the creature. A `kit Name { … }` block in the file itself comes first.
   */
  kits?: (name: string) => string | undefined;
}

/** A kit that a creature (or another kit) uses: one of its `use` lines, and what it found. */
export interface KitUse {
  /** The kit's name, which starts the full names of its genes: `Sea.tentacle.length`. */
  name: string;
  /** The `use` line, in the file being checked. */
  use: UseDecl;
  /** The kit, checked with the versions the `use` line asks for. */
  program: CheckResult;
  /** Found as a `kit { }` block in a file, or given by `CheckOptions.kits`. */
  from: "block" | "library";
  /** The version used of each of the kit's items, by name. */
  versions: Map<string, number>;
}

/** A kit's text, ready to check. */
export interface KitSource {
  file: SourceFile;
  text: string;
  lines: LineMap;
  /** The parser's diagnostics: only for a kit file, as a block's are the file's own. */
  diagnostics: Diagnostic[];
  from: "block" | "library";
}

/** The items of a kit that have versions: its parts, functions, patterns and top-level genes. */
export function versioned(
  s: Stmt,
): s is Extract<Stmt, { kind: "Part" | "Function" | "Pattern" | "Gene" }> {
  return s.kind === "Part" || s.kind === "Function" || s.kind === "Pattern" || s.kind === "Gene";
}

export function versionOf(s: Stmt): number {
  return versioned(s) ? (s.version?.value ?? 1) : 1;
}

export interface Selection {
  /** The kit's items with only the chosen version of each. */
  items: Stmt[];
  /** The version chosen for each item, by name. */
  versions: Map<string, number>;
  /** Pins that name no item, or no version of it. */
  problems: { span: Span; message: string }[];
}

/**
 * The kit's items, keeping one version of each: the one `pins` asks for, or else the newest.
 * Items without versions (`use` lines and kit blocks) are all kept.
 */
export function selectVersions(
  kit: string,
  items: Stmt[],
  pins: ReadonlyMap<string, { version: number; nameSpan: Span; versionSpan: Span }>,
): Selection {
  const all = new Map<string, Map<number, Stmt>>();
  for (const s of items) {
    if (!versioned(s)) continue;
    let versions = all.get(s.name);
    if (!versions) all.set(s.name, (versions = new Map()));
    if (!versions.has(versionOf(s))) versions.set(versionOf(s), s);
  }
  const versions = new Map<string, number>();
  const problems: Selection["problems"] = [];
  for (const [name, byVersion] of all) {
    versions.set(name, Math.max(...byVersion.keys()));
  }
  for (const [name, pin] of pins) {
    const byVersion = all.get(name);
    if (!byVersion) {
      problems.push({ span: pin.nameSpan, message: `The kit \`${kit}\` has no \`${name}\`.` });
    } else if (!byVersion.has(pin.version)) {
      const have = [...byVersion.keys()].sort((a, b) => a - b);
      problems.push({
        span: pin.versionSpan,
        message: `The kit \`${kit}\` has no version ${pin.version} of \`${name}\`; it has ${listWords(have.map(String))}.`,
      });
    } else {
      versions.set(name, pin.version);
    }
  }
  const kept = items.filter(
    (s) => !versioned(s) || all.get(s.name)!.get(versions.get(s.name)!) === s,
  );
  return { items: kept, versions, problems };
}

/** `1`, `1 and 2`, `1, 2 and 3`. */
export function listWords(words: string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** A `kit Name { … }` block as a kit file of its own, with its spans still in the file's text. */
function blockFile(decl: KitDecl): SourceFile {
  return {
    kind: "kit",
    name: decl.name,
    nameSpan: decl.nameSpan,
    headerComments: [],
    description: [],
    items: decl.body.items,
    endComments: decl.body.endComments,
    span: decl.span,
  };
}

/**
 * Every kit one check can reach: the blocks in the file being checked, then the kits the options
 * give. Each kit is checked once for each set of versions it's used with.
 */
export class KitLibrary {
  private readonly sources = new Map<string, KitSource | null>();
  private readonly instances = new Map<string, CheckResult>();
  /** The kits being checked, outermost first, to find a kit that uses itself. */
  readonly stack: string[] = [];

  constructor(private readonly options: CheckOptions) {}

  /** Notes the `kit { }` blocks at the top level of a file; the first of a name wins. */
  addBlocks(file: SourceFile, text: string, lines: LineMap): void {
    for (const s of file.items) {
      if (s.kind !== "Kit" || this.sources.has(s.name)) continue;
      this.sources.set(s.name, {
        file: blockFile(s),
        text,
        lines,
        diagnostics: [],
        from: "block",
      });
    }
  }

  source(name: string): KitSource | undefined {
    if (this.sources.has(name)) return this.sources.get(name) ?? undefined;
    const text = this.options.kits?.(name);
    let found: KitSource | null = null;
    if (text !== undefined) {
      const parsed = parse(text);
      found = {
        file: parsed.file,
        text,
        lines: parsed.lines,
        diagnostics: parsed.diagnostics,
        from: "library",
      };
    }
    this.sources.set(name, found);
    if (found && found.file.kind === "kit") this.addBlocks(found.file, text!, found.lines);
    return found ?? undefined;
  }

  /** The kit checked with `versions`, made once by `make`. */
  instance(
    name: string,
    versions: ReadonlyMap<string, number>,
    make: () => CheckResult,
  ): CheckResult {
    const key = `${name}|${[...versions].map(([k, v]) => `${k}=${v}`).join(",")}`;
    let result = this.instances.get(key);
    if (result === undefined) {
      this.stack.push(name);
      try {
        result = make();
      } finally {
        this.stack.pop();
      }
      this.instances.set(key, result);
    }
    return result;
  }
}
