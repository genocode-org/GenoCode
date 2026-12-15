// Keeping kits backward compatible (docs/LANGUAGE.md section 3.1). When a file that uses a kit is
// saved, its `use` lines name the version of each item it needs, so a later change to the kit can't
// change it. When a kit is saved and an item that something uses has changed, the old version stays
// in the kit as it was, and the change becomes the item's next version. Tools (the app) call these;
// nobody has to type a version.

import type { Stmt } from "./ast.js";
import { check, type CheckResult } from "./checker.js";
import { valuesOf } from "./genetics.js";
import { build } from "./interpreter.js";
import { versioned, versionOf, type KitUse } from "./kits.js";
import { parse } from "./parser.js";

/** A change to a text: `text` replaces `start` to `end`. */
interface Edit {
  start: number;
  end: number;
  text: string;
}

/** The names a piece of code mentions: every word in it. Too many is fine; they only add pins. */
function words(text: string): Set<string> {
  return new Set(text.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []);
}

/** The items of a checked kit that are in use, one version of each, by name. */
function itemsOf(kit: KitUse): Map<string, Stmt> {
  const out = new Map<string, Stmt>();
  for (const s of kit.program.file.items) {
    if (versioned(s) && kit.versions.get(s.name) === versionOf(s)) out.set(s.name, s);
  }
  return out;
}

/**
 * What each kit's `use` line needs, by kit: the items the file's own code mentions, and those
 * the items mention in turn, with the version used of each.
 */
export function kitNeeds(program: CheckResult): Map<KitUse, Map<string, number>> {
  // The file's own code, without the kit blocks it carries.
  let own = program.text;
  for (const s of program.file.items) {
    if (s.kind === "Kit") {
      own =
        own.slice(0, s.span.start) + " ".repeat(s.span.end - s.span.start) + own.slice(s.span.end);
    }
  }
  const mentioned = words(own);
  const out = new Map<KitUse, Map<string, number>>();
  for (const kit of program.kits) {
    const items = itemsOf(kit);
    const needs = new Map<string, number>();
    const todo = [...items.keys()].filter((n) => mentioned.has(n));
    while (todo.length > 0) {
      const name = todo.pop()!;
      if (needs.has(name)) continue;
      needs.set(name, kit.versions.get(name)!);
      const item = items.get(name)!;
      for (const w of words(kit.program.text.slice(item.span.start, item.span.end))) {
        if (items.has(w) && !needs.has(w)) todo.push(w);
      }
    }
    // A pin already written stays, needed or not.
    for (const pin of kit.use.pins) {
      if (kit.versions.has(pin.name)) needs.set(pin.name, kit.versions.get(pin.name)!);
    }
    out.set(kit, needs);
  }
  return out;
}

/**
 * The edits that write, on each `use` line of a file, the version of every item it needs, in the
 * kit's order: `use Sea` becomes `use Sea tentacle 1 fin 3`. Empty when they're all written.
 */
export function pinEdits(program: CheckResult): Edit[] {
  const edits: Edit[] = [];
  for (const [kit, needs] of kitNeeds(program)) {
    const order = [...itemsOf(kit).keys()];
    const pins = [...needs]
      .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
      .map(([name, v]) => ` ${name} ${v}`)
      .join("");
    const use = kit.use;
    const start = use.nameSpan.end;
    const end = use.pins.length > 0 ? use.pins[use.pins.length - 1]!.versionSpan.end : start;
    if (program.text.slice(start, end) !== pins) edits.push({ start, end, text: pins });
  }
  return edits;
}

/** Applies edits to a text. */
export function applyTextEdits(text: string, edits: readonly Edit[]): string {
  let out = text;
  for (const e of [...edits].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  }
  return out;
}

