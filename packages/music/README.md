# @genocode/music

Turns music into numbers you can use: how loud the bass, middle and highs are, when drums hit, the
beat and tempo, the mood, the notes, and where the song is going. Use them for visualizers, lights,
games, video effects or anything else that should move with music.

It was made for [GenoCode](https://github.com/genocode-org/GenoCode) creatures, which read these
values as `beat` and `music.*`, but it doesn't need GenoCode: it has no dependencies.

```sh
npm install @genocode/music
```

## In a web page

`MusicPlayer` plays a song file, an address, the microphone or another browser tab, and analyses
it as it plays. Ask it for the values whenever you draw a frame. This page has a ball that moves
with the music, and two buttons to start it:

```html
<div id="ball" style="width: 100px; height: 100px; border-radius: 50%"></div>
<button id="play">Play song.mp3</button>
<button id="mic">Use the microphone</button>
<script type="module" src="main.js"></script>
```

And `main.js`:

```js
import { MusicPlayer } from "@genocode/music";

const player = new MusicPlayer();
const ball = document.querySelector("#ball");

// Browsers only play sound after a click, so the music starts from the buttons.
document.querySelector("#play").onclick = () => player.playUrl("song.mp3");
document.querySelector("#mic").onclick = () => player.listen();

function draw() {
  const { beat, music } = player.inputs();
  ball.style.scale = 1 + music.bass; // bigger with the bass
  ball.style.rotate = `${beat * 90}deg`; // a quarter turn every beat
  ball.style.background = `hsl(${music.note} 80% ${30 + 40 * music.hit}%)`; // the note's colour, flashing on hits
  requestAnimationFrame(draw);
}
draw();
```

- `playFile(file)` plays a `File` (from `<input type="file">` or a drop), `playUrl(url)` an
  address, `listen()` the microphone and `listenToTab()` another tab the user picks.
- `togglePause()`, `stop()`, `paused`, `active` and `live` (microphone or tab) control and describe
  it; `loop` (on at first) makes a song start again at its end, `onSongEnd` is called when one
  ends without looping, and `onEnd` when the music stops by itself (as when the user stops sharing
  a tab).
- `tempo` is the beats a minute, once a beat has been found; `position` is `{ at, length }` in
  seconds for a song file.
- `player.audio` is the `<audio>` element it plays through, if you want its volume or controls.
- When nothing is playing, every value is 0. While it's paused, every value is 0 but `position`,
  which stays where the song stopped.
- The player listens through a small audio worklet that it makes as a `blob:` address. If your page
  has a Content Security Policy, its `script-src` must allow `blob:`, or the player can't start.
- If the player can't start, the music, the microphone or the shared tab is stopped again, so the
  browser doesn't go on showing it as in use.

## Without a browser

`MusicAnalyser` does the analysis on samples you give it, so it also runs in Node, a worker, or
anywhere you have the sound as numbers: to work out a song's values ahead of time for a video, say.

The samples are numbers from −1 to 1, for the left and the right channel. A number beyond them
counts as −1 or 1, and one that isn't a number (NaN) as 0, so a damaged stretch of sound can't spoil
the values after it. The sample rate can be from 8,000 to 384,000 a second.

This package doesn't read sound files, so first turn the song into plain samples, for example with
[FFmpeg](https://ffmpeg.org):

```sh
ffmpeg -i song.mp3 -f f32le -ac 2 -ar 44100 song.raw
```

That writes the samples as 32-bit numbers, left and right in turn, 44,100 a second. This Node
script reads them, gives them to the analyser a video frame at a time, and prints the values every
second:

```js
import { readFileSync } from "node:fs";
import { MusicAnalyser } from "@genocode/music";

const RATE = 44100; // samples a second, as in the ffmpeg command
const FPS = 30; // frames a second of the video you're making

// Split the file's samples into a left and a right channel.
const bytes = readFileSync("song.raw");
const both = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
const count = both.length / 2;
const left = new Float32Array(count);
const right = new Float32Array(count);
for (let i = 0; i < count; i++) {
  left[i] = both[2 * i];
  right[i] = both[2 * i + 1];
}

const analyser = new MusicAnalyser(RATE);
for (let frame = 0; ((frame + 1) * RATE) / FPS <= count; frame++) {
  // This frame's samples. A mono song can leave out the right channel.
  const from = Math.round((frame * RATE) / FPS);
  const to = Math.round(((frame + 1) * RATE) / FPS);
  analyser.push(left.subarray(from, to), right.subarray(from, to));

  // The values now, at the end of this frame: printed once a second.
  if (frame % FPS === 0) {
    const { bass, hit, note } = analyser.music;
    const tempo =
      analyser.tempo === undefined ? "no beat yet" : `${Math.round(analyser.tempo)} beats a minute`;
    console.log(
      `${analyser.time.toFixed(1)} s: bass ${bass.toFixed(2)}, hit ${hit.toFixed(2)}, note ${Math.round(note)}, ${tempo}`,
    );
  }
}
```

`analyser.time` is how many seconds of sound it has been given, `analyser.beat()` is where it is
in the beat (0 to 1), and `analyser.tempo` is the beats a minute, once it has found the beat.

## The values

`beat` runs from 0 on each beat up towards 1 just before the next. `music` holds:

| Name       | Range   | Meaning                                                                                                                             |
| ---------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `bass`     | 0–1     | level of the low frequencies                                                                                                        |
| `mid`      | 0–1     | level of the middle frequencies                                                                                                     |
| `high`     | 0–1     | level of the high frequencies                                                                                                       |
| `level`    | 0–1     | overall loudness: rises at once and falls over a fraction of a second, so short gaps between notes don't read as silence            |
| `hit`      | 0–1     | jumps up on each onset (a drum hit, a note starting) and falls back                                                                 |
| `bass_hit` | 0–1     | jumps up on each low onset (a kick drum, a bass note) and falls back                                                                |
| `mid_hit`  | 0–1     | jumps up on each onset in the middle (a snare, a voice) and falls back                                                              |
| `high_hit` | 0–1     | jumps up on each high onset (a hi-hat, a cymbal) and falls back                                                                     |
| `tempo`    | 0–1     | how fast the beat is: 0 at 60 beats a minute or slower, 1 at 180 or faster; 0 until a beat is found                                 |
| `energy`   | 0–1     | how intense the music has been over the last few seconds; moves slowly                                                              |
| `bright`   | 0–1     | 0 dark and bassy, 1 sparkling                                                                                                       |
| `rough`    | 0–1     | 0 smooth, pure notes (a flute, a soft pad), 1 noise (cymbals, distortion, a crowd)                                                  |
| `balance`  | −1 to 1 | which side the sound comes from: −1 left, 0 the middle, 1 right                                                                     |
| `note`     | 0–360   | the note or chord sounding now, as a hue: C 0, G 30, D 60, A 90 and on round the circle of fifths, so close notes get close colours |
| `clear`    | 0–1     | how clearly a note or chord stands out: 1 for a single note, about 0.6 for a chord, near 0 for drums alone                          |
| `key`      | 0–360   | the song's key on the same wheel (a minor key reads as the major key with the same notes); stays the same for most of a song        |
| `major`    | 0–1     | 1 a major key (often heard as happy), 0 minor (often heard as sad), 0.5 unsure                                                      |
| `pitch`    | 0–1     | how high the tune is against where it has been lately: 0.5 its usual height, 1 half an octave or more above                         |
| `quiet`    | 0–1     | rises in a quiet part of the song                                                                                                   |
| `build`    | 0–1     | rises while the music builds up: louder, brighter and busier than a few seconds before                                              |
| `drop`     | 0–1     | jumps up when the bass comes in after a quiet part or a build, and falls back over a second or two                                  |
| `change`   | 0–1     | jumps up when a new part of the song starts, and falls back                                                                         |
| `words`    | 0–1     | rises while a line is sung; 0 unless you set `player.words` (see below)                                                             |
| `chorus`   | 0–1     | rises while a line the song keeps coming back to is sung; 0 unless you set `player.words`                                           |
| `position` | seconds | how far into the song it is; for live sound, the seconds since listening started                                                    |

Some things worth knowing:

- **The values follow the song, not the volume.** Levels are measured against how loud the music
  has been lately, so a quiet song moves as much as a loud one, and turning the volume down
  changes little.
- **Hits jump and fade.** The `_hit` values, `drop` and `change` jump up at once and fall back
  over a moment, so they make good flashes and kicks without any smoothing of your own.
- **`note` and `key` are hues**, ready for `hsl()`. They wrap round from 360 to 0, so don't average
  or smooth them as plain numbers, or they can swing through the whole wheel.
- **`words` and `chorus` stay 0 unless you add lyrics**: see the next section.
- `MUSIC_FIELDS` lists the names, `musicRange(name)` gives a value's range, and `silence()` gives
  every value at 0.

## Singing: words and chorus

The sound alone doesn't tell reliably when someone is singing, so `words` and `chorus` come from the
song's lyrics with their times, like the `.lrc` files karaoke apps use. This package doesn't look
lyrics up anywhere: it never goes online by itself. Without lyrics, these two values stay 0 and
everything else works as usual.

If you have the times of the song's lines, tell the player about them by setting `player.words`
to an object with an `at(seconds)` method. The player calls it with the song's place each time you
ask for the values, and it returns whether a line is being sung there (`words`) and whether that
line belongs to the chorus (`chorus`), each from 0 to 1:

```js
import { MusicPlayer } from "@genocode/music";

const player = new MusicPlayer();

// When each line is sung, in seconds, and whether it's part of the chorus.
const lines = [
  { start: 12.5, end: 16.0, chorus: false },
  { start: 16.2, end: 20.0, chorus: true },
];

// The play button from the page in "In a web page": the song starts, then gets its words.
document.querySelector("#play").onclick = async () => {
  await player.playUrl("song.mp3");
  player.words = {
    at(seconds) {
      const line = lines.find((l) => seconds >= l.start && seconds < l.end);
      return { words: line ? 1 : 0, chorus: line?.chorus ? 1 : 0 };
    },
  };
};
```

This works for song files and addresses, not for the microphone or a tab, where there's no place
in a song. Starting new music clears `player.words`, so set it after `playFile` or `playUrl`, as in
the example, once for each song.

## License

MIT
