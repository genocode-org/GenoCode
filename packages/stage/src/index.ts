// The stage: what plays a creature's morph and dance in a web page, and records it as a video,
// shared by the app and the player. Use it from its sources (the app and the player point Vite at
// src/), because the build worker is started from build.worker.ts.

export { FrameBuilder, type Built } from "./builder.js";
export {
  breedable,
  buildCreature,
  checkText,
  familyOf,
  fromProgram,
  kitSheet,
  kitTexts,
  setKits,
  type Creature,
} from "./creature.js";
export { DanceFloor, type DanceFrame } from "./dance.js";
export { drawFieldsInWorkers } from "./fields.js";
export { loopOrder, Morpher, morphAt, shuffledOrder, type MorphFrame } from "./morph.js";
export { songLook } from "./songlook.js";
export {
  canRecord,
  LONGEST,
  VideoRecorder,
  type RecordOptions,
  type Video,
  type VideoShape,
} from "./recorder.js";