/** An item's code, without its version and with all spacing made one space: what it does. */
function meaning(text: string, item: Stmt): string {
  let code = text.slice(item.span.start, item.span.end);
  if (versioned(item) && item.version) {
    const v = item.version.span;
    code = code.slice(0, v.start - item.span.start) + code.slice(v.end - item.span.start);
  }
  return code
    .replace(/\/\/[^\n]*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function itemKey(s: Stmt): string | undefined {
  return versioned(s) ? `${s.name}#${versionOf(s)}` : undefined;
}

/** An item kept as it was, or a changed item that became a new version. */
export interface KeptVersion {
  name: string;
  /** The version kept as it was. */
  kept: number;
  /** The new version the change became, or undefined when the item was taken out of the kit. */
  becomes: number | undefined;
}

/**
 * A kit being saved over `before`: the edits to `after` that keep every item something uses as it
 * was. A used item that changed keeps its old code under its old version, and the change becomes
 * the item's next version; a used item taken out is put back at the end. `used(name, version)`
 * says whether a creature or kit uses that version of the item.
 */
export function keepVersions(
  before: string,
  after: string,
  used: (name: string, version: number) => boolean,
): { edits: Edit[]; kept: KeptVersion[] } {
  const old = parse(before).file;
  const now = parse(after).file;
  if (old.kind !== "kit" || now.kind !== "kit") return { edits: [], kept: [] };
  const oldItems = new Map<string, Stmt>();
  for (const s of old.items) {
    const key = itemKey(s);
    if (key && !oldItems.has(key)) oldItems.set(key, s);
  }
  const newest = new Map<string, number>();
  for (const s of [...old.items, ...now.items]) {
    if (versioned(s)) newest.set(s.name, Math.max(newest.get(s.name) ?? 0, versionOf(s)));
  }
  const edits: Edit[] = [];
  const kept: KeptVersion[] = [];
  const seen = new Set<string>();
  for (const s of now.items) {
    const key = itemKey(s);
    if (!key || seen.has(key) || !versioned(s)) continue;
    seen.add(key);
    const was = oldItems.get(key);
    if (!was || !used(s.name, versionOf(s))) continue;
    if (meaning(before, was) === meaning(after, s)) continue;
    const next = newest.get(s.name)! + 1;
    newest.set(s.name, next);
    // The new code becomes the next version...
    if (s.version) {
      edits.push({ start: s.version.span.start, end: s.version.span.end, text: `version ${next}` });
    } else if (s.kind === "Gene") {
      edits.push({ start: s.span.end, end: s.span.end, text: ` version ${next}` });
    } else {
      edits.push({ start: s.body.span.start, end: s.body.span.start, text: `version ${next} ` });
    }
    // ...and the old code goes back above it, as it was.
    const lineStart = after.lastIndexOf("\n", startOf(s) - 1) + 1;
    edits.push({
      start: lineStart,
      end: lineStart,
      text: `${oldText(before, was)}${s.kind === "Gene" ? "\n" : "\n\n"}`,
    });
    kept.push({ name: s.name, kept: versionOf(s), becomes: next });
  }
  // Used items taken out of the kit come back, at the end.
  const back: string[] = [];
  for (const [key, was] of oldItems) {
    if (seen.has(key) || !versioned(was) || !used(was.name, versionOf(was))) continue;
    back.push(oldText(before, was));
    kept.push({ name: was.name, kept: versionOf(was), becomes: undefined });
  }
  if (back.length > 0) {
    const end = after.replace(/\s*$/, "").length;
    edits.push({ start: end, end: after.length, text: `\n\n${back.join("\n\n")}\n` });
  }
  return { edits, kept };
}

/** Where an item starts, with the comments above it. */
function startOf(s: Stmt): number {
  return s.leading[0]?.span.start ?? s.span.start;
}

/** An item's code with the comments above it and at the end of its line. */
function oldText(text: string, s: Stmt): string {
  const end = s.trailing?.span.end ?? s.span.end;
  return text.slice(startOf(s), end);
}

/** An item a file uses at an older version than its kit's newest. */
export interface NewerItem {
  kit: KitUse;
  name: string;
  /** The version the file's `use` line names. */
  used: number;
  newest: number;
}

/** The items a file's `use` lines pin to a version older than the kit's newest. */
export function newerItems(program: CheckResult): NewerItem[] {
  const out: NewerItem[] = [];
  for (const kit of program.kits) {
    const newest = new Map<string, number>();
    for (const s of kitItems(kit)) {
      if (versioned(s)) newest.set(s.name, Math.max(newest.get(s.name) ?? 0, versionOf(s)));
    }
    for (const pin of kit.use.pins) {
      const top = newest.get(pin.name);
      if (top !== undefined && top > pin.version) {
        out.push({ kit, name: pin.name, used: pin.version, newest: top });
      }
    }
  }
  return out;
}

/** Every item of a kit, every version: from its file, or from the block that carries it. */
function kitItems(kit: KitUse): Stmt[] {
  if (kit.from === "library") return parse(kit.program.text).file.items;
  return kit.program.file.items;
}

/** The edits that move the pins of `items` to the newest version. */
export function updateEdits(items: readonly NewerItem[]): Edit[] {
  const edits: Edit[] = [];
  for (const item of items) {
    const pin = item.kit.use.pins.find((p) => p.name === item.name);
    if (pin) edits.push({ ...pin.versionSpan, text: String(item.newest) });
  }
  return edits;
}

/**
 * The edits that take out the settings in `use` blocks for genes the kit no longer has, as after
 * an update to a version without them. Each goes with its line.
 */
export function staleSettingEdits(program: CheckResult): Edit[] {
  const genes = new Set(program.genes.map((g) => g.fullName));
  const edits: Edit[] = [];
  for (const kit of program.kits) {
    const body = kit.use.body;
    if (!body) continue;
    const stale = body.items.filter(
      (s) => s.kind === "GeneSetting" && !genes.has(`${kit.name}.${s.gene}`),
    );
    if (stale.length === 0) continue;
    if (stale.length === body.items.length && body.endComments.length === 0) {
      // Nothing left in the block: it goes too, and the line says just `use Sea tentacle 2`.
      const use = kit.use;
      const start =
        use.pins.length > 0 ? use.pins[use.pins.length - 1]!.versionSpan.end : use.nameSpan.end;
      edits.push({ start, end: body.span.end, text: "" });
      continue;
    }
    for (const s of stale) {
      const start = program.text.lastIndexOf("\n", s.span.start - 1) + 1;
      const lineEnd = program.text.indexOf("\n", s.span.end);
      const end = lineEnd === -1 ? program.text.length : lineEnd + 1;
      const alone =
        program.text.slice(start, s.span.start).trim() === "" &&
        program.text
          .slice(s.span.end, end)
          .replace(/\/\/.*/, "")
          .trim() === "";
      edits.push(
        alone ? { start, end, text: "" } : { start: s.span.start, end: s.span.end, text: "" },
      );
    }
  }
  return edits;
}

/** An item's lines, comments above it included, with the indentation they share taken off. */
function itemLines(text: string, s: Stmt): string {
  const start = text.lastIndexOf("\n", startOf(s) - 1) + 1;
  const lines = text.slice(start, s.trailing?.span.end ?? s.span.end).split("\n");
  const indent = Math.min(
    ...lines.filter((l) => l.trim() !== "").map((l) => l.length - l.trimStart().length),
  );
  return lines.map((l) => l.slice(Math.min(indent, l.length - l.trimStart().length))).join("\n");
}

function indented(code: string): string {
  return code
    .split("\n")
    .map((l) => (l.trim() === "" ? "" : `  ${l}`))
    .join("\n");
}

/**
 * The file with a `kit Name { … }` block at the end for each kit it uses from outside the file,
 * so it builds anywhere on its own: when it's shared or downloaded (section 3.1). Each block holds
 * only the items it needs, at the versions it uses, and the kits those kits use come as more
 * blocks. The text itself when it uses no such kit.
 */
export function withKitBlocks(program: CheckResult): string {
  const kits = new Map<string, { text: string; items: Stmt[]; chosen: Set<Stmt> }>();
  const seen = new Set<CheckResult>();
  const visit = (p: CheckResult) => {
    if (seen.has(p)) return;
    seen.add(p);
    for (const [kit, needs] of kitNeeds(p)) {
      if (kit.from !== "library") continue;
      let entry = kits.get(kit.name);
      if (!entry) {
        const items = parse(kit.program.text).file.items;
        entry = { text: kit.program.text, items, chosen: new Set() };
        kits.set(kit.name, entry);
      }
      for (const s of entry.items) {
        if (s.kind === "Use" || (versioned(s) && needs.get(s.name) === versionOf(s))) {
          entry.chosen.add(s);
        }
      }
      visit(kit.program);
    }
  };
  visit(program);
  if (kits.size === 0) return program.text;
  const blocks = [...kits].map(([name, { text, items, chosen }]) => {
    const body = items
      .filter((s) => chosen.has(s))
      .map((s) => indented(itemLines(text, s)))
      .join("\n\n");
    return `kit ${name} {\n${body}\n}`;
  });
  return `${program.text.replace(/\s*$/, "")}\n\n${blocks.join("\n\n")}\n`;
}

/** What taking a file's kit blocks into the kits kept elsewhere gives. */
export interface KitsFromBlocks {
  /** The kits to keep, by name: new ones, or those already kept with the block's items added. */
  kits: { name: string; text: string }[];
  /**
   * Items a kit already kept has too, under the same version, but with other code. Nothing
   * should be kept when there are any: the file would build differently.
   */
  clashes: { kit: string; item: string; version: number }[];
  /** The file without its kit blocks. */
  text: string;
}

/**
 * Takes the `kit Name { … }` blocks out of a file, as kit files of their own (section 3.1). A kit
 * already kept (`kept(name)`) gets the items and versions it hasn't got.
 */
export function kitsFromBlocks(
  text: string,
  kept: (name: string) => string | undefined,
): KitsFromBlocks {
  const file = parse(text).file;
  const out: KitsFromBlocks = { kits: [], clashes: [], text };
  const blocks = file.items.filter((s) => s.kind === "Kit");
  for (const block of blocks) {
    const items = block.body.items;
    const mine = kept(block.name);
    if (mine === undefined) {
      const body = items.map((s) => itemLines(text, s)).join("\n\n");
      out.kits.push({ name: block.name, text: `kit ${block.name}\n\n${body}\n` });
      continue;
    }
    const own = parse(mine).file.items;
    const added: string[] = [];
    for (const s of items) {
      if (s.kind === "Use") {
        if (!own.some((o) => o.kind === "Use" && o.name === s.name)) added.push(itemLines(text, s));
        continue;
      }
      if (!versioned(s)) continue;
      const same = own.find((o) => itemKey(o) === itemKey(s));
      if (!same) added.push(itemLines(text, s));
      else if (meaning(mine, same) !== meaning(text, s)) {
        out.clashes.push({ kit: block.name, item: s.name, version: versionOf(s) });
      }
    }
    if (added.length > 0) {
      out.kits.push({
        name: block.name,
        text: `${mine.replace(/\s*$/, "")}\n\n${added.join("\n\n")}\n`,
      });
    }
  }
  // The blocks go, each with its lines and the blank lines before it.
  let rest = text;
  for (const block of [...blocks].reverse()) {
    const start = rest.lastIndexOf("\n", startOf(block) - 1) + 1;
    const end = block.body.close?.span.end ?? block.span.end;
    rest = rest.slice(0, start).replace(/\n*$/, "\n") + rest.slice(end).replace(/^[^\S\n]*\n?/, "");
  }
  out.text = `${rest.replace(/\s*$/, "")}\n`;
  return out;
}

/**
 * The edits that make a file use the kit `from` under its new name `to`: its `use` lines, and the
 * full names of the kit's genes that its variants set (`Sea.tentacle.reach`). A kit the file
 * carries as a block of its own is left alone.
 */
export function renameKitEdits(program: CheckResult, from: string, to: string): Edit[] {
  const kit = program.kits.find((k) => k.name === from && k.from === "library");
  if (!kit) return [];
  const edits: Edit[] = [{ ...kit.use.nameSpan, text: to }];
  for (const variant of program.variants) {
    for (const s of variant.decl.body.items) {
      if (s.kind === "GeneSetting" && s.gene.startsWith(`${from}.`)) {
        edits.push({ start: s.geneSpan.start, end: s.geneSpan.start + from.length, text: to });
      }
    }
  }
  return edits;
}

/** One version of an item in a kit file. */
export interface ItemVersionInfo {
  name: string;
  version: number;
  /** The item's newest version. */
  newest: boolean;
  /** Where it is, comments above it included. */
  start: number;
  end: number;
  /** Inside its `{ … }`, for folding it; undefined for a gene. */
  inside: { start: number; end: number } | undefined;
}

/** Every version of every item in a kit file, in the file's order. Empty for other files. */
export function kitVersions(text: string): ItemVersionInfo[] {
  const file = parse(text).file;
  if (file.kind !== "kit") return [];
  const items = file.items.filter(versioned);
  const newest = new Map<string, number>();
  for (const s of items) newest.set(s.name, Math.max(newest.get(s.name) ?? 0, versionOf(s)));
  return items.map((s) => ({
    name: s.name,
    version: versionOf(s),
    newest: versionOf(s) === newest.get(s.name),
    start: startOf(s),
    end: s.trailing?.span.end ?? s.span.end,
    inside:
      s.kind === "Gene" ? undefined : { start: s.body.span.start + 1, end: s.body.span.end - 1 },
  }));
}

/** The edit that takes one version of an item out of a kit file, with its lines. */
export function removeVersionEdits(text: string, name: string, version: number): Edit[] {
  const item = kitVersions(text).find((v) => v.name === name && v.version === version);
  if (!item) return [];
  const start = text.lastIndexOf("\n", item.start - 1) + 1;
  let end = text.indexOf("\n", item.end);
  end = end === -1 ? text.length : end + 1;
  // The blank line after it goes too, or else the one before it.
  if (text.startsWith("\n", end)) end++;
  else if (start >= 2 && text.slice(start - 2, start) === "\n\n")
    return [{ start: start - 1, end, text: "" }];
  return [{ start, end, text: "" }];
}

/** What putting a creature's part into a kit gives, or why it can't be done. */
export type MovedToKit =
  | {
      /** The creature, using the kit in place of its own part. */
      text: string;
      /** The kit, new or with the part added. */
      kit: string;
      /** Every item that moved: the part, and its own functions, parts and patterns it calls. */
      moved: string[];
    }
  | { problem: string };

/** Lines to take out of a text for a statement: its own, its comments', and a blank line after it. */
function stmtLines(text: string, s: Stmt): Edit {
  const start = text.lastIndexOf("\n", startOf(s) - 1) + 1;
  let end = text.indexOf("\n", s.trailing?.span.end ?? s.span.end);
  end = end === -1 ? text.length : end + 1;
  if (text.startsWith("\n", end)) end++;
  return { start, end, text: "" };
}

/**
 * Puts the part (or function or pattern) `item` of a creature into the kit `kit`, whose text is
 * `kitText` (undefined for a new kit), and makes the creature use the kit for it. The creature's own
 * items that it calls go too. The creature must look exactly the same afterwards: when it wouldn't
 * (the part uses the creature's own genes or variables, which a kit can't see), nothing moves.
 */
export function moveToKit(
  program: CheckResult,
  item: string,
  kit: string,
  kitText: string | undefined,
  kits: (name: string) => string | undefined = () => undefined,
): MovedToKit {
  const own = new Map<string, Stmt>();
  for (const s of program.file.items) {
    if (s.kind === "Part" || s.kind === "Function" || s.kind === "Pattern") own.set(s.name, s);
  }
  if (!own.has(item)) return { problem: `${program.file.name} has no part called ${item}.` };
  // The item, and the creature's own items it calls, and those they call.
  const moved: string[] = [];
  const todo = [item];
  while (todo.length > 0) {
    const name = todo.pop()!;
    if (moved.includes(name)) continue;
    moved.push(name);
    const s = own.get(name)!;
    for (const w of words(program.text.slice(s.span.start, s.span.end))) {
      if (own.has(w) && !moved.includes(w)) todo.push(w);
    }
  }
  const order = program.file.items.filter(
    (s) => own.has(itemName(s)) && moved.includes(itemName(s)),
  );
  const existing = kitText === undefined ? undefined : parse(kitText).file;
  if (existing && existing.kind !== "kit") return { problem: `${kit} isn't a kit.` };
  const taken = order.find((s) =>
    existing?.items.some((k) => versioned(k) && k.name === itemName(s)),
  );
  if (taken) return { problem: `The kit ${kit} already has a ${itemName(taken)}.` };

  const code = order.map((s) => itemLines(program.text, s)).join("\n\n");
  const newKit =
    kitText === undefined
      ? `kit ${kit}\n\n${code}\n`
      : `${kitText.replace(/\s*$/, "")}\n\n${code}\n`;

  // The creature: the items go, the kit's genes keep their names in variants, and it uses the kit.
  const edits: Edit[] = order.map((s) => stmtLines(program.text, s));
  for (const variant of program.variants) {
    for (const s of variant.decl.body.items) {
      if (s.kind === "GeneSetting" && moved.includes(s.gene.split(".")[0]!)) {
        edits.push({ start: s.geneSpan.start, end: s.geneSpan.start, text: `${kit}.` });
      }
    }
  }
  const uses = program.file.items.some((s) => s.kind === "Use" && s.name === kit);
  if (!uses) {
    const first = program.file.items[0];
    const at = first ? program.text.lastIndexOf("\n", startOf(first) - 1) + 1 : program.text.length;
    edits.push({ start: at, end: at, text: `use ${kit}\n\n` });
  }
  const text = applyTextEdits(program.text, edits)
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\s*$/, "\n");

  // It must still be the same creature.
  const find = (n: string) => (n === kit ? newKit : kits(n));
  const kitAlone = check(newKit, { kits: find });
  const after = check(text, { kits: find });
  const problem = [...kitAlone.diagnostics, ...after.diagnostics].find(
    (d) => d.severity === "error",
  );
  if (problem) {
    const missing = /^There's nothing called `([^`]+)`/.exec(problem.message)?.[1];
    return {
      problem:
        missing !== undefined
          ? `${item} uses ${missing}, which belongs to ${program.file.name}, and a kit can't see a creature's own genes and variables. Give ${item} a parameter for it instead, or move it into ${item}, then try again.`
          : `${item} can't go into a kit as it is: ${problem.message}`,
    };
  }
  const same = (a: CheckResult, b: CheckResult, variant?: string) => {
    const at = (p: CheckResult) => {
      const v = p.variants.find((x) => x.name === variant);
      return JSON.stringify(build(p, { genes: valuesOf(p.genes, v?.values) }).shapes);
    };
    return at(a) === at(b);
  };
  const looks = [undefined, ...program.variants.map((v) => v.name)].every((v) =>
    same(program, after, v),
  );
  if (!looks) {
    return { problem: `${item} can't go into a kit: ${program.file.name} wouldn't look the same.` };
  }
  return { text, kit: newKit, moved };
}

function itemName(s: Stmt): string {
  return versioned(s) ? s.name : "";
}
