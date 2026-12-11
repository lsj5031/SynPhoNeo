// The lightbox's one EXIF line. The NAS answers `get_exif` with a key/value list
// (docs/api-probe.md): this library has Manufacturer, Model, Lens Model and the
// dates; aperture, shutter and ISO appear when the file carries them, and a field
// that is missing is simply not shown — no placeholders, no "—".

/** The keys the line reads, in the order a photographer expects them. */
const CAMERA_KEYS = ["Model", "Camera Model Name", "CameraModel"];
const MAKER_KEYS = ["Manufacturer", "Make"];
const LENS_KEYS = ["Lens Model", "Lens", "LensModel"];
const APERTURE_KEYS = ["F Number", "FNumber", "Aperture", "Aperture Value", "Max Aperture Value"];
const SHUTTER_KEYS = ["Exposure Time", "ExposureTime", "Shutter Speed"];
const ISO_KEYS = ["ISO", "ISO Speed Ratings", "Photographic Sensitivity"];
/** The capture time, under the names DSM and the cameras give it. */
const DATE_KEYS = [
  "Date and Time (Original)",
  "DateTimeOriginal",
  "Date and Time",
  "Create Date",
  "Date and Time (Digitized)",
  "DateTimeDigitized",
];

function pick(fields: Readonly<Record<string, string>>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = fields[key];
    if (value !== undefined && value.trim() !== "") return value.trim();
  }
  return undefined;
}

/** `f/2.8` for "2.8" or "2.8/1"; the value is shown as it came otherwise. */
function apertureText(value: string): string {
  if (value.startsWith("f/")) return value;
  const fraction = /^([\d.]+)\/([\d.]+)$/.exec(value);
  if (fraction !== null) {
    const top = Number(fraction[1]);
    const bottom = Number(fraction[2]);
    if (Number.isFinite(top) && Number.isFinite(bottom) && bottom !== 0) {
      return `f/${Math.round((top / bottom) * 10) / 10}`;
    }
  }
  return `f/${value}`;
}

/** `1/250s` for "1/250"; `2s` for "2". */
function shutterText(value: string): string {
  if (value.endsWith("s")) return value;
  return `${value}s`;
}

/** `ISO 400` for "400". */
function isoText(value: string): string {
  return value.toUpperCase().includes("ISO") ? value : `ISO ${value}`;
}

/**
 * `2026:10:24 18:42:52` → `2026-10-24 18:42`: the app's own date shape (`dayLabel`),
 * in the camera's local time, with no zone. A value that is not a date is dropped.
 */
function takenText(value: string): string | undefined {
  const match = /^(\d{4})[:\-/](\d{2})[:\-/](\d{2})[ T](\d{2}):(\d{2})/.exec(value.trim());
  if (match === null) return undefined;
  return `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}`;
}

export interface ExifSize {
  width: number;
  height: number;
}

/**
 * The line: capture time, camera, lens, aperture, shutter, ISO, size — whatever
 * exists, joined by ` · `. Empty string when nothing at all is known.
 */
export function exifLine(fields: Readonly<Record<string, string>>, size?: ExifSize): string {
  const parts: string[] = [];
  // The date reads first: it is what a person looks for when a photo is open.
  const taken = pick(fields, DATE_KEYS);
  const takenLabel = taken === undefined ? undefined : takenText(taken);
  if (takenLabel !== undefined) parts.push(takenLabel);

  const model = pick(fields, CAMERA_KEYS);
  const maker = pick(fields, MAKER_KEYS);
  if (model !== undefined) parts.push(model);
  else if (maker !== undefined) parts.push(maker);

  const lens = pick(fields, LENS_KEYS);
  if (lens !== undefined) parts.push(lens);

  const aperture = pick(fields, APERTURE_KEYS);
  if (aperture !== undefined) parts.push(apertureText(aperture));

  const shutter = pick(fields, SHUTTER_KEYS);
  if (shutter !== undefined) parts.push(shutterText(shutter));

  const iso = pick(fields, ISO_KEYS);
  if (iso !== undefined) parts.push(isoText(iso));

  if (size !== undefined && size.width > 0 && size.height > 0) {
    parts.push(`${size.width}×${size.height}`);
  }
  return parts.join(" · ");
}
