# @genocode/core

[GenoCode](https://genocode.piorek.co.za) is a small language for making 3D creatures with code. A
creature is a short text file, such as `Flower.genie`, that tells a "turtle" where to walk and where
to lay balls, cubes, cones and other shapes. Numbers and colours marked as **genes** can be
changed, mutated and bred, so one file describes a whole family of creatures. A creature can have
**variants**, other versions of itself that it morphs into smoothly, and it can move with time and
with music.

![A flower creature and its two variants, Bud and Daisy](https://raw.githubusercontent.com/genocode-org/GenoCode/main/docs/readme/flower.png)

**This package reads creature files and builds them.** It checks the code, runs the turtle and
gives you the list of shapes it lays, ready to draw. It also changes genes, mutates, breeds and
morphs creatures. It runs in the browser and in Node, and has no dependencies.

To see creatures without writing any JavaScript, try the
[GenoCode app](https://genocode.piorek.co.za/app/).

## The GenoCode packages

| Package                                                                | Use it to                                                                 |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| [@genocode/core](https://www.npmjs.com/package/@genocode/core)         | read, check and build creatures; change their genes, mutate, breed, morph |
| [@genocode/render](https://www.npmjs.com/package/@genocode/render)     | show creatures on a web page, or draw them into pictures                  |
| [@genocode/controls](https://www.npmjs.com/package/@genocode/controls) | add sliders for a creature's genes to a web page                          |
| [@genocode/music](https://www.npmjs.com/package/@genocode/music)       | turn music into numbers that creatures, or anything else, can move to     |
| [@genocode/cli](https://www.npmjs.com/package/@genocode/cli)           | check, draw, breed and morph creatures from a terminal                    |
| [@genocode/agent](https://www.npmjs.com/package/@genocode/agent)       | design creatures with Claude                                              |

## Install

```sh
npm install @genocode/core
```

## A first creature

Save this as `Flower.genie`:

```
creature Flower
// Eight petals round a yellow middle. The petals open and close slowly.

gene petal_length = 3 in 1.5..5 // how long each petal is
gene open = 60 in 10..85 // how far the petals lean out
gene petal = hsv(320, 0.7, 1) in hsv(260, 0.3, 0.6)..hsv(360, 1, 1) // the petals' colour

turn up 50 // face up and a little towards you: the turtle starts facing you

colour hsv(50, 0.9, 1)
lay // the middle: a yellow ball

colour petal
for i from 0 to 7 {
  branch {
    roll right i * 45
    turn down open + 8 * wave(time / 4)
    forward petal_length / 2
    // a ball squashed into a petal
    lay { grow (0.8, 0.15, petal_length) }
  }
}

// Short petals, almost closed.
variant Bud {
  petal_length = 2
  open = 20
  petal = hsv(340, 0.5, 0.8)
}

// Long, pale petals lying nearly flat.
variant Daisy {
  petal_length = 4.5
  open = 80
  petal = hsv(280, 0.35, 1)
}
```

- The `gene` lines are the creature's genes: a starting value, and the range it may change in.
- The turtle starts in the middle, facing you. `turn`, `roll` and `forward` move it, and `lay`
  puts a shape where it is (a ball, unless you choose another). `branch { }` remembers where the
  turtle was and goes back there at the end, so every petal starts from the middle.
- `time` is the seconds since the creature appeared, so the petals open and close by themselves.
- Each `variant` gives some genes other values: a bud and a daisy.

Then this Node script, `flower.mjs`, reads the flower, checks it and builds it:

```js
import { readFileSync } from "node:fs";
import { check, build, formatValue } from "@genocode/core";

// Read the creature and check it: any mistakes are listed with their line.
const code = readFileSync("Flower.genie", "utf8");
const flower = check(code);
for (const problem of flower.diagnostics) {
  const { line } = flower.lines.position(problem.span.start);
  console.log(`line ${line}: ${problem.severity}: ${problem.message}`);
}
if (!flower.ok) process.exit(1);

// Its genes, with the values written in the code.
for (const gene of flower.genes) {
  console.log(`gene ${gene.name} = ${formatValue(gene.value)}`);
}

// Build it: run the turtle and collect the shapes it lays.
const built = build(flower);
console.log(`${built.shapes.length} shapes`);
for (const shape of built.shapes.slice(0, 3)) {
  const [x, y, z] = shape.matrix.slice(12, 15).map((n) => Math.round(n * 10) / 10); // its middle
  console.log(`a ${shape.shape} at (${x}, ${y}, ${z}), ${formatValue(shape.colour)}`);
}
```

`node flower.mjs` prints:

```
gene petal_length = 3
gene open = 60
gene petal = hsv(320, 0.7, 1, 1)
9 shapes
a ball at (0, 0, 0), hsv(50, 0.9, 1, 1)
a ball at (0, -0.3, 1.5), hsv(320, 0.7, 1, 1)
a ball at (0.9, 0, 1.2), hsv(320, 0.7, 1, 1)
```

Each shape has a `shape` (`ball`, `cube`, `cone`, `tube`, `ring`, `donut` or `stroke`), a
`matrix` that places, turns and sizes it (4×4, column by column), a `colour` and a few more
settings for how it looks. To draw the shapes, give them to
[@genocode/render](https://www.npmjs.com/package/@genocode/render).

## Genes, variants, mutating, breeding and morphing

Gene values are kept in a `Map` from the gene's name to its value. This script, `family.mjs`,
builds the flower with other genes and makes new flowers from it:

```js
import { readFileSync } from "node:fs";
import { check, build, valuesOf, mutate, breed, morph, formatValue } from "@genocode/core";

const flower = check(readFileSync("Flower.genie", "utf8"));
// Where a shape's middle is, rounded.
const middle = (shape) =>
  shape.matrix
    .slice(12, 15)
    .map((n) => Math.round(n * 10) / 10)
    .join(", ");
const show = (title, genes) =>
  console.log(
    `${title}: ${[...genes].map(([name, v]) => `${name} = ${formatValue(v)}`).join(", ")}`,
  );

// The flower as written, and its variants. Each is a Map of gene values.
const flowerGenes = valuesOf(flower.genes);
const [bud, daisy] = flower.variants.map((v) => valuesOf(flower.genes, v.values));
show("Flower", flowerGenes);
show("Bud", bud);

// Build it with other gene values: genes left out keep the values in the code.
const longer = build(flower, { genes: new Map([["petal_length", 4.5]]) });
console.log(`the first petal's middle: (${middle(build(flower).shapes[1])})`);
console.log(`with longer petals: (${middle(longer.shapes[1])})`);

// A mutant: a copy of the genes with a few of them changed by chance.
show("Mutant", mutate(flower.genes, flowerGenes, { strength: 0.5, random: Math.random }));

// A child of two: each gene comes from one parent or lies between them.
const mother = { genes: flower.genes, values: bud };
const father = { genes: flower.genes, values: daisy };
show("Child", breed(mother, father, { random: Math.random }));

// Morphing: 0 is the first, 1 the second, 0.5 halfway between them.
show("Halfway", morph(mother, father, 0.5).values);

// The time in seconds: the petals open and close as time goes by.
const later = build(flower, { inputs: { time: 1 } });
console.log(`after 1 second: (${middle(later.shapes[1])})`);
```

`node family.mjs` prints something like this. The mutant and the child come out differently every
time:

```
Flower: petal_length = 3, open = 60, petal = hsv(320, 0.7, 1, 1)
Bud: petal_length = 2, open = 20, petal = hsv(340, 0.5, 0.8, 1)
the first petal's middle: (0, -0.3, 1.5)
with longer petals: (0, -0.4, 2.2)
Mutant: petal_length = 1.62213, open = 24.3097, petal = hsv(320, 0.7, 1, 1)
Child: petal_length = 2.24321, open = 20.1374, petal = hsv(308.756, 0.421889, 0.904148, 1)
Halfway: petal_length = 3.25, open = 50, petal = hsv(310, 0.425, 0.9, 1)
after 1 second: (0, -0.5, 1.4)
```

- `mutate(genes, values, { strength, random })`: each gene may change, by chance, about four of
  them each time but never more than half on average. `strength` from 0 to 1 says how far they
  move. With only three genes, as here, a mutant now and then comes out the same as its parent.
- `breed(a, b, { random })`: each gene of the child comes from one parent or lies between them.
- `morph(a, b, t)` gives the genes `t` of the way from `a` to `b`. Going from the creature to each
  variant in turn and back makes an endless, smooth loop.
- For the same mutants every time, give a seeded random instead of `Math.random`: `mulberry32(42)`.

## Time and music

`build(creature, { inputs })` takes the moment to build:

- `time`: seconds since the creature appeared.
- `beat`: 0 on each beat of the music, rising towards 1 just before the next.
- `music`: how loud the bass is, when drums hit, the mood and more, each a number, as listed in
  [@genocode/music](https://www.npmjs.com/package/@genocode/music), which works them out from a
  song or the microphone.

Leave any of them out and it counts as 0.

## Learn the language

- [Getting started](https://genocode.piorek.co.za/docs/): a first creature, genes, parts and
  variants, step by step.
- [The language](https://genocode.piorek.co.za/docs/language.html): the full definition.
- [The reference](https://genocode.piorek.co.za/docs/reference.html): every command, function and
  value, each with an example and a picture.

The package ships the language definition and GenoCode's starter creatures, dance styles and
patterns, for tools that need them: `@genocode/core/LANGUAGE.md`,
`@genocode/core/creatures/Medusa.genie`, `@genocode/core/dances/…` and
`@genocode/core/patterns/…`. In Node, `import.meta.resolve("@genocode/core/LANGUAGE.md")` finds
the file.

## The main functions

| Function                                       | What it does                                                                               |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `check(code, { kits })`                        | reads and checks a file; `ok`, `diagnostics`, `genes`, `variants` and more                 |
| `build(creature, { genes, inputs })`           | runs the turtle: `shapes`, and the `focus` and `camera` it marks                           |
| `buildBackground(creature, { genes, inputs })` | the creature's own background, if it has one: a colour, gradient or pattern                |
| `valuesOf(genes, values)`                      | every gene's value: those in `values`, and the code's for the rest                         |
| `mutate`, `breed`, `morph`                     | new gene values, as above                                                                  |
| `formatText(code)`                             | the code in the standard layout, as `text`                                                 |
| `formatValue(value)`                           | a value as GenoCode writes it, such as `hsv(320, 0.7, 1, 1)`                               |
| `helpAt`, `completionsAt`, `rename`            | help on hover, completion and renaming, for code editors                                   |
| `colourJumps(creature)`                        | colours that would jump instead of blending while the creature morphs through its variants |

A creature that uses a kit (a file of shared parts) finds it through `check(code, { kits })`, where
`kits` is a function from a kit's name to its text.

While the version is 0.x, any minor release may change these functions.

The functions the app's Build mode uses to edit a creature step by step (`stepsOf`, `press`,
`layShape` and the others in `steps.ts`) aren't settled yet: any release may change them, also after
1.0.

## License

MIT
