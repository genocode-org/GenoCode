// Sharing a video the player made. In the phone app the video is written to the app's cache folder
// and handed to the phone's share sheet, from where it goes to WhatsApp, TikTok, Instagram, the
// gallery or anywhere else the phone offers. In a browser it uses the browser's own share sheet,
// or downloads the file where there's none.

import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { native } from "./native.js";

/** The folder in the app's cache where videos wait to be shared. */
const FOLDER = "videos";

/**
 * How much of the video goes to the phone at a time. The app's bridge only carries text, so the
 * video goes over as base64 in pieces, to keep a long video from filling the phone's memory. A
 * multiple of 3 bytes, so each piece's base64 stands on its own.
 */
const PIECE = 3 * 1024 * 1024;

/** A piece of the video as base64. */
function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = reader.result as string;
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error("The video couldn't be read."));
    reader.readAsDataURL(blob);
  });
}

/** Writes the video into the app's cache folder, and gives its address on the phone. */
async function writeToPhone(blob: Blob, name: string): Promise<string> {
  // The videos shared before are no longer needed: only the newest one is kept.
  await Filesystem.rmdir({ path: FOLDER, directory: Directory.Cache, recursive: true }).catch(
    () => undefined,
  );
  const path = `${FOLDER}/${name}`;
  for (let at = 0; at < blob.size; at += PIECE) {
    const data = await base64(blob.slice(at, at + PIECE));
    if (at === 0) {
      await Filesystem.writeFile({ path, data, directory: Directory.Cache, recursive: true });
    } else {
      await Filesystem.appendFile({ path, data, directory: Directory.Cache });
    }
  }
  return (await Filesystem.getUri({ path, directory: Directory.Cache })).uri;
}

/** Whether `share` can open a share sheet here, rather than download the file. */
export function canShareFiles(): boolean {
  if (native) return true;
  try {
    const file = new File([], "video.mp4", { type: "video/mp4" });
    return navigator.canShare?.({ files: [file] }) ?? false;
  } catch {
    return false;
  }
}

/**
 * Opens the share sheet with the video, or downloads it in a browser that has none. Resolves once
 * the sheet is closed, whether or not it was shared.
 */
export async function shareVideo(blob: Blob, name: string, title: string): Promise<void> {
  if (native) {
    const uri = await writeToPhone(blob, name);
    try {
      await Share.share({ title, files: [uri], dialogTitle: "Share your video" });
    } catch {
      // The share sheet was closed without sharing.
    }
    return;
  }
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
    } catch {
      // The share sheet was closed without sharing.
    }
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
