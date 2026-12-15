// The user's own creatures, kept in the browser's storage until there's somewhere better to keep them.
// Their kits are kept the same way, and are where creatures find the kits they use.

import {
  applyTextEdits,
  check,
  keepVersions,
  kitNeeds,
  parse,
  pinEdits,
  renameKitEdits,
  type KeptVersion,
} from "@genocode/core";
import { setKits } from "@genocode/stage";

const KEY = "genocode.creatures";

function load(): Record<string, string> {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "{}") as unknown;
    return stored && typeof stored === "object" ? (stored as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** The names of the saved creatures, sorted. */
export function savedNames(): string[] {
  return Object.keys(load()).sort((a, b) => a.localeCompare(b));
}

export function savedText(name: string): string | undefined {
  return load()[name];
}

/** Saves a creature under its name, replacing one saved under the same name. Throws when storage is full or blocked. */
export function saveCreature(name: string, text: string): void {
  const all = load();
  all[name] = text;
  localStorage.setItem(KEY, JSON.stringify(all));
  changes++;
  findKitsHere();
}

export function deleteCreature(name: string): void {
  const all = load();
  delete all[name];
  localStorage.setItem(KEY, JSON.stringify(all));
  changes++;
  findKitsHere();
}

/**
 * Lets creatures find the kits kept here (docs/LANGUAGE.md section 3.1): `use Sea` finds the kit
 * saved as Sea. Called again after every save, so creatures follow a changed kit.
 */
export function findKitsHere(): void {
  setKits(savedKits());
}

/** The kits kept here, by name, as `check` takes them. */
export function savedKits(): (name: string) => string | undefined {
  const kinds = new Map<string, string | undefined>();
  return (name) => {
    if (!kinds.has(name)) {
      const text = savedText(name);
      kinds.set(name, text !== undefined && parse(text).file.kind === "kit" ? text : undefined);
    }
    return kinds.get(name);
  };
}

/** What saving changes besides the file itself. */
export interface Saving {
  /** The text to save: with versions on its `use` lines, and a kit's old versions kept. */
  text: string;
  /** For a kit: the items kept as they were, because something here uses them. */
  kept: KeptVersion[];
  /** The files here that use them. */
  users: string[];
}

/**
 * Gets a file ready to save as `name` (docs/LANGUAGE.md section 3.1). Its `use` lines get the
 * version of each item it needs, so a later change to a kit can't change it. A kit saved over an
 * older one keeps the old code of every changed item that something here uses, and the change
 * becomes the item's next version. Files here that use the kit without naming versions (saved
 * before kits had them) get them now, from the older kit, and are saved again.
 */
export function prepareSave(name: string, text: string): Saving {
  let out = text;
  let kept: KeptVersion[] = [];
  const users = new Set<string>();
  const before = savedText(name);
  if (
    before !== undefined &&
    parse(before).file.kind === "kit" &&
    parse(text).file.kind === "kit"
  ) {
    const others = savedKits();
    const kits = (n: string) => (n === name ? before : others(n));
    // What each file here needs from the kit as it was, by item, by version.
    const needs = new Map<string, Map<string, number>>();
    for (const user of savedNames()) {
      if (user === name) continue;
      const userText = savedText(user)!;
      if (!userText.includes(name)) continue;
      const program = check(userText, { kits });
      for (const [kit, items] of kitNeeds(program)) {
        if (kit.name !== name || kit.from !== "library") continue;
        needs.set(user, items);
        const pinned = applyTextEdits(userText, pinEdits(program));
        if (pinned !== userText) saveCreature(user, pinned);
      }
    }
    const result = keepVersions(before, text, (item, version) => {
      let any = false;
      for (const [user, items] of needs) {
        if (items.get(item) === version) {
          users.add(user);
          any = true;
        }
      }
      return any;
    });
    out = applyTextEdits(text, result.edits);
    kept = result.kept;
    // Only the users of the kept items are worth naming.
    for (const user of [...users]) {
      const items = needs.get(user)!;
      if (!kept.some((k) => items.get(k.name) === k.kept)) users.delete(user);
    }
  }
  // Its own `use` lines name their versions, from the kits as they are now.
  const program = check(out, { kits: savedKits() });
  out = applyTextEdits(out, pinEdits(program));
  return { text: out, kept, users: [...users].sort() };
}

/** The files kept here that use the kit called `name`, by their `use` lines. */
export function kitUsers(name: string): string[] {
  const line = new RegExp(`^[ \\t]*use[ \\t]+${name}\\b`, "m");
  return savedNames().filter((n) => n !== name && line.test(savedText(n)!));
}

/**
 * Makes the files kept here that use the kit `from` use it as `to`: their `use` lines and their
 * variants' kit genes. Call it while `from` is still kept. Gives the files changed.
 */
export function renameKitUses(from: string, to: string): string[] {
  const kits = savedKits();
  const changed: string[] = [];
  for (const user of kitUsers(from)) {
    const text = savedText(user)!;
    const renamed = applyTextEdits(text, renameKitEdits(check(text, { kits }), from, to));
    if (renamed !== text) {
      saveCreature(user, renamed);
      changed.push(user);
    }
  }
  return changed;
}

/** Counts saves and deletes, so what's worked out from the files kept here knows when to redo it. */
let changes = 0;
const usersByVersion = new Map<string, { at: number; users: Map<string, string[]> }>();

/**
 * Who uses each version of each item of the kit `kit`, among the files kept here: by
 * `item version` (`fin 1`), the files' names.
 */
export function versionUsers(kit: string): Map<string, string[]> {
  const known = usersByVersion.get(kit);
  if (known?.at === changes) return known.users;
  const kits = savedKits();
  const users = new Map<string, string[]>();
  for (const user of kitUsers(kit)) {
    for (const [use, needs] of kitNeeds(check(savedText(user)!, { kits }))) {
      if (use.name !== kit || use.from !== "library") continue;
      for (const [item, version] of needs) {
        const key = `${item} ${version}`;
        users.set(key, [...(users.get(key) ?? []), user]);
      }
    }
  }
  usersByVersion.set(kit, { at: changes, users });
  return users;
}
