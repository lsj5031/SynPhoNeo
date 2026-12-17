// DSM stubs for the acceptance pipeline: one entry per endpoint the client uses,
// answered from test/fixtures/*.json. The shapes there follow the real NAS
// responses (API_MAP.md / PRD §8.3, refreshed by docs/api-probe.md); the values are
// fixtures — no real address, account, sid or did lives in this directory.
//
// `open(entry, { network })` is NSH's stub layer for fetch (see
// https://nsh.dev/docs/testing-and-trace, "Stubbing the network"); `app.fake()` is
// for native modules, not for HTTP, so the network option is what a DSM call is
// stubbed with.
//
// The filter parameters here are the real ones (docs/api-probe.md): `time` as
// `[{"start_time","end_time"}]`, `folder_filter` and `general_tag` as JSON arrays,
// and a keyword on `SYNO.Foto.Search.Search`. Items get their taken time from the
// same month buckets the timeline reports, so a date filter and the month sections
// agree the way they do on the NAS.

import authSuccess from "./auth-success.json";
import { base64Of, fakeJpeg, unitOf } from "./jpeg";
import REAL_BUCKETS from "./timeline-buckets.json";
import auth400 from "./auth-error-400.json";
import auth401 from "./auth-error-401.json";
import auth402 from "./auth-error-402.json";
import auth403 from "./auth-error-403.json";
import auth404 from "./auth-error-404.json";
import auth406 from "./auth-error-406.json";
import sessionExpired from "./session-expired-119.json";
import browseCount from "./browse-count.json";
import userInfoOk from "./userinfo-ok.json";

/** The fixture NAS answers every endpoint of the app on this origin. */
export const FIXTURE_ORIGIN = "http://127.0.0.1:5099";
export const ENDPOINT = `POST ${FIXTURE_ORIGIN}/webapi/entry.cgi*`;
/** Thumbnails are GETs, with the sid and the unit id in the query. */
export const THUMB_ENDPOINT = `GET ${FIXTURE_ORIGIN}/webapi/entry.cgi*`;

/** The code the stub accepts, and the one a test types. */
export const OTP_CODE = "123456";
export const WRONG_OTP_CODE = "000000";

/**
 * The folder tree the stub reports, in the shape the real NAS sends (probed
 * 2026-12-08, docs/api-probe.md §9): `name` is the whole path, `parent` the parent's
 * id, and there is NO `item_count` — the client counts a node with Browse.Item.
 * Every third item is in one of the three month folders; `104` is empty.
 */
export const FOLDER_ROOT_ID = 1000;
export const TOP_FOLDERS = [
  { id: 90, name: "/2026", parentId: FOLDER_ROOT_ID },
  { id: 104, name: "/空文件夹", parentId: FOLDER_ROOT_ID },
] as const;
export const CHILD_FOLDERS: Readonly<Record<number, { id: number; name: string; parentId: number }[]>> = {
  90: [
    { id: 101, name: "/2026/家庭照片", parentId: 90 },
    { id: 102, name: "/2026/旅行", parentId: 90 },
    { id: 103, name: "/2026/截图", parentId: 90 },
  ],
};
/** The three folders that hold photos; every third item is in one of them. */
export const FOLDERS = [
  { id: 101, name: "/2026/家庭照片" },
  { id: 102, name: "/2026/旅行" },
  { id: 103, name: "/2026/截图" },
] as const;

/** id → parent, for the recursive `folder_filter` the NAS really does. */
const FOLDER_PARENT = new Map<number, number>();
for (const node of TOP_FOLDERS) FOLDER_PARENT.set(node.id, node.parentId);
for (const nodes of Object.values(CHILD_FOLDERS)) {
  for (const node of nodes) FOLDER_PARENT.set(node.id, node.parentId);
}

/** Is `folderId` this item's folder, or a folder above it? */
function inSubtree(folderId: number, wanted: number): boolean {
  let id: number | undefined = folderId;
  while (id !== undefined && id !== FOLDER_ROOT_ID) {
    if (id === wanted) return true;
    id = FOLDER_PARENT.get(id);
  }
  return false;
}

