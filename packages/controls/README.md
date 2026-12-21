# @genocode/controls

[GenoCode](https://genocode.piorek.co.za) is a small language for making 3D creatures with code. A
creature is a short text file, such as `Flower.genie`, that tells a "turtle" where to walk and where
to lay balls, cubes, cones and other shapes. Numbers and colours marked as **genes** can be
changed, mutated and bred, so one file describes a whole family of creatures. A creature can have
**variants**, other versions of itself that it morphs into smoothly, and it can move with time and
with music.

**This package puts a creature's genes on a web page as controls**, so people can change the
creature without touching its code: a slider for a number, a colour picker for a colour, a
checkbox for yes or no, and a menu for a choice. It also makes sliders for the time, the beat and
the music, to try how a creature moves before there's any music. The
[GenoCode app](https://genocode.piorek.co.za/app/) uses the same controls.

![A flower beside sliders for its petal length and openness and a picker for its colour](https://raw.githubusercontent.com/genocode-org/GenoCode/main/docs/readme/controls.png)

## The GenoCode packages

| Package                                                                | Use it to                                                                 |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| [@genocode/core](https://www.npmjs.com/package/@genocode/core)         | read, check and build creatures; change their genes, mutate, breed, morph |
| [@genocode/render](https://www.npmjs.com/package/@genocode/render)     | show creatures on a web page, or draw them into pictures                  |
| [@genocode/controls](https://www.npmjs.com/package/@genocode/controls) | add sliders for a creature's genes to a web page                          |
| [@genocode/music](https://www.npmjs.com/package/@genocode/music)       | turn music into numbers that creatures, or anything else, can move to     |
| [@genocode/cli](https://www.npmjs.com/package/@genocode/cli)           | check, draw, breed and morph creatures from a terminal                    |
| [@genocode/agent](https://www.npmjs.com/package/@genocode/agent)       | design creatures with Claude                                              |

## A page with a flower and its genes

This page shows a flower with a control for each of its genes, as in the picture above. A web
page can't load npm packages by itself, so the example uses [Vite](https://vite.dev), which
gathers them for the browser. In a new folder:

```sh
npm init -y
npm install vite @genocode/core @genocode/render @genocode/controls
```

Save the flower as `Flower.genie`. Its three `gene` lines are what the controls change:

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

Then `index.html`, with a canvas for the flower, a place for the gene controls, and a folded
section for the time and music sliders:

```html
<!doctype html>
<html>
  <head>
    <style>
      body {
        display: flex;
        gap: 24px;
        font-family: sans-serif;
      }
      label {
        display: block;
        margin: 8px 0;
      }
    </style>
  </head>
  <body>
    <canvas id="stage" style="width: 400px; height: 400px"></canvas>
    <div>
      <div id="genes"></div>
      <details>
        <summary>Time and music</summary>
        <div id="inputs"></div>
      </details>
    </div>
    <script type="module" src="main.js"></script>
  </body>
</html>
```

And `main.js`:

```js
import { check, build, buildBackground, valuesOf } from "@genocode/core";
import { CreatureView } from "@genocode/render";
import { geneControl, InputControls } from "@genocode/controls";
import code from "./Flower.genie?raw"; // ?raw: Vite gives the file's text

const flower = check(code);
const view = new CreatureView(document.querySelector("#stage"));
const genes = valuesOf(flower.genes); // each gene's value now, by name
let framed = false; // whether the camera has framed the flower yet

// A control for each gene, with its name: moving it changes the gene's value.
for (const gene of flower.genes) {
  const control = geneControl(gene, genes.get(gene.fullName), {
    input: (g, value) => genes.set(g.fullName, value), // while it moves
    change: (g, value) => genes.set(g.fullName, value), // when it's let go
  });
  if (!control) continue; // a few genes have no control
  const label = document.createElement("label");
  label.append(gene.name, " ", control);
  document.querySelector("#genes").append(label);
}

// Sliders for the time, the beat and the music values, to try them without music.
const inputs = new InputControls(document.querySelector("#inputs"), () => {});

function draw() {
  // Build the flower with the genes and inputs as the controls set them.
  const options = { genes, inputs: inputs.now() };
  const built = build(flower, options);
  // The first time, the camera frames the flower. After that it stays where you drag it.
  view.setCreature(built.shapes, framed, built.focus, built.camera);
  view.setBackground(buildBackground(flower, options).fill);
  framed = true;
  requestAnimationFrame(draw);
}
draw();
```

Run `npx vite` and open the address it prints. Move a slider and the flower changes at once.

## How they work

`geneControl(gene, value, { input, change })` makes the control for one gene of
`check(code).genes`, starting at `value`:

- `input(gene, value)` is called while the control moves, as while a slider is dragged.
- `change(gene, value)` is called when it settles, as when the slider is let go. The GenoCode app
  writes the new value into the code then.
- It returns nothing for the few genes that can't be set by hand (the automatic `seed`).

`new InputControls(element, onChange)` puts sliders for `time`, `beat` and every `music` value into
`element`. `inputs.now()` gives them, ready for `build(creature, { inputs })`. Time runs by itself
until its slider is moved or its box is unticked. `onChange` is called when a slider moves, which
matters for a page that draws only when something changes. To drive a creature with real music,
use [@genocode/music](https://www.npmjs.com/package/@genocode/music) instead.

The controls are plain page elements, so they fit into any page or framework, and your page styles
them. The time and music rows have the classes `inputs`, `input-row` and `input-value`; a vector
gene's three sliders sit in a `vector-control`.

While the version is 0.x, any minor release may change these functions.

## License

MIT
