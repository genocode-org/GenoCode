import { afterEach, describe, expect, it, vi } from "vitest";
import { MusicPlayer } from "./player.js";

// Stand-ins for the browser's audio parts, just enough for the player to start or fail.

class FakeAudio {
  crossOrigin = "";
  loop = false;
  src = "";
  paused = true;
  currentTime = 0;
  duration = NaN;
  addEventListener(): void {}
  play(): Promise<void> {
    this.paused = false;
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
  }
  removeAttribute(): void {
    this.src = "";
  }
  load(): void {}
}

class FakeNode {
  port = { onmessage: undefined as unknown };
  connect(): void {}
  disconnect(): void {}
}

function fakeTrack(): { stop: ReturnType<typeof vi.fn>; addEventListener(): void } {
  return { stop: vi.fn(), addEventListener() {} };
}

function fakeStream(video: boolean) {
  const audio = fakeTrack();
  const picture = fakeTrack();
  const tracks = video ? [audio, picture] : [audio];
  return {
    tracks,
    stream: { getTracks: () => tracks, getAudioTracks: () => [audio] },
  };
}

/** A browser whose audio context is made, and closed, through `contexts`. */
function fakeBrowser(how: { workletRefused?: boolean; streamRefused?: boolean }) {
  const contexts: { close: ReturnType<typeof vi.fn> }[] = [];
  const microphone = fakeStream(false);
  const tab = fakeStream(true);
  class FakeContext {
    sampleRate = 44100;
    destination = new FakeNode();
    close = vi.fn(() => Promise.resolve());
    audioWorklet = {
      addModule: () =>
        how.workletRefused
          ? Promise.reject(new DOMException("refused by the page's policy", "AbortError"))
          : Promise.resolve(),
    };
    constructor() {
      contexts.push(this);
    }
    resume(): Promise<void> {
      return Promise.resolve();
    }
    createMediaElementSource(): FakeNode {
      return new FakeNode();
    }
    createMediaStreamSource(): FakeNode {
      if (how.streamRefused) throw new DOMException("other sample rate", "NotSupportedError");
      return new FakeNode();
    }
    createGain(): FakeNode & { gain: { value: number } } {
      return Object.assign(new FakeNode(), { gain: { value: 1 } });
    }
  }
  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal("AudioContext", FakeContext);
  vi.stubGlobal("AudioWorkletNode", FakeNode);
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: () => Promise.resolve(microphone.stream),
      getDisplayMedia: () => Promise.resolve(tab.stream),
    },
  });
  return { contexts, microphone: microphone.tracks, tab: tab.tracks };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("MusicPlayer when it can't start", () => {
  it("stops the microphone again, so the browser doesn't go on showing it in use", async () => {
    const browser = fakeBrowser({ workletRefused: true });
    const player = new MusicPlayer();
    await expect(player.listen()).rejects.toThrow();
    for (const t of browser.microphone) expect(t.stop).toHaveBeenCalled();
    expect(browser.contexts[0]!.close).toHaveBeenCalled();
    expect(player.active).toBe(false);
  });

  it("stops sharing the tab, its sound and its picture", async () => {
    const browser = fakeBrowser({ workletRefused: true });
    const player = new MusicPlayer();
    await expect(player.listenToTab()).rejects.toThrow();
    for (const t of browser.tab) expect(t.stop).toHaveBeenCalled();
    expect(player.active).toBe(false);
  });

  it("stops the microphone when the browser won't join it to the sound", async () => {
    const browser = fakeBrowser({ streamRefused: true });
    const player = new MusicPlayer();
    await expect(player.listen()).rejects.toThrow("other sample rate");
    for (const t of browser.microphone) expect(t.stop).toHaveBeenCalled();
    expect(player.active).toBe(false);
  });

  it("doesn't leave a song playing that nothing listens to", async () => {
    fakeBrowser({ workletRefused: true });
    const player = new MusicPlayer();
    await expect(player.playUrl("song.mp3")).rejects.toThrow();
    expect(player.audio.paused).toBe(true);
    expect(player.audio.src).toBe("");
    expect(player.active).toBe(false);
  });

  it("still starts the microphone when nothing goes wrong", async () => {
    const browser = fakeBrowser({});
    const player = new MusicPlayer();
    await player.listen();
    expect(player.active).toBe(true);
    for (const t of browser.microphone) expect(t.stop).not.toHaveBeenCalled();
  });
});