/** The one general tag the stub reports; every fifth item carries it. */
export const TAG = { id: 201, name: "家人" } as const;

/**
 * The camera / lens / type facets, in the real shape (id + name, no counts), with
 * the counts this library's 240 items add up to — the tests assert these numbers,
 * and the stub's count endpoint computes them from the same items:
 *
 *  - every 4th item (0, 4, 8…) came from camera 180, lens 89: 60 photos
 *  - every 4th starting at 2 (2, 6, 10…), but not the videos: camera 181, lens 90: 40
 *  - every 12th starting at 6 is a video (6, 18, 30…): 20, and a video has no camera
 *  - camera 179 is a phone that never recorded here: 0
 */
export const FACET_CAMERAS = [
  { id: 180, name: "Canon EOS R6", count: 60 },
  { id: 181, name: "X-T5", count: 40 },
  { id: 179, name: "Pixel 5", count: 0 },
] as const;
export const FACET_LENSES = [
  { id: 89, name: "RF 24-70mm", cameraId: 180, count: 60 },
  { id: 90, name: "XF 23mm", cameraId: 181, count: 40 },
] as const;
export const FACET_TYPES = [
  { id: 0, name: "photo", count: 220 },
  { id: 1, name: "video", count: 20 },
] as const;

/**
 * The albums `Browse.Album list` reports, in the probed shape (docs/api-probe.md §14):
 * a name, the NAS's own `item_count`, and a cover thumbnail with its own unit id.
 * `firstIndex` is where this stub's album starts in the library's item list.
 */
export interface StubAlbum {
  id: number;
  name: string;
  itemCount: number;
  coverUnitId: number;
  firstIndex: number;
  /** `shared: true` on the row: the album carries a passphrase (probed). */
  shared?: boolean;
  /**
   * An album the stub will not open by id: it answers 610 until this passphrase is
   * sent instead. The real NAS does not ask its own account for one (owner path),
   * so this is the state of a shared album seen by someone else.
   */
  passphrase?: string;
  /** A conditional album: the row says `type: "condition"` (never seen on the NAS). */
  conditional?: boolean;
}

export const ALBUMS: readonly StubAlbum[] = [
  { id: 8, name: "Big Fur and Little Fur", itemCount: 199, coverUnitId: 236872, firstIndex: 0, shared: true },
  { id: 7, name: "v", itemCount: 8, coverUnitId: 236873, firstIndex: 200 },
  { id: 1, name: "Z5 selected", itemCount: 779, coverUnitId: 236874, firstIndex: 300 },
  {
    id: 9,
    name: "2026 夏日",
    itemCount: 40,
    coverUnitId: 236875,
    firstIndex: 40,
    shared: true,
    passphrase: "foxglove",
  },
  { id: 10, name: "2026 家庭", itemCount: 60, coverUnitId: 236876, firstIndex: 100, conditional: true },
];

/** Which items are videos: by default every 12th from index 6, or exactly N spread out. */
function videoPlan(total: number, count?: number): ReadonlySet<number> {
  const set = new Set<number>();
  if (count === undefined) {
    for (let index = 6; index < total; index += 12) set.add(index);
    return set;
  }
  for (let k = 0; k < count; k++) set.add(Math.floor((k * total) / count));
  return set;
}

/** Which camera took the item: 180 / 181, or none (videos and every 2nd photo). */
function cameraOf(index: number, videos: ReadonlySet<number>): number | undefined {
  if (videos.has(index)) return undefined;
  if (index % 4 === 0) return 180;
  if (index % 4 === 2) return 181;
  return undefined;
}

function lensOf(index: number, videos: ReadonlySet<number>): number | undefined {
  const camera = cameraOf(index, videos);
  if (camera === 180) return 89;
  if (camera === 181) return 90;
  return undefined;
}

