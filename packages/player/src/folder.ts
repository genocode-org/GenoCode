// Folders of music on the phone. The phone's web page has no folder picker, so the app's own
// MusicFolder plugin does it (MusicFolderPlugin.java on Android, SceneDelegate.swift on iOS): it
// lists the songs, and each is read only when it's played, so a big folder costs nothing.

import { Capacitor, registerPlugin } from "@capacitor/core";

/** A song in a list: picked on its own, or found in a folder. */
export interface Song {
  name: string;
  /** Its kind of music file, such as "audio/mpeg", or "" when it isn't known. */
  type: string;
  /** Where it is in the folder, to sort by: "Album/01 Song.mp3". */
  path: string;
  /** The song itself, read when it's played. */
  open(): Promise<File>;
}

interface MusicFolderPlugin {
  pick(): Promise<{
    name: string;
    songs: { name: string; path: string; type?: string; id: string }[];
  }>;
  open(options: { id: string }): Promise<{ uri: string }>;
}

const MusicFolder = registerPlugin<MusicFolderPlugin>("MusicFolder");

/** Whether the app's own folder picker is there: in the phone app, not in a browser. */
export const nativeFolders = Capacitor.isNativePlatform();

/** A song picked as a file. */
export function fileSong(file: File): Song {
  return {
    name: file.name,
    type: file.type,
    path: file.webkitRelativePath || file.name,
    open: () => Promise.resolve(file),
  };
}

/** Asks for a folder and lists its songs; undefined if none was picked. */
export async function pickFolder(): Promise<{ name: string; songs: Song[] } | undefined> {
  let picked: Awaited<ReturnType<MusicFolderPlugin["pick"]>>;
  try {
    picked = await MusicFolder.pick();
  } catch (e) {
    if ((e as { code?: string }).code === "CANCELLED") return undefined;
    throw e;
  }
  return {
    name: picked.name,
    songs: picked.songs.map((s) => ({
      name: s.name,
      type: s.type ?? "",
      path: s.path,
      open: async () => {
        const { uri } = await MusicFolder.open({ id: s.id });
        const blob = await (await fetch(Capacitor.convertFileSrc(uri))).blob();
        return new File([blob], s.name, { type: blob.type || s.type || "" });
      },
    })),
  };
}
