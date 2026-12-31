// The GenoCode language: lexer, parser, checker, formatter and interpreter
// (docs/LANGUAGE.md), and genetics: mutating, breeding and morphing genes.

/** The file extension for GenoCode files. */
export const FILE_EXTENSION = ".genie";

export type * from "./ast.js";
export { commandWords } from "./ast.js";
export { lex, KEYWORDS, type Token, type TokenKind, type LexResult } from "./lexer.js";
export { parse, type ParseResult } from "./parser.js";
export { check, type CheckResult, type NameReference, type Variant } from "./checker.js";
export { type CheckOptions, type KitUse } from "./kits.js";
export {
  applyTextEdits,
  keepVersions,
  kitNeeds,
  kitsFromBlocks,
  kitVersions,
  moveToKit,
  newerItems,
  pinEdits,
  removeVersionEdits,
  renameKitEdits,
  staleSettingEdits,
  updateEdits,
  withKitBlocks,
  type ItemVersionInfo,
  type KeptVersion,
  type KitsFromBlocks,
  type MovedToKit,
  type NewerItem,
} from "./versioning.js";
export {
  applyEdits,
  rename,
  symbolAt,
  type RenameResult,
  type SymbolUses,
  type TextEdit,
} from "./symbols.js";
export { patternOnBall, patternsOf } from "./wearing.js";
export { colourLiterals, writeColour, type ColourForm, type ColourLiteral } from "./swatches.js";
export { format, formatText, singleSpaced, type FormatResult } from "./format.js";
export {
  build,
  buildBackground,
  buildDance,
  buildPattern,
  patternFileText,
  DEFAULT_LIMITS,
  MUSIC_FIELDS,
  MUSIC_RANGES,
  musicRange,
  silence,
  type BackgroundResult,
  type PatternOptions,
  type PatternResult,
  type DanceResult,
  type DanceStyle,
  type Trigger,
  type TriggerKind,
  type BuildOptions,
  type BuildResult,
  type CreatureCamera,
  type Inputs,
  type LaidShape,
  type PathStep,
  type StrokePoint,
  type TurtleAt,
  type Limits,
  type MusicInputs,
} from "./interpreter.js";
export type { GeneInfo, GeneKind, GeneSection, HueArc } from "./genes.js";
export {
  breed,
  familySpread,
  geneDistance,
  geneEdits,
  geneLiteral,
  morph,
  mutate,
  valuesOf,
  addVariant,
  variantEdits,
  writeGenes,
  type GeneSet,
  type GeneSpread,
  type GeneticsOptions,
  type GeneValues,
  type MutateOptions,
} from "./genetics.js";
// Build mode's functions, which edit a creature as a list of steps. They aren't settled: any release
// may change them, also after 1.0. The same goes for `turtles` in a build made with `trace`.
export {
  branchSlid,
  dropGene,
  geneNameFor,
  layShape,
  makeGene,
  makePart,
  numberText,
  placeShape,
  press,
  removeStep,
  setGeneRange,
  setLook,
  setStepNumber,
  setStepValue,
  shapePlacement,
  stepLook,
  stepsOf,
  stepValues,
  turnsOf,
  usePart,
  wrapStep,
  type LookProperty,
  type LookValue,
  type Placement,
  type Placing,
  type Press,
  type PressSizes,
  type Step,
  type StepChange,
  type StepKind,
  type StepLook,
  type Steps,
  type StepValue,
  type Wrapper,
} from "./steps.js";
export { colourJumps, type ColourJump, type JumpOptions } from "./jumps.js";
export {
  completionsAt,
  constantHelp,
  EFFECT_HELP,
  FUNCTION_HELP,
  geneRange,
  helpAt,
  KEYWORD_HELP,
  KIT_WORD_HELP,
  SHUFFLE_HELP,
  CAMERA_HELP,
  MEMBER_HELP,
  type Completion,
  type CompletionKind,
  type Help,
} from "./help.js";
export { mulberry32 } from "./noise.js";
export * as pictures from "./picture.js";
export {
  BUILTIN_CONSTANTS,
  BUILTIN_FUNCTIONS,
  PICTURE_FUNCTIONS,
  isBuiltinName,
  isReservedName,
  type BuiltinFunction,
} from "./builtins.js";
export { hsv, rgb, hexColour, toRgb, mixColour, sampleGradient, NAMED_COLOURS } from "./colour.js";
export {
  formatValue,
  isBuiltinKind,
  typeOf,
  SHAPES,
  PATTERN_KINDS,
  SCHEMES,
  FINISHES,
  MIX_WAYS,
  NO_PATTERN,
  valuesEqual,
} from "./values.js";
export type {
  Colour,
  Gradient,
  FinishName,
  MixWayName,
  ListValue,
  Pattern,
  PatternKindName,
  PatternMix,
  PatternSource,
  Picture,
  SchemeName,
  ShapeName,
  TypeName,
  Value,
  Vec,
} from "./values.js";
export {
  formatDiagnostic,
  LineMap,
  type Diagnostic,
  type Position,
  type Severity,
  type Span,
} from "./source.js";
