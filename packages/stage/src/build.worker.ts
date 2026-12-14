// Builds creatures away from the page, so a dance or a morph works out the next frame while the
// page draws this one. The program comes as its text and is checked here once.

import type { BuildOptions, BuildResult, Value } from "@genocode/core";
import { buildCreature, checkText, setKits } from "./creature.js";

export interface BuildRequest {
  id: number;
  text: string;
  values: [string, Value][];
  inputs: BuildOptions["inputs"];
  /** The kit files the creature uses, by name (see `kitTexts`). */
  kits: Record<string, string>;
}

export interface BuildReply {
  id: number;
  built: BuildResult;
  background: Value | undefined;
}

let lastKits = "{}";

self.onmessage = (e: MessageEvent<BuildRequest>) => {
  const { id, text, values, inputs, kits } = e.data;
  const kitsKey = JSON.stringify(kits);
  if (kitsKey !== lastKits) {
    lastKits = kitsKey;
    setKits((name) => kits[name]);
  }
  const { built, background } = buildCreature(
    { program: checkText(text), values: new Map(values) },
    inputs,
  );
  postMessage({ id, built, background } satisfies BuildReply);
};
