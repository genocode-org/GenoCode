// A list of songs played one after another: a folder, or several files picked at once. It only
// keeps the order; the player plays each song, and moves the list on when a song ends.

/** The endings of music files, for when a file doesn't say its type. */
const MUSIC_ENDING = /\.(mp3|wav|ogg|oga|opus|flac|m4a|aac|webm)$/i;

/** Whether a file is music, by its type or, when it has none, the ending of its name. */
export function isMusic(file: { name: string; type?: string }): boolean {
  return (file.type ?? "").startsWith("audio/") || MUSIC_ENDING.test(file.name);
}

/** Compares names the way people count: "2 Song" before "10 Song", and big and small letters alike. */
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export class SongList<T extends { name: string }> {
  /** The songs, sorted by name. */
  readonly songs: readonly T[];
  /** The order they play in: places in `songs`. */
  private order: number[];
  /** Where in `order` the list is. */
  private at = 0;
  private shuffled = false;

  /**
   * The music among `files`, sorted by name; `path` gives the name to sort by, such as a file's
   * place in its folder. `random` is for tests.
   */
  constructor(
    files: Iterable<T>,
    path: (song: T) => string = (s) => s.name,
    private readonly random: () => number = Math.random,
  ) {
    this.songs = [...files]
      .filter((f) => isMusic(f))
      .sort((a, b) => byName.compare(path(a), path(b)));
    this.order = this.songs.map((_, i) => i);
  }

  get length(): number {
    return this.songs.length;
  }

  /** The song to play now. */
  get current(): T | undefined {
    return this.songs[this.order[this.at] ?? -1];
  }

  /** The place of the song playing in `songs`. */
  get index(): number {
    return this.order[this.at] ?? 0;
  }

  /** How far through the list it is, counting from 1: song 3 of 12. */
  get place(): number {
    return this.at + 1;
  }

  get shuffle(): boolean {
    return this.shuffled;
  }

  /** The next song; after the last, the list starts again. */
  next(): T | undefined {
    this.at = (this.at + 1) % Math.max(1, this.order.length);
    return this.current;
  }

  /** The song before; before the first, the last. */
  previous(): T | undefined {
    this.at = (this.at - 1 + this.order.length) % Math.max(1, this.order.length);
    return this.current;
  }

  /** Jumps to the song at place `index` in `songs`. */
  goTo(index: number): T | undefined {
    const at = this.order.indexOf(index);
    if (at >= 0) this.at = at;
    return this.current;
  }

  /**
   * Plays the songs in a random order, or back in order of their names. The song playing stays
   * where it is: shuffled, it comes first and the rest follow in a random order.
   */
  setShuffle(on: boolean): void {
    const now = this.index;
    this.shuffled = on;
    const rest = this.songs.map((_, i) => i).filter((i) => i !== now);
    if (on) {
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(this.random() * (i + 1));
        [rest[i], rest[j]] = [rest[j]!, rest[i]!];
      }
      this.order = this.songs.length === 0 ? [] : [now, ...rest];
      this.at = 0;
    } else {
      this.order = this.songs.map((_, i) => i);
      this.at = now;
    }
  }
}
