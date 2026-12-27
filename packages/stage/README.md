# @genocode/stage

Plays a creature's morph and dance in a web page. The web app (`packages/app`) and the phone player
(`packages/player`) both use it, so a creature morphs and dances the same in each.

- `DanceFloor` plays a dance: each frame, the dance style's moves run with the music of the moment,
  and the creature is built with the same music, so it moves to it as well.
- `Morpher` plays a morph: a loop through a creature's family, each variant blending into the next.
- `FrameBuilder` builds each frame in a worker while the page draws the last one, so playing stays
  smooth.
- `VideoRecorder` records the creature as a video with its music: tall, square or wide, up to five
  minutes, or a whole song from its start. While it records, the picture takes the video's shape.
  The video is MP4 where the browser can make it; `prepare` makes its sound AAC when it isn't,
  because many phones play no other sound in an MP4. `canRecord` says whether the browser can
  record at all. Sites that use it add `ffmpegLicence()` from `licence.ts` to their Vite plugins,
  so the AAC encoder's licence (FFmpeg, LGPL) goes in their `licenses.txt`.
- `buildCreature`, `checkText` and `familyOf` check `.genie` code, build a creature from it, and give
  its family of variants.

Use it from its sources: the app and the player point Vite at `src/`, because the build worker is
started from `src/build.worker.ts`.
