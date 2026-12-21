# @genocode/render

[GenoCode](https://genocode.piorek.co.za) is a small language for making 3D creatures with code. A
creature is a short text file, such as `Flower.genie`, that tells a "turtle" where to walk and where
to lay balls, cubes, cones and other shapes. Numbers and colours marked as **genes** can be
changed, mutated and bred, so one file describes a whole family of creatures. A creature can have
**variants**, other versions of itself that it morphs into smoothly, and it can move with time and
with music.

![A flower creature and its two variants, Bud and Daisy](https://raw.githubusercontent.com/genocode-org/GenoCode/main/docs/readme/flower.png)

**This package draws creatures.** On a web page, `CreatureView` shows a creature in 3D, and the
viewer can drag it round and zoom in. Without a browser, `rasterize` draws it into a picture. Both
use the same camera and lights, so they look alike. It works with
[@genocode/core](https://www.npmjs.com/package/@genocode/core), which reads and builds the creature,
and draws with [three.js](https://threejs.org).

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

## The creature

Both examples below draw this flower. Save it as `Flower.genie`:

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

How the code works is explained in
[@genocode/core](https://www.npmjs.com/package/@genocode/core#a-first-creature) and the
[getting started guide](https://genocode.piorek.co.za/docs/).

## On a web page

A web page can't load npm packages by itself, so this example uses [Vite](https://vite.dev), which
gathers them for the browser. In a new folder, with `Flower.genie` in it:

```sh
npm init -y
npm install vite @genocode/core @genocode/render
```

Then add `index.html`, with a canvas to draw on:

```html
<!doctype html>
<html>
  <body>
    <canvas id="stage" style="width: 400px; height: 400px"></canvas>
    <script type="module" src="main.js"></script>
  </body>
</html>
```

And `main.js`:

```js
import { check, build, buildBackground } from "@genocode/core";
import { CreatureView } from "@genocode/render";
import code from "./Flower.genie?raw"; // ?raw: Vite gives the file's text

const flower = check(code);
const view = new CreatureView(document.querySelector("#stage"));
let framed = false; // whether the camera has framed the flower yet

function draw() {
  // Build the flower for this moment: the time is in seconds.
  const options = { inputs: { time: performance.now() / 1000 } };
  const built = build(flower, options);
  // The first time, the camera frames the flower. After that it stays where you drag it.
  view.setCreature(built.shapes, framed, built.focus, built.camera);
  view.setBackground(buildBackground(flower, options).fill);
  framed = true;
  requestAnimationFrame(draw);
}
draw();
```

Run `npx vite` and open the address it prints. The flower opens and closes; drag it to turn it
round, and scroll to zoom.

- The flower moves with time, so it's built again for every frame. A creature that doesn't move
  needs to be built only once, and shown again when its genes change.
- `setCreature(shapes, keepView, focus, camera)`: with `keepView` false, the camera frames the whole
  creature; with it true, the camera stays where the viewer left it. `focus` is the point the camera
  looks at, and `camera` where it stands, when the creature marks them (with `focuspoint` and
  `camera`).
- `setBackground(fill)` sets what's behind the creature: its own background, or the default dark
  blue when it has none.
- `viewFrom("top")` looks from one side (`"front"`, `"back"`, `"left"`, `"right"`, `"top"` or
  `"bottom"`), `resetView()` frames it again, and `lockCamera(true)` stops dragging, so the page
  scrolls instead.
- `dispose()` frees the canvas when the view is no longer needed. Browsers allow only a few 3D
  canvases on a page at once.

For many small pictures, such as a grid of a creature's children, use one `Thumbnails` for all of
them: `thumbnails.draw(canvas, shapes, background, focus, camera)` draws into an ordinary canvas.

## In Node, without a browser

`rasterize` draws a creature into pixels, with no browser and no graphics card. In a new folder,
with `Flower.genie` in it:

```sh
npm init -y
npm install @genocode/core @genocode/render pngjs
```

[pngjs](https://www.npmjs.com/package/pngjs) saves the pixels as a PNG file. This script,
`picture.mjs`, draws the flower:

```js
import { readFileSync, writeFileSync } from "node:fs";
import { check, build, buildBackground } from "@genocode/core";
import { rasterize } from "@genocode/render";
import { PNG } from "pngjs";

const flower = check(readFileSync("Flower.genie", "utf8"));
const built = build(flower);

// Draw it: the pixels come back as red, green, blue and alpha, 4 numbers a pixel.
const image = rasterize(built.shapes, {
  width: 400,
  height: 400,
  background: buildBackground(flower).fill, // the creature's own background, if it has one
  focus: built.focus, // where the camera looks, if the creature says
  camera: built.camera, // and where it stands
});

// Save the pixels as a PNG file.
const png = new PNG({ width: image.width, height: image.height });
png.data = Buffer.from(image.data);
writeFileSync("flower.png", PNG.sync.write(png));
```

`node picture.mjs` writes `flower.png`:

![The flower drawn by rasterize](https://raw.githubusercontent.com/genocode-org/GenoCode/main/docs/readme/rasterize.png)

`rasterize(shapes, options)` also takes `view: { yaw, pitch }` to see the creature from another
side (in degrees: `{ yaw: 90, pitch: 0 }` is from its right) and `supersample` for smoother edges
(2 unless you say). To draw a creature from the command line instead, use `genie render` from
[@genocode/cli](https://www.npmjs.com/package/@genocode/cli).

While the version is 0.x, any minor release may change these functions.

## License

MIT