/** The EXIF the stub serves: the shape probed on the NAS, plus the exposure trio. */
export const EXIF_FIELDS = [
  { key: "Manufacturer", value: "FUJIFILM" },
  { key: "Model", value: "X-T5" },
  { key: "Lens Model", value: "XF 23mm F1.4 R LM WR" },
  { key: "F Number", value: "2.8" },
  { key: "Exposure Time", value: "1/250" },
  { key: "ISO", value: "400" },
  { key: "Date and Time", value: "2026:08:28 23:37:34" },
] as const;

export type AuthScenario =
  /** No code yet → 403, then the code is required. */
  | "otp"
  /** The account has no MFA: the password alone is enough. */
  | "no-otp"
  /** 401: the account is disabled. */
  | "disabled"
  /** 402: the account has no Photos permission. */
  | "no-photos"
  /** 406: DSM forces the code on every login. */
  | "forced-otp"
  /** 400: the password is wrong. */
  | "bad-password"
  /** 407: DSM blocks this IP. */
  | "ip-blocked";

export interface StubOptions {
  auth?: AuthScenario;
  /** Items the library reports. */
  total?: number;
  /**
   * What another DSM account on the same NAS holds: the login hands out a sid per
   * account, and every Photos call that carries it sees that account's library. An
   * account not named here (or with no `accounts` at all) gets `total` / `buckets`.
   */
  accounts?: Record<string, { total?: number; buckets?: readonly { year: number; month: number; count: number }[] }>;
  /** Month buckets the timeline answers with (default: the real distribution captured on 2026-12-08). */
  buckets?: readonly { year: number; month: number; count: number }[];
  /** Answer 119 to every Photos call: the session was swept. */
  expire?: boolean;
  /**
   * A switch the test flips while the app runs: `expire` answers 119 to the next Photos
   * call once (a swept session) and clears itself; `rejectLogin` answers 400 to the
   * next login (a password the user changed).
   */
  control?: {
    expire: boolean;
    rejectLogin?: boolean;
    offline?: boolean;
    /** A login takes this many milliseconds: a test can look at the form while it runs. */
    loginDelayMs?: number;
  };
  /** The only password the login accepts; another one gets 400 (a password the user changed). */
  acceptPassword?: string;
  /** Answer 119 to a call whose URL carries no `_sid`: what a cleared session sends. */
  requireSid?: boolean;
  /** Answer 801 to `Browse.Folder list`: the tree must say why, not show nothing. */
  folderError?: boolean;
  /** How many albums `Browse.Album list` reports; unset: the probed ones. */
  albumTotal?: number;
  /**
   * Answer 801 to every album request after the first page: the NAS drops the rest of
   * the list. A test clears it to let a retry finish the list.
   */
  albumFailAfterFirstPage?: boolean;
  /** How many items are videos; unset: every 12th. The real library has 63 of 20,067. */
  videos?: number;
  /** The EXIF carries a capture date; false: a file without one. */
  exifDate?: boolean;
  /** The videos' length in milliseconds (`video_meta.duration`). */
  videoDurationMs?: number;
}

type Bucket = { year: number; month: number; count: number };

interface StubRequest {
  url: string;
  body?: string | null;
}

/** Every item's taken time, derived from the month buckets (descending months). */
function itemTimes(buckets: readonly Bucket[], total: number): number[] {
  const times: number[] = [];
  for (const bucket of buckets) {
    for (let i = 0; i < bucket.count && times.length < total; i++) {
      times.push(Math.floor(Date.UTC(bucket.year, bucket.month - 1, 1 + (i % 27), 12) / 1000));
    }
  }
  while (times.length < total) times.push(times[times.length - 1] ?? 1_700_000_000);
  return times;
}

