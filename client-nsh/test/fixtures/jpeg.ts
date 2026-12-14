// Thumbnail bytes for the stub NAS. Real JPEG bytes cannot ride a stub response
// (bodies are strings, sent as UTF-8), so the stub sends base64 and the fixture's
// loader decodes it — same shape as production's `fetch` → `arrayBuffer`, same
// request counting, only the last step differs.
import type { PhotoItem, ThumbSize } from "../../src/synology";
import { thumbUrl } from "../../src/synology";
import type { ThumbLoad } from "../../src/thumbs";

/** `SOI … filler … EOI`, at least 128 bytes, unique per unit id. */
export function fakeJpeg(unitId: number, length = 600): Uint8Array {
  const bytes = new Uint8Array(Math.max(128, length));
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  for (let index = 2; index < bytes.length - 2; index++) bytes[index] = (unitId + index) % 251;
  bytes[bytes.length - 2] = 0xff;
  bytes[bytes.length - 1] = 0xd9;
  return bytes;
}

export function base64Of(data: Uint8Array): string {
  let text = "";
  for (let index = 0; index < data.length; index += 8192) {
    text += String.fromCharCode(...data.subarray(index, index + 8192));
  }
  return btoa(text);
}

export function decodeBase64(text: string): Uint8Array {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

/** The unit id a thumbnail request is for (`type=unit&id=…`). */
export function unitOf(url: string): number {
  const match = /[?&]id=(\d+)/.exec(url);
  return match === null ? 0 : Number(match[1]);
}

/** The fixture's loader: ask the stub, decode its base64 body. */
export function stubThumbLoad(base: () => string, sid: () => string): ThumbLoad {
  return async (item: PhotoItem, size: ThumbSize, signal?: AbortSignal) => {
    const response = await fetch(thumbUrl(base(), sid(), item, size), signal === undefined ? undefined : { signal });
    if (!response.ok) throw new Error(`缩略图 HTTP ${response.status}`);
    return decodeBase64(await response.text());
  };
}
