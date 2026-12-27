import * as core from "@genocode/core";
import { describe, expect, it } from "vitest";
import { MUSIC_FIELDS, MUSIC_RANGES, silence, type MusicInputs } from "./inputs.js";

describe("music values", () => {
  it("are the same as the music input in @genocode/core", () => {
    expect(MUSIC_FIELDS).toEqual(core.MUSIC_FIELDS);
    expect(MUSIC_RANGES).toEqual(core.MUSIC_RANGES);
    const ours: core.MusicInputs = silence();
    const theirs: MusicInputs = core.silence();
    expect(ours).toEqual(theirs);
  });
});