/** One Browse.Item row, in the shape of test/fixtures/browse-item-list.json. */
function itemRow(index: number, time: number, videos: ReadonlySet<number>, durationMs = 10_000) {
  const unit = 900000 + index;
  const video = videos.has(index);
  return {
    id: 800000 + index,
    filename: `${video ? "VID" : "IMG"}_${String(index + 1).padStart(5, "0")}.${video ? "mp4" : "jpg"}`,
    type: video ? "video" : "photo",
    time,
    folder_id: FOLDERS[index % FOLDERS.length].id,
    additional: {
      // The real NAS reports the pixel size beside the thumbnail (probed 2026-12-08).
      resolution: { width: 4032, height: 3024 },
      thumbnail: {
        unit_id: unit,
        cache_key: `${unit}_${time}`,
        sm: "ready",
        m: "ready",
        xl: "ready",
        orientation: 1,
        resolution: { width: 4032, height: 3024 },
      },
      // The real NAS sends this only for videos, with `duration` in milliseconds.
      ...(video
        ? {
            video_meta: {
              duration: durationMs,
              orientation: 1,
              frame_bitrate: 42309,
              video_bitrate: 38734,
              audio_bitrate: 0,
              framerate: 30,
              resolution_x: 640,
              resolution_y: 480,
              video_codec: "h264",
              audio_codec: "",
              container_type: "mp4",
            },
          }
        : {}),
    },
  };
}

/** A page of the list; ids and times follow the fixture row's shape. */
export function itemPage(offset: number, limit: number, total: number) {
  const times = itemTimes(REAL_BUCKETS.months, total);
  const videos = videoPlan(total);
  const list = [];
  for (let i = offset; i < Math.min(total, offset + limit); i++) list.push(itemRow(i, times[i], videos));
  return list;
}

interface StubFilter {
  from?: number;
  to?: number;
  folderId?: number;
  cameraId?: number;
  lensId?: number;
  itemType?: number;
  tagIds: number[];
  keyword: string;
}

