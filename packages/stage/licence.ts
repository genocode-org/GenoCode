// A Vite plugin for the sites that use the stage's video recorder (the app and the player).

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Plugin } from "vite";

/**
 * FFmpeg's licence, added to licenses.txt. The AAC encoder (used to make a recorded video's sound
 * play on phones) is FFmpeg built to WebAssembly, under the LGPL, and its licence sits in a folder
 * of its package that the licence list doesn't read.
 */
export function ffmpegLicence(): Plugin {
  const require = createRequire(import.meta.url);
  const name = "@mediabunny/aac-encoder";
  const main = require.resolve(name);
  const root = main.slice(0, main.indexOf(name) + name.length);
  const folder = join(root, "licenses", "ffmpeg");
  return {
    name: "ffmpeg-licence",
    apply: "build",
    // Vite writes licenses.txt after every plugin's generateBundle, so this adds to the written file.
    writeBundle(options) {
      const list = join(options.dir ?? "dist", "licenses.txt");
      if (!existsSync(list)) return;
      const text = ["LICENSE.md", "COPYING.LGPLv2.1"]
        .map((name) => readFileSync(join(folder, name), "utf8").trim())
        .join("\n\n");
      const head = "## FFmpeg (in @mediabunny/aac-encoder) (LGPL-2.1-or-later)";
      writeFileSync(list, `${readFileSync(list, "utf8").trimEnd()}\n\n${head}\n\n${text}\n`);
    },
  };
}
