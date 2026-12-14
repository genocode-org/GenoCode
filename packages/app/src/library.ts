// The user's own creatures, kept in the browser's storage until there's somewhere better to keep them.
// Their kits are kept the same way, and are where creatures find the kits they use.

import { parse } from "@genocode/core";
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
  findKitsHere();
}

export function deleteCreature(name: string): void {
  const all = load();
  delete all[name];
  localStorage.setItem(KEY, JSON.stringify(all));
  findKitsHere();
}

/**
 * Lets creatures find the kits kept here (docs/LANGUAGE.md section 3.1): `use Sea` finds the kit
 * saved as Sea. Called again after every save, so creatures follow a changed kit.
 */
export function findKitsHere(): void {
  const kinds = new Map<string, string | undefined>();
  setKits((name) => {
    if (!kinds.has(name)) {
      const text = savedText(name);
      kinds.set(name, text !== undefined && parse(text).file.kind === "kit" ? text : undefined);
    }
    return kinds.get(name);
  });
}

/** The files kept here that use the kit called `name`, by their `use` lines. */
export function kitUsers(name: string): string[] {
  const line = new RegExp(`^[ \\t]*use[ \\t]+${name}\\b`, "m");
  return savedNames().filter((n) => n !== name && line.test(savedText(n)!));
}
