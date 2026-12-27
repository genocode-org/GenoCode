<p align="center"><img src="branding/logo-lockup.svg" alt="GenoCode" width="480"></p>

# GenoCode

Code, breed and share creatures that dance to music.

GenoCode is a small language for describing creatures. A program drives a 3D turtle that lays down
simple shapes, and the values marked as **genes** can be mutated, bred and morphed, so every
program describes a whole family of related creatures. Creatures can react to music, so how they
dance is part of their genes too.

You can write creatures as code or build them by dragging blocks onto a canvas, with the code
written for you. Creature files use the `.genie` extension.

```
creature Flower

gene rings = 3 in 1..6 step 1 // how many rings of petals
gene shrink = 0.7 in 0.4..0.95 // each ring's size compared with the ring outside it
gene twist = 29 in 0..180 // how far each ring turns from the last
```

**Status:** released and in active development. The web app works: write, view, breed, morph
and dance creatures, as code or as blocks, make them react to music, record and share videos of
them, and send them to the community gallery.

New to GenoCode? Start with [Getting started](https://genocode.piorek.co.za/docs/). The
language is defined in [the language reference](https://genocode.piorek.co.za/docs/language.html).

## Repository layout

| Folder               | Contents                                                                                 |
| -------------------- | ---------------------------------------------------------------------------------------- |
| `packages/core`      | the language: parser, checker, formatter, interpreter and genetics                       |
| `packages/render`    | draws creatures, textures and backgrounds (three.js)                                     |
| `packages/music`     | turns music into the inputs creatures react to                                           |
| `packages/dance`     | the dance effects: morph, zoom, spin, turn, reverse and flat                             |
| `packages/blocks`    | the block editor                                                                         |
| `packages/controls`  | gene, time and music controls for trying creatures in a web page                         |
| `packages/community` | sharing creatures with the community gallery: the share format, the relay and the checks |
| `packages/stage`     | plays and records a creature's morph and dance (used by the app and the phone player)    |
| `packages/app`       | the web app                                                                              |
| `packages/player`    | the phone player: creatures morph and dance to music, nothing else                       |
| `creatures`          | the starter library of `.genie` creatures                                                |
| `community`          | creatures shared by people who use GenoCode, shown in the community gallery              |
| `dances`             | the starter dance styles                                                                 |
| `patterns`           | the starter texture and background recipes                                               |
| `docs`               | documentation                                                                            |
| `branding`           | the logo and the icon for `.genie` files                                                 |

## Development

You need Node.js 22 or later (see `.nvmrc`).

```
npm install
npm run build     # compile all packages
npm test          # run the tests
npm run check     # build, type-check, test and check formatting, as CI does
```

**Write creatures in the browser:** `npm run dev`, then open the address it prints. Pick a creature
from the creature menu at the top or the **Library**, start a new one from the **File** menu, or
open or drop any `.genie` file. In Chromium-based
browsers, a file opened from disk is watched too, so you can edit it in any editor and see the
changes (until you edit it in the app). **Save in this browser** keeps a creature in the
browser, and **Download .genie…** writes it as a file.

The creature fills the window. The seven modes sit in a rail on the left (tabs along the bottom on a
phone), each mode's tools float in a bar under the creature, and on a phone a sheet slides up with
the genes, the code and the blocks:

- **View** shows the creature beside its code (**Code** in the rail shows and hides it), rebuilt as
  you type. The editor colours the code, marks problems, completes names and explains whatever you
  point at. **Blocks** or **Both** shows the code as blocks too, kept in step with it, to build
  creatures by dragging. Each gene has a slider, colour picker or menu in the **Genes** panel;
  creatures that react to time or music get sliders for those under **Try inputs**. Lock a gene
  (🔓) to keep it fixed while breeding. **Picture** saves the view as a PNG.
- **Build** makes a creature by hand: steer the turtle with a pad of buttons or the arrow keys, lay
  shapes, and drag handles to stretch, turn and slide them. Steps can be made a branch, mirrored,
  repeated or named as a part, and any number can be switched to a gene. The code is written as
  you go.
- **Breed** shows a grid of variations. Click creatures to choose them as parents, then **Mutate**
  or **Breed**; **Back** returns to the previous generation, and double-clicking one opens it.
  **Add as variant** puts the creature you picked into the open creature as a new variant.
- **Morph** blends the creature through its variants, or the creatures chosen in the grid, in a
  loop.
- **Dance** moves the creature to music (files, a folder of songs played one after another, a web
  address, the microphone or another browser tab), by a dance style. Its bar has the music and the
  style; `[` and `]` step through the creatures, `,` and `.` through the songs of a folder, and the
  number keys through the styles. For a song file,
  the app looks up the song's timed words on [lrclib.net](https://lrclib.net), a free library of
  song words, so creatures can follow the singing (`music.words` and `music.chorus`). Only the
  song's artist, title and length are sent; **Follow the singing** in the Music menu turns it off.
- **Video**, in Morph and Dance, records the creature with its music as a video to save or share:
  tall (Shorts, TikTok, Reels), square or wide, up to five minutes, or the whole song from the
  start. It's made in the browser: MP4 where the browser can, otherwise WebM.
- **Patterns** designs texture and background recipes, with variations to breed, and exports
  them as code, background files or pictures.
- **Library** has everything saved in this browser, your kits, the starter creatures, the
  community's creatures, and the starter backgrounds, patterns and dance styles. Clicking a dance
  style dances the creature to it; **Make it its own** writes it into the creature.

**Kits** hold parts, patterns and genes that many creatures share: a creature takes one with a line
such as `use Sea`. **File › New kit** starts one, and **File › Put a part in a kit…** moves one of
the open creature's parts into a kit. Saving a creature notes the version of each kit part it uses,
so a later change to the kit doesn't change it until you update it.

**File › Share with the community…** sends the open creature to be added to the community gallery
(see [community](community/README.md)).

In View, Morph and Dance, the buttons at the top right of the creature turn the picture to look from
each side and (or the F key) show it full screen. **File › Keyboard shortcuts** lists the keys.

In View, the path button draws the turtle's path over the creature: an arrow for each `forward`,
`back` and `move`, and a dashed line where a `branch` jumps back to where it started. The
creature fades so the path shows through. Pointing at an arrow lights up the line of code that made
it, along with every other step from that line; clicking it puts the cursor there. With the cursor
on a line of code, that line's steps light up too.

**Help** in the app opens the documentation: the getting-started guide and the language reference,
made from `docs/` when the app is built. `npm run build` puts the whole website in
`packages/app/dist`; the Site workflow publishes it on GitHub Pages when a push to main changes
something the website is built from (see [packages/app](packages/app/README.md)).

See [CONTRIBUTING.md](CONTRIBUTING.md) for more.

## Research paper

The language, its genetics and how music drives the dance are described in a research paper:

Piorek, J. _GenoCode: A Language for Evolvable Creatures_. Preprint, Zenodo, 2026.
[doi:10.5281/zenodo.24413752](https://doi.org/10.5281/zenodo.24413752)

## Related repositories

`core`, `render`, `controls` and `music` are published to npm as
[`@genocode/core`](https://www.npmjs.com/package/@genocode/core),
[`@genocode/render`](https://www.npmjs.com/package/@genocode/render),
[`@genocode/controls`](https://www.npmjs.com/package/@genocode/controls) and
[`@genocode/music`](https://www.npmjs.com/package/@genocode/music), so tools can live in
repositories of their own:

| Repository                                                         | Contents                                                                                   |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| [GenoCode-cli](https://github.com/genocode-org/GenoCode-cli)       | `genie`, the command line: check, format, render, mutate, breed and morph creatures        |
| [GenoCode-vscode](https://github.com/genocode-org/GenoCode-vscode) | the VS Code extension and language server                                                  |
| [GenoCode-agent](https://github.com/genocode-org/GenoCode-agent)   | Claude designs creatures from a description, or teaches you to write them                  |
| [GenoCode-sample](https://github.com/genocode-org/GenoCode-sample) | a small React site, and an article page, showing how to put creatures in your own web page |

A version tag (such as `v0.2.0`) publishes `core`, `render`, `controls` and `music` to npm: each one
whose version isn't on npm yet.

## Credits and license

GenoCode is inspired by DancerDNA (1999) and other work in evolutionary art; see
[CREDITS.md](CREDITS.md). Released under the [MIT License](LICENSE).
