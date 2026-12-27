import { beforeEach, describe, expect, it } from "vitest";

// The library keeps files in the browser's storage: here, in a map.
const stored = new Map<string, string>();
globalThis.localStorage = {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, v),
  removeItem: (k: string) => void stored.delete(k),
  clear: () => stored.clear(),
  key: () => null,
  get length() {
    return stored.size;
  },
} as Storage;

const { prepareSave, saveCreature, savedText } = await import("./library.js");

const KIT = `kit Legs

part leg(n) {
  gene reach = 0.6 in 0.2..2
  repeat n {
    forward reach
    lay { grow (0.2, 0.2, reach) }
  }
}
`;
const CHANGED = KIT.replace("forward reach", "forward reach\n    pitch 25");
const CREATURE = `creature Walker

use Legs leg 1

leg(3)
`;

describe("saving a kit from its tab", () => {
  beforeEach(() => {
    stored.clear();
    saveCreature("Legs", KIT);
  });

  it("keeps the version the open creature uses, even when the creature isn't saved", () => {
    const saving = prepareSave("Legs", CHANGED, { name: "Walker", text: CREATURE });
    expect(saving.text).toContain("version 2");
    expect(saving.kept.map((k) => k.name)).toEqual(["leg"]);
    expect(saving.users).toEqual(["Walker"]);
    expect(savedText("Walker")).toBeUndefined();
  });

  it("gives the open creature its versions when its use line names none", () => {
    const saving = prepareSave("Legs", CHANGED, {
      name: "Walker",
      text: CREATURE.replace("use Legs leg 1", "use Legs"),
    });
    expect(saving.openText).toContain("use Legs leg 1");
    expect(saving.kept.map((k) => k.name)).toEqual(["leg"]);
  });

  it("changes the kit in place when nothing uses it", () => {
    const saving = prepareSave("Legs", CHANGED);
    expect(saving.kept).toEqual([]);
    expect(saving.text).toBe(CHANGED);
  });
});
