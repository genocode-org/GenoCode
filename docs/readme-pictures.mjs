// Draws the pictures in the READMEs of core, render and controls (docs/readme/), from the flower in
// packages/core/README.md:
//
// - flower.png: the flower and its variants Bud and Daisy, side by side
// - rasterize.png: what render's Node example saves, drawn the same way
//
// controls.png is a screenshot of controls' example page, taken in a browser: draw it again by
// hand when that page or the flower changes.
//
// docs/readme/pictures.json keeps a fingerprint of the flower, so the docs tests can tell when it
// changed but the pictures weren't drawn again.
//
//   npm run build && node docs/readme-pictures.mjs

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { png } from "./png.mjs";

const root = new URL("../", import.meta.url);
const core = await import(new URL("packages/core/dist/index.js", root).href);
const { rasterize } = await import(new URL("packages/render/dist/index.js", root).href);

const readme = readFileSync(new URL("packages/core/README.md", root), "utf8");
const code = readme.match(/^```\n(creature Flower\n[\s\S]*?)^```$/m)?.[1];
if (!code) throw new Error("packages/core/README.md has no Flower");
const flower = core.check(code);
if (!flower.ok) throw new Error("the README's Flower has errors");

const out = new URL("docs/readme/", root);
mkdirSync(out, { recursive: true });

/** The flower with some genes set, drawn as the READMEs' examples draw it. */
function draw(genes, size) {
  const built = core.build(flower, { genes });
  return rasterize(built.shapes, {
    width: size,
    height: size,
    background: core.buildBackground(flower, { genes }).fill,
    focus: built.focus,
    camera: built.camera,
  });
}

// The flower and its variants in a row, with a gap between them.
const SIZE = 320;
const GAP = 6;
const members = [new Map(), ...flower.variants.map((v) => v.values)];
const width = SIZE * members.length + GAP * (members.length - 1);
const row = new Uint8ClampedArray(width * SIZE * 4);
members.forEach((genes, k) => {
  const image = draw(genes, SIZE);
  for (let y = 0; y < SIZE; y++) {
    row.set(
      image.data.subarray(y * SIZE * 4, (y + 1) * SIZE * 4),
      (y * width + k * (SIZE + GAP)) * 4,
    );
  }
});
writeFileSync(new URL("flower.png", out), png(width, SIZE, row));

const single = draw(new Map(), 400);
writeFileSync(new URL("rasterize.png", out), png(single.width, single.height, single.data));
const flowerPrint = createHash("sha256").update(code).digest("hex").slice(0, 16);
writeFileSync(
  new URL("pictures.json", out),
  `${JSON.stringify({ flower: flowerPrint }, null, 2)}\n`,
);
console.log("docs/readme: flower.png, rasterize.png, pictures.json");