function parseJsonArray(value: string | null): unknown[] {
  if (value === null) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseFilter(params: URLSearchParams): StubFilter {
  const range = parseJsonArray(params.get("time"))[0] as
    | { start_time?: unknown; end_time?: unknown }
    | undefined;
  const folder = parseJsonArray(params.get("folder_filter"))[0];
  const tags = parseJsonArray(params.get("general_tag")).filter(
    (entry): entry is number => typeof entry === "number",
  );
  const camera = parseJsonArray(params.get("camera"))[0];
  const lens = parseJsonArray(params.get("lens"))[0];
  const type = parseJsonArray(params.get("item_type"))[0];
  return {
    from: typeof range?.start_time === "number" ? range.start_time : undefined,
    to: typeof range?.end_time === "number" ? range.end_time : undefined,
    folderId: typeof folder === "number" ? folder : undefined,
    cameraId: typeof camera === "number" ? camera : undefined,
    lensId: typeof lens === "number" ? lens : undefined,
    itemType: typeof type === "number" ? type : undefined,
    tagIds: tags,
    keyword: (params.get("keyword") ?? "").trim().toLowerCase(),
  };
}

function matches(
  index: number,
  time: number,
  filter: StubFilter,
  videos: ReadonlySet<number>,
): boolean {
  if (filter.from !== undefined && time < filter.from) return false;
  if (filter.to !== undefined && time > filter.to) return false;
  if (filter.folderId !== undefined && !inSubtree(FOLDERS[index % FOLDERS.length].id, filter.folderId)) return false;
  if (filter.cameraId !== undefined && cameraOf(index, videos) !== filter.cameraId) return false;
  if (filter.lensId !== undefined && lensOf(index, videos) !== filter.lensId) return false;
  if (filter.itemType !== undefined) {
    const type = videos.has(index) ? 1 : 0;
    if (type !== filter.itemType) return false;
  }
  if (filter.tagIds.length > 0) {
    const tagId = index % 5 === 0 ? TAG.id : null;
    if (tagId === null || !filter.tagIds.includes(tagId)) return false;
  }
  if (filter.keyword !== "") {
    // The same names the rows carry: videos are VID_…, photos IMG_… (real NAS).
    const video = videos.has(index);
    const prefix = video ? "vid" : "img";
    const name = `${prefix}_${String(index + 1).padStart(5, "0")}.${video ? "mp4" : "jpg"}`;
    if (!name.includes(filter.keyword)) return false;
  }
  return true;
}

/** The item indices this request covers, in library order. */
function matching(times: readonly number[], filter: StubFilter, videos: ReadonlySet<number>): number[] {
  const out: number[] = [];
  for (let index = 0; index < times.length; index++) {
    if (matches(index, times[index], filter, videos)) out.push(index);
  }
  return out;
}

/** A filtered timeline: the months the matching items fall into, with their counts. */
function filteredTimeline(times: readonly number[], indices: readonly number[]) {
  const months = new Map<string, { year: number; month: number; count: number }>();
  for (const index of indices) {
    const date = new Date(times[index] * 1000);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const key = `${year}-${month}`;
    const known = months.get(key);
    if (known === undefined) months.set(key, { year, month, count: 1 });
    else known.count += 1;
  }
  const ordered = [...months.values()].sort((a, b) => (b.year !== a.year ? b.year - a.year : b.month - a.month));
  const days = ordered.map((month) => ({ ...month, day: 1, item_count: month.count }));
  return { success: true, data: { section: [{ limit: days.length, list: days }] } };
}

/** `Browse.Timeline get`: day entries inside page chunks, as the real NAS sends them. */
function timelineBody(buckets: readonly Bucket[]) {
  const days = buckets.map((bucket) => ({
    year: bucket.year,
    month: bucket.month,
    day: 1,
    item_count: bucket.count,
  }));
  return { success: true, data: { section: [{ limit: days.length, list: days }] } };
}

function body() {
  return (request: StubRequest) => new URLSearchParams(request.body ?? "");
}

/**
 * Every endpoint the client talks to. A handler may answer by request, so a test
 * can drive the multi-step flows (403 → code → sid) without a real NAS.
 */
export function dsmRoutes(options: StubOptions = {}) {
  const scenario = options.auth ?? "otp";
  const total = options.total ?? 20_000;
  const buckets = options.buckets ?? REAL_BUCKETS.months;
  const times = itemTimes(buckets, total);
  const videos = videoPlan(total, options.videos);
  const durationMs = options.videoDurationMs ?? 10_000;
  /** The album rows this stub reports: the probed ones, or `albumTotal` generated. */
  const albumRows = (): readonly StubAlbum[] =>
    options.albumTotal === undefined
      ? ALBUMS
      : Array.from({ length: options.albumTotal }, (_, index) => ({
          id: 1000 + index,
          name: `Album ${String(index + 1).padStart(3, "0")}`,
          itemCount: 1 + (index % 9),
          coverUnitId: 300_000 + index,
          firstIndex: index,
        }));
  // sid → account, from the logins this stub answered: a photos call names its
  // account only through the sid it carries.
  const sidAccounts = new Map<string, string>();
  /** Each account's library, built on its first request. */
  const libraries = new Map<string, { total: number; buckets: readonly { year: number; month: number; count: number }[]; times: number[]; videos: ReadonlySet<number> }>();
  function libraryOf(account: string) {
    const known = libraries.get(account);
    if (known !== undefined) return known;
    const spec = options.accounts?.[account];
    const accountTotal = spec?.total ?? total;
    const accountBuckets = spec?.buckets ?? buckets;
    const built = {
      total: accountTotal,
      buckets: accountBuckets,
      times: itemTimes(accountBuckets, accountTotal),
      videos: videoPlan(accountTotal, options.videos),
    };
    libraries.set(account, built);
    return built;
  }

  const handle = async (request: StubRequest) => {
    const params = body()(request);
    const api = params.get("api");
    const method = params.get("method");

      if (api === "SYNO.API.Auth") {
        // Signing out: the NAS drops the sid and says so.
        if (method === "logout") return { body: { success: true, data: {} } };
        if (scenario === "bad-password") return { body: auth400 };
        if (options.acceptPassword !== undefined && params.get("passwd") !== options.acceptPassword) {
          return { body: auth400 };
        }
        if (options.control?.rejectLogin === true) {
          options.control.rejectLogin = false;
          return { body: auth400 };
        }
        if (scenario === "disabled") return { body: auth401 };
        if (scenario === "no-photos") return { body: auth402 };
        if (scenario === "ip-blocked") return { body: { success: false, error: { code: 407 } } };

        const otp = params.get("otp_code");
        const account = params.get("account") ?? "";
        const sid = account === "" ? authSuccess.data.sid : `${authSuccess.data.sid}-${account}`;
        sidAccounts.set(sid, account);
        const login = { ...authSuccess, data: { ...authSuccess.data, sid } };
        if (otp === null || otp === "") {
          if (scenario === "no-otp") return { body: login };
          if (scenario === "forced-otp") return { body: auth406 };
          return { body: auth403 };
        }
        if (otp !== OTP_CODE) return { body: auth404 };
        return { body: login };
      }

      // The network is down (NAS off, another Wi-Fi): the request never gets an answer.
      if (options.control?.offline === true) throw new Error("network unreachable");

      // The account this call is signed in as, and its library: a switch of account
      // changes both, the way two accounts on one NAS differ.
      const sidMatch = /[?&]_sid=([^&]*)/.exec(request.url);
      const sid = sidMatch === null ? "" : decodeURIComponent(sidMatch[1]);
      // A sid this stub handed out names its account; one saved before (a resumed
      // session) carries the account after the prefix, as `FIXTURE-SID-<account>`.
      const prefix = `${authSuccess.data.sid}-`;
      const account = sidAccounts.get(sid) ?? (sid.startsWith(prefix) ? sid.slice(prefix.length) : "");
      const { total, buckets, times, videos } = libraryOf(account);

      // With `requireSid` a request that carries no `_sid` on its URL is exactly
      // what a cleared session sends, and DSM answers 119 to it.
      if (options.requireSid === true && !/[?&]_sid=[^&]+/.test(request.url)) {
        return { body: sessionExpired };
      }

      // Every Photos endpoint answers 119 when the session has been swept, or when
      // the test's control says it just was.
      if (options.control?.expire === true) {
        // One swept session: the next call is fine, as it is after a real re-login.
        options.control.expire = false;
        return { body: sessionExpired };
      }
      if (api === "SYNO.Foto.UserInfo") {
        return { body: options.expire === true ? sessionExpired : userInfoOk };
      }
      if (options.expire === true) return { body: sessionExpired };

      if (api === "SYNO.Foto.Browse.Folder" && method === "list") {
        if (options.folderError === true) return { body: { success: false, error: { code: 801 } } };
        const parentId = Number(params.get("id") ?? 0);
        const level = parentId === 0 ? TOP_FOLDERS : (CHILD_FOLDERS[parentId] ?? []);
        return {
          body: {
            success: true,
            data: {
              list: level.map((node) => ({
                id: node.id,
                name: node.name,
                parent: node.parentId,
                owner_user_id: 2,
                passphrase: "",
                shared: false,
              })),
            },
          },
        };
      }

      if (api === "SYNO.Foto.Browse.GeneralTag" && method === "list") {
        return { body: { success: true, data: { list: [{ id: TAG.id, name: TAG.name }] } } };
      }

      if (api === "SYNO.Foto.Browse.Album" && method === "list") {
        const offset = Number(params.get("offset") ?? 0);
        const limit = Number(params.get("limit") ?? 200);
        // The NAS drops every request past the first page, until a test says otherwise.
        if (offset > 0 && options.albumFailAfterFirstPage === true) {
          return { body: { success: false, error: { code: 801 } } };
        }
        return {
          body: {
            success: true,
            data: {
              // Like the NAS: one answer carries at most `limit` rows.
              list: albumRows().slice(offset, offset + limit).map((album) => ({
                id: album.id,
                name: album.name,
                item_count: album.itemCount,
                type: album.conditional === true ? "condition" : "normal",
                shared: album.shared === true,
                additional: {
                  thumbnail: {
                    unit_id: album.coverUnitId,
                    cache_key: `${album.coverUnitId}_cover`,
                    sm: "ready",
                    m: "ready",
                    xl: "ready",
                  },
                },
              })),
            },
          },
        };
      }

      if (api === "SYNO.Foto.Search.Filter" && method === "list") {
        // With a camera the NAS narrows the lenses to the ones it used (probed).
        const only = Number(JSON.parse(params.get("camera") ?? "[]")[0] ?? 0);
        const lenses = only === 0
          ? FACET_LENSES.map((lens) => ({ id: lens.id, name: lens.name }))
          : FACET_LENSES.filter((lens) => lens.cameraId === only).map((lens) => ({ id: lens.id, name: lens.name }));
        return {
          body: {
            success: true,
            data: {
              general_tag: [{ id: TAG.id, name: TAG.name }],
              person: [],
              camera: FACET_CAMERAS.map((camera) => ({ id: camera.id, name: camera.name })),
              lens: lenses,
              item_type: FACET_TYPES.map((type) => ({ id: type.id, name: type.name })),
              rating: [],
            },
          },
        };
      }

      if (api === "SYNO.Foto.Search.Search") {
        const filter = parseFilter(params);
        const found = matching(times, { ...filter, from: undefined, to: undefined, folderId: undefined, tagIds: [] }, videos);
        if (method === "count_item") return { body: { success: true, data: { count: found.length } } };
        if (method === "list_item") {
          const offset = Number(params.get("offset") ?? 0);
          const limit = Number(params.get("limit") ?? 120);
          const page = found.slice(offset, offset + limit).map((index) => itemRow(index, times[index], videos, durationMs));
          return { body: { success: true, data: { list: page } } };
        }
        return { body: auth403 };
      }

      if (api === "SYNO.Foto.Browse.Timeline") {
        const filter = parseFilter(params);
        const narrowed =
          filter.from !== undefined ||
          filter.to !== undefined ||
          filter.folderId !== undefined ||
          filter.cameraId !== undefined ||
          filter.lensId !== undefined ||
          filter.itemType !== undefined ||
          filter.tagIds.length > 0;
        if (!narrowed) return { body: timelineBody(buckets) };
        const found = matching(times, { ...filter, keyword: "" }, videos);
        return { body: filteredTimeline(times, found) };
      }

      if (api === "SYNO.Foto.Browse.Item") {
        // An album's photos: the NAS takes `album_id` as a SCALAR (docs/api-probe.md
        // §14). The array spelling is accepted and silently ignored — the whole
        // library comes back — so this stub ignores it the same way.
        const albumParam = params.get("album_id");
        const albumId = albumParam === null || albumParam === "" || albumParam.startsWith("[") ? null : albumParam;
        const passphrase = params.get("passphrase") ?? "";
        // Both at once are refused by the real NAS with 120 (docs/api-probe.md §17).
        if (albumId !== null && passphrase !== "") {
          return { body: { success: false, error: { code: 120, errors: { name: "album_id" } } } };
        }
        // A passphrase names its album on its own; a wrong one is the NAS's 610.
        const byPassphrase = passphrase === "" ? undefined : ALBUMS.find((entry) => entry.passphrase === passphrase);
        if (passphrase !== "" && byPassphrase === undefined) {
          return { body: { success: false, error: { code: 610 } } };
        }
        if (albumId !== null || byPassphrase !== undefined) {
          const album =
            albumId === null ? byPassphrase : ALBUMS.find((entry) => String(entry.id) === albumId);
          // This album has not been given its passphrase: the NAS asks for it.
          if (albumId !== null && album !== undefined && album.passphrase !== undefined) {
            return { body: { success: false, error: { code: 610 } } };
          }
          const count = album === undefined ? 0 : album.itemCount;
          if (method === "count" || method === "count_with_filter") {
            return { body: { success: true, data: { ...browseCount.data, count } } };
          }
          if (method === "list" || method === "list_with_filter") {
            const offset = Number(params.get("offset") ?? 0);
            const limit = Number(params.get("limit") ?? 120);
            const first = album?.firstIndex ?? 0;
            const end = Math.min(total, first + count);
            const from = Math.min(first + offset, end);
            const indices = rangeOf(from, limit, end);
            return {
              body: { success: true, data: { list: indices.map((index) => itemRow(index, times[index], videos, durationMs)) } },
            };
          }
        }

        const filter = parseFilter(params);
        const narrowed =
          filter.from !== undefined ||
          filter.to !== undefined ||
          filter.folderId !== undefined ||
          filter.cameraId !== undefined ||
          filter.lensId !== undefined ||
          filter.itemType !== undefined ||
          filter.tagIds.length > 0;
        const found = matching(times, { ...filter, keyword: "" }, videos);
        if (method === "count" || method === "count_with_filter") {
          return {
            body: { success: true, data: { ...browseCount.data, count: narrowed ? found.length : total } },
          };
        }
        if (method === "get_exif") {
          // The real NAS takes an ARRAY of ids and answers one entry per id.
          const ids = JSON.parse(params.get("id") ?? "[]") as number[];
          const fields =
            options.exifDate === false
              ? EXIF_FIELDS.filter((field) => field.key !== "Date and Time")
              : EXIF_FIELDS;
          return {
            body: {
              success: true,
              data: { list: ids.slice(0, 1).map((id) => ({ id, exif: fields })) },
            },
          };
        }
        if (method === "list" || method === "list_with_filter") {
          const offset = Number(params.get("offset") ?? 0);
          const limit = Number(params.get("limit") ?? 120);
          const indices = narrowed ? found.slice(offset, offset + limit) : rangeOf(offset, limit, total);
          return {
            body: { success: true, data: { list: indices.map((index) => itemRow(index, times[index], videos, durationMs)) } },
          };
        }
      }

      return { body: auth403 };
  };

  return {
    [ENDPOINT]: async (request: StubRequest) => {
      const response = await handle(request);
      const params = body()(request);
      const delay = options.control?.loginDelayMs ?? 0;
      if (delay > 0 && params.get("api") === "SYNO.API.Auth" && params.get("method") !== "logout") {
        // A slow NAS: the response comes when the test's clock passes the delay.
        return { ...response, delay };
      }
      return response;
    },

    // A thumbnail request answers base64 JPEG bytes (see test/fixtures/jpeg.ts).
    [THUMB_ENDPOINT]: (request: StubRequest) => {
      const url = request.url;
      if (!url.includes("SYNO.Foto.Thumbnail")) return { body: auth403 };
      return {
        headers: { "content-type": "text/plain;charset=utf-8" },
        body: base64Of(fakeJpeg(unitOf(url))),
      };
    },
  };
}

/** The thumbnail requests the app made: one per tile it had to fetch. */
export function thumbRequests(requests: { url: string }[]): string[] {
  return requests.filter((request) => request.url.includes("SYNO.Foto.Thumbnail")).map((request) => request.url);
}

function rangeOf(offset: number, limit: number, total: number): number[] {
  const out: number[] = [];
  for (let index = offset; index < Math.min(total, offset + limit); index++) out.push(index);
  return out;
}

/** The list requests the app made, as the offsets it asked for. */
export function listOffsets(requests: { body?: string | null }[]): number[] {
  return requests
    .filter((request) => (request.body ?? "").includes("SYNO.Foto.Browse.Item"))
    .filter((request) => (request.body ?? "").includes("method=list"))
    .map((request) => Number(new URLSearchParams(request.body ?? "").get("offset") ?? -1));
}

/** The login requests the app made (not the heartbeat, not the list). */
export function loginRequests(requests: { url: string; body?: string | null }[]) {
  return requests.filter((request) => (request.body ?? "").includes("SYNO.API.Auth"));
}

/** The param a request carried, if any (for asserting what the bar sent). */
export function paramOf(requests: { body?: string | null }[], api: string, name: string): string | undefined {
  const request = requests.find((entry) => (entry.body ?? "").includes(api) && (entry.body ?? "").includes(`${name}=`));
  if (request === undefined) return undefined;
  return new URLSearchParams(request.body ?? "").get(name) ?? undefined;
}

export const AUTH_ERROR_FIXTURES = { auth400, auth401, auth402, auth403, auth404, auth406 };
