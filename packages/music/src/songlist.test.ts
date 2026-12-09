import { describe, expect, it } from "vitest";
import { SongList, isMusic } from "./songlist.js";

const song = (name: string, type = "") => ({ name, type });

describe("isMusic", () => {
  it("knows music by its type or its ending", () => {
    expect(isMusic(song("a", "audio/mpeg"))).toBe(true);
    expect(isMusic(song("Song.FLAC"))).toBe(true);
    expect(isMusic(song("cover.jpg", "image/jpeg"))).toBe(false);
    expect(isMusic(song("notes.txt"))).toBe(false);
  });
});

describe("SongList", () => {
  const names = (l: SongList<{ name: string }>) => l.songs.map((s) => s.name);

  it("keeps only the music, in the order people count", () => {
    const list = new SongList([
      song("10 Last.mp3"),
      song("cover.jpg"),
      song("2 Second.mp3"),
      song("1 first.mp3"),
    ]);
    expect(names(list)).toEqual(["1 first.mp3", "2 Second.mp3", "10 Last.mp3"]);
    expect(list.current?.name).toBe("1 first.mp3");
    expect(list.place).toBe(1);
  });

  it("sorts by the path it's given", () => {
    const list = new SongList([song("b.mp3"), song("a.mp3")], (s) =>
      s.name === "b.mp3" ? "A/b.mp3" : "B/a.mp3",
    );
    expect(names(list)).toEqual(["b.mp3", "a.mp3"]);
  });

  it("goes round at both ends", () => {
    const list = new SongList([song("a.mp3"), song("b.mp3"), song("c.mp3")]);
    expect(list.next()?.name).toBe("b.mp3");
    expect(list.next()?.name).toBe("c.mp3");
    expect(list.next()?.name).toBe("a.mp3");
    expect(list.previous()?.name).toBe("c.mp3");
    expect(list.place).toBe(3);
  });

  it("jumps to a song", () => {
    const list = new SongList([song("a.mp3"), song("b.mp3"), song("c.mp3")]);
    expect(list.goTo(2)?.name).toBe("c.mp3");
    expect(list.next()?.name).toBe("a.mp3");
  });

  it("shuffles with the song playing first, and goes back to its place after", () => {
    const list = new SongList(
      ["a", "b", "c", "d", "e"].map((n) => song(`${n}.mp3`)),
      undefined,
      () => 0.3,
    );
    list.goTo(2);
    list.setShuffle(true);
    expect(list.current?.name).toBe("c.mp3");
    expect(list.place).toBe(1);
    const seen = [list.current!.name];
    for (let i = 0; i < 4; i++) seen.push(list.next()!.name);
    expect([...seen].sort()).toEqual(["a.mp3", "b.mp3", "c.mp3", "d.mp3", "e.mp3"]);
    list.setShuffle(false);
    expect(list.current?.name).toBe(seen[4]);
    expect(list.place).toBe(list.index + 1);
  });

  it("copes with no music at all", () => {
    const list = new SongList([song("cover.jpg")]);
    expect(list.length).toBe(0);
    expect(list.current).toBeUndefined();
    expect(list.next()).toBeUndefined();
    list.setShuffle(true);
    expect(list.current).toBeUndefined();
  });
});
