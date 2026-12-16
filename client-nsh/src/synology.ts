// Read-only Synology Photos client. The auth path is the gateway's, line for line:
// gateway/src/dsm/client.ts login/authLogin (param order, the 403 retry with an OTP, the did),
// gateway/src/dsm/errors.ts errorForNasCode, and the PRD §5.1 copy table in gateway/src/errors.ts.
// Only the transport (fetch instead of the pooled DSM client) and the session store differ.

import type { NasConfig } from "./config";
import {
  certificateFailure,
  certificateReasonText,
  PlaintextRefusedError,
  type CertificateProblem,
  type CredentialPolicy,
} from "./security";
import { DEFAULT_SORT, sortParams, type SortKey } from "./sort";
import {
  filterParams,
  NO_FILTER,
  type FacetNode,
  type FolderNode,
  type PhotoFilter,
  type TagNode,
} from "./filter";

const ENTRY = "/webapi/entry.cgi";
const AUTH_API = "SYNO.API.Auth";
/** Recipe-verified login/logout version (architecture §4) — NOT Info's max. */
const AUTH_VERSION = 6;
const ITEM_VERSION = 7;
const TIMELINE_VERSION = 6;
const SEARCH_VERSION = 7;
const FOLDER_VERSION = 2;
const FILTER_VERSION = 4;
const TAG_VERSION = 2;
const ALBUM_VERSION = 5;
/** How many albums one `Browse.Album list` answer carries at most. */
const ALBUM_PAGE = 200;
const DOWNLOAD_VERSION = 2;
const THUMB_VERSION = 2;
const USER_INFO_VERSION = 1;
const DEVICE_NAME = "SynPhoNeo";
const USER_AGENT = "SynPhoNeo-Native";

/**
 * How long the NAS may take to answer one API call (login, list, heartbeat) before
 * the app gives up. Generous: a NAS may be waking a disk that has been idle.
 */
export const REQUEST_TIMEOUT_MS = 30_000;
/** A thumbnail is small and the grid asks for many, so it gives up sooner. */
export const THUMB_TIMEOUT_MS = 10_000;

/**
 * What a page asks the NAS to add to each row. `video_meta` only comes back for
 * videos (its `duration` is in milliseconds; `duration` as a field of its own
 * is refused with 120), and costs nothing for photos.
 */
export const PAGE_ADDITIONAL = ["thumbnail", "resolution", "orientation", "video_meta"];

export type ThumbSize = "sm" | "m" | "xl";

/**
 * One album, as `Browse.Album list` reports it (probed 2026-12-08, docs/api-probe.md
 * §11): a name, its item count, and a cover thumbnail addressed exactly like a
 * photo's — a unit id and a cache key, served by `SYNO.Foto.Thumbnail get`.
 */
export interface AlbumNode {
  id: number;
  name: string;
  /**
   * `shared: true` on the album row: someone shared it and it carries a
   * passphrase (docs/api-probe.md §17). The row also hands the passphrase out in
   * plain text; this client never reads it — the user types it, once per session.
   */
  shared?: boolean;
  /** What the album holds; the NAS counts it itself. */
  itemCount: number;
  /** The cover's thumbnail unit id; undefined when the album has no cover yet. */
  coverUnitId?: number;
  coverCacheKey?: string;
}

/**
 * What `albums()` read of the NAS's album list. `stoppedBy` is set when a later page
 * failed: the albums here are real, but the list is not the whole library.
 */
export interface AlbumList {
  albums: AlbumNode[];
  stoppedBy?: Error;
}

export interface PhotoItem {
  id: number;
  filename: string;
  type: "photo" | "video" | "live";
  /** Seconds since the epoch, as the NAS reports it. */
  takenAt: number;
  /** The thumbnail unit id: SYNO.Foto.Thumbnail takes this, not the item id. */
  unitId: number;
  cacheKey: string;
  ready: { sm: boolean; m: boolean; xl: boolean };
  /** The pixel size the NAS reports, when the row carried `resolution`. */
  width?: number;
  height?: number;
  /** The folder the photo is filed in, as the row reports `folder_id`. */
  folderId?: number;
  /** A video's length in milliseconds, from `additional.video_meta.duration`. */
  durationMs?: number;
  /** A video's container and codec, as the NAS indexed them (`mp4` / `h264`). */
  container?: string;
  codec?: string;
}

export class SynologyError extends Error {
  readonly code?: number;

  constructor(code: number | undefined, message: string) {
    super(message);
    this.name = "SynologyError";
    this.code = code;
  }
}

/**
 * The address answered nothing DSM would answer: a wrong host or port, another
 * service on that port, or a certificate the system does not trust. It is the
 * address the form has to change, so it is its own kind of failure.
 */
export class UnreachableError extends SynologyError {
  constructor(message: string) {
    super(undefined, message);
    this.name = "UnreachableError";
  }
}

/**
 * A certificate the system would not accept. It is its own failure because the answer
 * is its own: the machine's certificate is not trusted, for one of a few reasons — and
 * never "use http instead", which would put the password on the wire in the clear.
 */
export class CertificateError extends UnreachableError {
  readonly problem: CertificateProblem;

  constructor(problem: CertificateProblem) {
    super(`这台 NAS 的证书不受信任：${certificateReasonText(problem)}`);
    this.name = "CertificateError";
    this.problem = problem;
  }
}

/**
 * A request that got no answer, in the form's words: what to change, without the
 * system's raw error text (that belongs in the log, not in the form).
 */
function unreachableCopy(detail: string): string {
  console.error(`[net] ${detail}`);
  return "连不上这台 NAS。检查地址与端口，或确认 NAS 已经开机。";
}

/** A NAS Auth error (400–407 class), carrying the gateway's status and copy. */
export class AuthError extends SynologyError {
  readonly status: number;

  constructor(nasCode: number, message: string, status: number = nasCode) {
    super(nasCode, message);
    this.name = "AuthError";
    this.status = status;
  }
}

/** NAS error 119 (sid 失效) → the gateway's 401, which the browser answers with a re-login. */
export class SessionExpiredError extends SynologyError {
  constructor() {
    super(119, "登录已过期，请重新登录");
    this.name = "SessionExpiredError";
  }
}

/**
 * NAS error 610: a shared album needs its passphrase, or was given the wrong one
 * (docs/api-probe.md §17 — the same code for "needed" and "wrong").
 */
export class PassphraseError extends SynologyError {
  constructor() {
    super(610, "密码不对，再试一次");
    this.name = "PassphraseError";
  }
}

/**
 * The NAS accepted the connection and then stopped answering: the request's own
 * deadline passed. It is its own failure, not an `UnreachableError` (an address that
 * answered, but not like DSM) and not a `CertificateError`: the way on is to check
 * that the NAS is awake, then retry.
 */
export class NasTimeoutError extends SynologyError {
  constructor() {
    super(undefined, "NAS 没有响应（等待超时）。请确认 NAS 已开机并连上网络，然后重试。");
    this.name = "NasTimeoutError";
  }
}

/**
 * Runs one request under a deadline. The fetch is aborted at the deadline, and the
 * timer also settles the race, so a runtime or a stub that ignores the signal still
 * ends the wait instead of leaving the screen loading.
 *
 * `cancel` is the caller's own signal (a page the window left): it aborts the same
 * controller, so that request ends the way the caller expects and is not a timeout.
 */
export async function runBeforeDeadline<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  onTimeout: () => Error,
  cancel?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const forward = () => controller.abort();
  if (cancel?.aborted === true) controller.abort();
  else cancel?.addEventListener("abort", forward);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(onTimeout());
    }, timeoutMs);
  });
  const work = run(controller.signal);
  // The loser of the race still settles: never an unhandled rejection.
  void work.catch(() => undefined);
  try {
    return await Promise.race([work, expired]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    cancel?.removeEventListener("abort", forward);
  }
}

/** PRD §5.1 copy table — verbatim from gateway/src/errors.ts. */
export const AUTH_COPY: Readonly<Record<number, string>> = {
  400: "账号或密码不对",
  401: "这个账号被停用了",
  402: "这个账号没有 Photos 权限",
  403: "需要两步验证码",
  404: "验证码不对",
  406: "这个账号强制两步验证，请填验证码",
  407: "这个 IP 被 NAS 封了，去 DSM 控制面板解封",
};

const UNKNOWN_LOGIN_COPY = "登录失败，请稍后重试";

/** gateway/src/errors.ts `authErrorFor`. */
export function authErrorFor(nasCode: number): AuthError {
  const copy = AUTH_COPY[nasCode];
  if (copy !== undefined) return new AuthError(nasCode, copy);
  return new AuthError(nasCode, UNKNOWN_LOGIN_COPY, 502);
}

const ERROR_TEXT: Record<number, string> = {
  101: "API 不存在",
  102: "接口不存在",
  103: "接口方法不存在",
  104: "API 版本不对",
  105: "账号没有 Synology Photos 权限",
  107: "账号被 DSM 暂时限制，请稍后再试",
  801: "账号没有权限",
};

/**
 * The original file's URL: `SYNO.Foto.Download download` keyed on the unit id, the
 * probed spelling (docs/api-probe.md) — a GET with the sid in the query serves the
 * bytes straight to whatever opens it.
 */
export function originalUrl(base: string, sid: string, item: PhotoItem): string {
  const query = [
    "api=SYNO.Foto.Download",
    `version=${DOWNLOAD_VERSION}`,
    "method=download",
    `unit_id=${encodeURIComponent(JSON.stringify([item.unitId]))}`,
    `_sid=${encodeURIComponent(sid)}`,
  ].join("&");
  return `${base}${ENTRY}?${query}`;
}

/**
 * An album's cover: the same thumbnail endpoint as a photo's, with the cover's own
 * unit id (`type=unit`, probed: HTTP 200 `image/jpeg`; `type=album` is a 404 on this
 * DSM, so the spelling matters).
 */
export function albumCoverUrl(
  base: string,
  sid: string,
  album: AlbumNode,
  size: ThumbSize = "m",
): string {
  if (album.coverUnitId === undefined) return "";
  const query = [
    "api=SYNO.Foto.Thumbnail",
    `version=${THUMB_VERSION}`,
    "method=get",
    `id=${album.coverUnitId}`,
    `cache_key=${encodeURIComponent(album.coverCacheKey ?? "")}`,
    "type=unit",
    `size=${size}`,
    `_sid=${encodeURIComponent(sid)}`,
  ].join("&");
  return `${base}${ENTRY}?${query}`;
}

/** Thumbnail URL. The session id rides in the query, as the NAS requires for binary endpoints. */
export function thumbUrl(base: string, sid: string, item: PhotoItem, size: ThumbSize): string {
  const query = [
    "api=SYNO.Foto.Thumbnail",
    `version=${THUMB_VERSION}`,
    "method=get",
    `id=${item.unitId}`,
    `cache_key=${encodeURIComponent(item.cacheKey)}`,
    "type=unit",
    `size=${size}`,
    `_sid=${encodeURIComponent(sid)}`,
  ].join("&");
  return `${base}${ENTRY}?${query}`;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

interface OfficialRow {
  id?: unknown;
  filename?: unknown;
  type?: unknown;
  time?: unknown;
  folder_id?: unknown;
  additional?: {
    thumbnail?: { cache_key?: unknown; unit_id?: unknown; sm?: unknown; m?: unknown; xl?: unknown };
    resolution?: { width?: unknown; height?: unknown };
    video_meta?: {
      duration?: unknown;
      container_type?: unknown;
      video_codec?: unknown;
      resolution_x?: unknown;
      resolution_y?: unknown;
    } | null;
  } | null;
}

/** One Browse.Item row → PhotoItem. */
export function mapRow(row: unknown): PhotoItem {
  const source = (row ?? {}) as OfficialRow;
  const thumb = source.additional?.thumbnail;
  const ready = (status: unknown) => status === "ready";
  const type = source.type === "video" || source.type === "live" ? source.type : "photo";
  const meta = source.additional?.video_meta;
  // Only videos carry it: a photo's row has none, so nothing is invented for it.
  const video =
    meta === null || meta === undefined
      ? undefined
      : {
          duration: asNumber(meta.duration),
          container_type: asString(meta.container_type) || undefined,
          video_codec: asString(meta.video_codec) || undefined,
        };
  return {
    id: asNumber(source.id) ?? 0,
    filename: asString(source.filename),
    type,
    takenAt: asNumber(source.time) ?? 0,
    unitId: asNumber(thumb?.unit_id) ?? 0,
    cacheKey: asString(thumb?.cache_key),
    ready: {
      sm: ready(thumb?.sm),
      m: ready(thumb?.m),
      xl: ready(thumb?.xl),
    },
    width: asNumber(source.additional?.resolution?.width),
    height: asNumber(source.additional?.resolution?.height),
    folderId: asNumber(source.folder_id),
    durationMs: video === undefined ? undefined : video.duration,
    container: video?.container_type,
    codec: video?.video_codec,
  };
}

/**
 * The word `SYNO.Foto.Search.Search` gets. The NAS reads `keyword` as a typed
 * value, not as text: an all-digit word is refused with
 * `120 keyword reason=type` (probed 2026-12-14 against DSM 7.4: `keyword=2026`
 * → 120, `keyword=2026 ` → count 531). One trailing space is what turns the
 * digits back into a string; it does not change what matches. Every other word
 * goes out trimmed, as typed.
 */
export function searchTerm(keyword: string): string {
  const term = keyword.trim();
  return /^\d+$/.test(term) ? `${term} ` : term;
}

/** The login form's parameters, in the gateway's order: account, passwd, format, then extras. */
export function loginParams(
  account: string,
  password: string,
  extra: Record<string, string>,
): Record<string, string> {
  return { account, passwd: password, format: "sid", ...extra };
}

export interface MonthBucket {
  year: number;
  month: number;
  count: number;
  /** Day buckets the count was summed from; `buckets()` fills it, a first page does not. */
  days?: number;
  /** The month's earliest day's start and latest day's end, in seconds. */
  firstAt?: number;
  lastAt?: number;
}

export interface LoginRequest {
  password: string;
  otp?: string;
  deviceId?: string;
}

export interface LoginResult {
  sid: string;
  did?: string;
}

export class SynologyPhotos {
  private sid: string;
  private did: string | undefined;
  private readonly timeoutMs: number;

  constructor(
    private readonly config: NasConfig,
    session: { sid?: string; did?: string; timeoutMs?: number } = {},
    /**
     * Asked before a password leaves the app, and only then: an http:// address, and a
     * host the user has not confirmed, is refused here rather than in a screen.
     */
    private readonly credentials?: CredentialPolicy,
  ) {
    this.sid = session.sid ?? "";
    this.did = session.did;
    this.timeoutMs = session.timeoutMs ?? REQUEST_TIMEOUT_MS;
  }

  get baseUrl(): string {
    return this.config.url;
  }

  get account(): string {
    return this.config.account;
  }

  get sessionId(): string {
    return this.sid;
  }

  get deviceId(): string | undefined {
    return this.did;
  }

  get pageSize(): number {
    return this.config.pageSize ?? 120;
  }

  /**
   * gateway/src/dsm/client.ts `login`: with a remembered device id, device_id + device_name and
   * no otp_code; a device token DSM rejects while still demanding OTP (403) is retried exactly
   * once with the submitted OTP — never brute-forced.
   */
  async login(request: LoginRequest): Promise<LoginResult> {
    // One gate for every way in: a password over an unconfirmed http:// link never
    // reaches `fetch`, and no screen has to remember the rule.
    if (this.credentials !== undefined && !this.credentials.allows(this.config.url)) {
      throw new PlaintextRefusedError();
    }
    if (request.deviceId !== undefined) {
      try {
        return await this.authLogin(request.password, {
          device_id: request.deviceId,
          device_name: DEVICE_NAME,
        });
      } catch (error) {
        if (request.otp !== undefined && error instanceof AuthError && error.code === 403) {
          return await this.authLogin(request.password, {
            enable_device_token: "yes",
            device_name: DEVICE_NAME,
            otp_code: request.otp,
          });
        }
        throw error;
      }
    }

    return await this.authLogin(request.password, {
      enable_device_token: "yes",
      device_name: DEVICE_NAME,
      ...(request.otp !== undefined ? { otp_code: request.otp } : {}),
    });
  }

  /** The gateway's `authLogin`. */
  private async authLogin(
    password: string,
    extra: Record<string, string>,
  ): Promise<LoginResult> {
    const data = (await this.request(
      AUTH_API,
      AUTH_VERSION,
      "login",
      loginParams(this.config.account, password, extra),
      false,
    )) as { sid?: unknown; did?: unknown } | null;

    const sid = asString((data ?? {}).sid);
    if (sid === "") throw new SynologyError(undefined, "登录失败，请稍后重试");
    this.sid = sid;
    const did = asString((data ?? {}).did);
    if (did !== "") this.did = did;
    return { sid, did: did === "" ? undefined : did };
  }

  /** The lightest read there is (`UserInfo me`), used only to watch DSM's idle sweep. */
  async heartbeat(): Promise<void> {
    await this.request("SYNO.Foto.UserInfo", USER_INFO_VERSION, "me", {});
  }

  /**
   * Month buckets of the whole library. `Browse.Timeline get` answers per DAY, in
   * page chunks (`data.section[].list[]`), so they are flattened, deduped by day
   * and summed per month — the gateway's mapping (gateway/src/mapping/buckets.ts).
   */
  async buckets(filter: PhotoFilter = NO_FILTER): Promise<MonthBucket[]> {
    const extra = filterParams(filter);
    const method = Object.keys(extra).length > 0 ? "get_with_filter" : "get";
    const data = (await this.request("SYNO.Foto.Browse.Timeline", TIMELINE_VERSION, method, {
      offset: "0",
      limit: "10000",
      ...extra,
    })) as { section?: unknown } | null;

    const sections = (data ?? {}).section;
    const months = new Map<string, MonthBucket>();
    const days = new Set<string>();
    if (Array.isArray(sections)) {
      for (const chunk of sections as { list?: unknown }[]) {
        const list = chunk?.list;
        if (!Array.isArray(list)) continue;
        for (const entry of list as { year?: unknown; month?: unknown; day?: unknown; item_count?: unknown }[]) {
          const year = asNumber(entry?.year);
          const month = asNumber(entry?.month);
          if (year === undefined || month === undefined) continue;
          const day = asNumber(entry?.day) ?? 0;
          const dayKey = `${year}-${month}-${day}`;
          if (days.has(dayKey)) continue;
          days.add(dayKey);
          const count = asNumber(entry?.item_count) ?? 0;
          // The day's own span, which is what a month's earliest and latest day are
          // made of: local midnight to the second before the next one.
          const startAt = Date.UTC(year, month - 1, Math.max(1, day)) / 1000;
          const endAt = startAt + 86_399;
          const monthKey = `${year}-${month}`;
          const known = months.get(monthKey);
          if (known === undefined) {
            months.set(monthKey, { year, month, count, days: 1, firstAt: startAt, lastAt: endAt });
          } else {
            known.count += count;
            known.days = (known.days ?? 0) + 1;
            known.firstAt = Math.min(known.firstAt ?? startAt, startAt);
            known.lastAt = Math.max(known.lastAt ?? endAt, endAt);
          }
        }
      }
    }
    return [...months.values()].sort((a, b) => (b.year !== a.year ? b.year - a.year : b.month - a.month));
  }

  async count(filter: PhotoFilter = NO_FILTER): Promise<number> {
    const extra = filterParams(filter);
    const method = Object.keys(extra).length > 0 ? "count_with_filter" : "count";
    const data = (await this.request("SYNO.Foto.Browse.Item", ITEM_VERSION, method, extra)) as
      | { count?: unknown }
      | null;
    return asNumber((data ?? {}).count) ?? 0;
  }

  async page(
    offset: number,
    limit: number,
    filter: PhotoFilter = NO_FILTER,
    sort: SortKey = DEFAULT_SORT,
    signal?: AbortSignal,
  ): Promise<PhotoItem[]> {
    const extra = filterParams(filter);
    const method = Object.keys(extra).length > 0 ? "list_with_filter" : "list";
    const data = (await this.request(
      "SYNO.Foto.Browse.Item",
      ITEM_VERSION,
      method,
      {
        offset: String(offset),
        limit: String(limit),
        ...sortParams(sort),
        additional: JSON.stringify(PAGE_ADDITIONAL),
        ...extra,
      },
      true,
      signal,
    )) as { list?: unknown } | null;

    const list = (data ?? {}).list;
    if (!Array.isArray(list)) throw new SynologyError(undefined, "NAS 返回的列表格式不对");
    return list.map(mapRow);
  }

  /** Keyword mode is a different API, and it is slow (2–5 s on the real NAS). */
  async searchCount(keyword: string): Promise<number> {
    const data = (await this.request("SYNO.Foto.Search.Search", SEARCH_VERSION, "count_item", {
      keyword: searchTerm(keyword),
    })) as { count?: unknown } | null;
    return asNumber((data ?? {}).count) ?? 0;
  }

  async searchPage(offset: number, limit: number, keyword: string): Promise<PhotoItem[]> {
    const data = (await this.request("SYNO.Foto.Search.Search", SEARCH_VERSION, "list_item", {
      keyword: searchTerm(keyword),
      offset: String(offset),
      limit: String(limit),
      additional: JSON.stringify(PAGE_ADDITIONAL),
    })) as { list?: unknown } | null;

    const list = (data ?? {}).list;
    if (!Array.isArray(list)) throw new SynologyError(undefined, "NAS 返回的搜索结果格式不对");
    return list.map(mapRow);
  }

  /**
   * One level of folders (the NAS reads a folder filter recursively, so the tree is
   * only for choosing). Probed 2026-12-08: rows carry `id`, `name` (the full path),
   * `parent` and no `item_count` — a node's number has to be counted, see
   * `folderCount`.
   */
  async folders(parentId = 0): Promise<FolderNode[]> {
    const data = (await this.request("SYNO.Foto.Browse.Folder", FOLDER_VERSION, "list", {
      id: String(parentId),
      offset: "0",
      limit: "200",
    })) as { list?: unknown } | null;

    const list = (data ?? {}).list;
    if (!Array.isArray(list)) throw new SynologyError(undefined, "NAS 返回的文件夹列表格式不对");
    const nodes: FolderNode[] = [];
    for (const entry of list as { id?: unknown; name?: unknown; parent?: unknown }[]) {
      const id = asNumber(entry?.id);
      if (id === undefined) continue;
      nodes.push({ id, name: asString(entry?.name), parentId: asNumber(entry?.parent) ?? parentId });
    }
    return nodes;
  }

  /** A folder's photos, subfolders included — what selecting it shows in the grid. */
  async folderCount(folderId: number): Promise<number> {
    return await this.count({ ...NO_FILTER, folderId });
  }

  /**
   * The camera / lens / type facets and their options, from `Search.Filter list`
   * (probed 2026-12-08, docs/api-probe.md §10). With a camera, the NAS itself
   * narrows `lens` to the lenses that camera used — the linkage is server side.
   * Options carry no counts: those are separate `count_with_filter` calls.
   */
  async facets(cameraId?: number): Promise<{ cameras: FacetNode[]; lenses: FacetNode[]; types: FacetNode[] }> {
    const params: Record<string, string> = {};
    if (cameraId !== undefined) params.camera = JSON.stringify([cameraId]);
    const data = (await this.request("SYNO.Foto.Search.Filter", FILTER_VERSION, "list", params)) as {
      camera?: unknown;
      lens?: unknown;
      item_type?: unknown;
    } | null;

    const read = (value: unknown): FacetNode[] => {
      if (!Array.isArray(value)) return [];
      const out: FacetNode[] = [];
      for (const entry of value as { id?: unknown; name?: unknown }[]) {
        const id = asNumber(entry?.id);
        if (id === undefined) continue;
        out.push({ id, name: asString(entry?.name) });
      }
      return out;
    };
    return {
      cameras: read(data?.camera),
      lenses: read(data?.lens),
      types: read(data?.item_type),
    };
  }

  /**
   * The albums `Browse.Album list` reports. Probed 2026-12-08 (docs/api-probe.md §14):
   * name, the NAS's own `item_count`, and a cover thumbnail shaped exactly like a
   * photo's. What is inside one is `albumPage` below.
   *
   * One answer carries at most `ALBUM_PAGE` rows, so a library with more albums takes
   * several: the loop asks the next offset until the NAS answers short, and hands the
   * albums back in the order the NAS gave them. A later page that fails does not empty
   * the list — the albums already read stay, and `stoppedBy` says why the rest is not
   * here.
   */
  async albums(): Promise<AlbumList> {
    const out: AlbumNode[] = [];
    for (let offset = 0; ; offset += ALBUM_PAGE) {
      let list: unknown;
      try {
        const data = (await this.request("SYNO.Foto.Browse.Album", ALBUM_VERSION, "list", {
          offset: String(offset),
          limit: String(ALBUM_PAGE),
          additional: JSON.stringify(["thumbnail"]),
        })) as { list?: unknown } | null;
        list = (data ?? {}).list;
      } catch (error) {
        // Nothing read yet is not a list, so the first page's failure is the whole read.
        if (offset === 0) throw error;
        // A swept session is the app's business, not a short list.
        if (error instanceof SessionExpiredError) throw error;
        return { albums: out, stoppedBy: error instanceof Error ? error : new SynologyError(undefined, String(error)) };
      }
      if (!Array.isArray(list)) {
        const bad = new SynologyError(undefined, "NAS 返回的相册列表格式不对");
        if (offset === 0) throw bad;
        return { albums: out, stoppedBy: bad };
      }
      const before = out.length;
      for (const entry of list as {
        id?: unknown;
        name?: unknown;
        item_count?: unknown;
        shared?: unknown;
        additional?: { thumbnail?: { unit_id?: unknown; cache_key?: unknown } } | null;
      }[]) {
        const id = asNumber(entry?.id);
        if (id === undefined) continue;
        const thumb = entry?.additional?.thumbnail;
        out.push({
          id,
          name: asString(entry?.name),
          shared: entry?.shared === true,
          itemCount: asNumber(entry?.item_count) ?? 0,
          coverUnitId: asNumber(thumb?.unit_id),
          coverCacheKey: asString(thumb?.cache_key) || undefined,
        });
      }
      // A short page is the last one, and a page that adds nothing stops a NAS that
      // ignores `offset` from asking for ever.
      if (list.length < ALBUM_PAGE || out.length === before) return { albums: out };
    }
  }

  /**
   * One page of an album's photos. Probed 2026-12-08 (docs/api-probe.md §14): the
   * same `Browse.Item list` the timeline uses, with `album_id` as a **scalar**. The
   * array spelling (`album_id=[8]`) is accepted and silently ignored — it answers the
   * whole library, which is exactly what made an earlier round call this impossible;
   * `count` with the scalar answers the album's own `item_count` (199 of 87,733).
   */
  async albumPage(
    albumId: number,
    offset: number,
    limit: number,
    sort: SortKey = DEFAULT_SORT,
    /**
     * A shared album's passphrase, when the NAS asked for one (error 610). Then it
     * is sent INSTEAD of `album_id` — the two together are refused with 120
     * (docs/api-probe.md §17) — and it names the same album: 199 of 87,734 rows.
     * Never an empty string: that one is silently taken as the whole library.
     */
    passphrase?: string,
  ): Promise<PhotoItem[]> {
    const target: Record<string, string> =
      passphrase === undefined || passphrase === ""
        ? { album_id: String(albumId) }
        : { passphrase };
    const data = (await this.request("SYNO.Foto.Browse.Item", ITEM_VERSION, "list", {
      ...target,
      offset: String(offset),
      limit: String(limit),
      ...sortParams(sort),
      additional: JSON.stringify(PAGE_ADDITIONAL),
    })) as { list?: unknown } | null;

    const list = (data ?? {}).list;
    if (!Array.isArray(list)) throw new SynologyError(undefined, "NAS 返回的相册内容格式不对");
    return list.map(mapRow);
  }

  /** General tags, for the tag filter. Empty on a library nobody tagged. */
  async tags(): Promise<TagNode[]> {
    const data = (await this.request("SYNO.Foto.Browse.GeneralTag", TAG_VERSION, "list", {
      offset: "0",
      limit: "100",
    })) as { list?: unknown } | null;

    const list = (data ?? {}).list;
    if (!Array.isArray(list)) return [];
    const tags: TagNode[] = [];
    for (const entry of list as { id?: unknown; name?: unknown }[]) {
      const id = asNumber(entry?.id);
      if (id === undefined) continue;
      tags.push({ id, name: asString(entry?.name) });
    }
    return tags;
  }

  /** The lightbox's EXIF: `get_exif` takes an ARRAY id (a scalar answers empty). */
  async exif(itemId: number): Promise<Record<string, string>> {
    const data = (await this.request("SYNO.Foto.Browse.Item", ITEM_VERSION, "get_exif", {
      id: JSON.stringify([itemId]),
    })) as { list?: unknown } | null;

    const list = (data ?? {}).list;
    const fields: Record<string, string> = {};
    if (!Array.isArray(list)) return fields;
    for (const entry of list as { exif?: unknown }[]) {
      const rows = entry?.exif;
      if (!Array.isArray(rows)) continue;
      for (const pair of rows as { key?: unknown; value?: unknown }[]) {
        const key = asString(pair?.key);
        const value = typeof pair?.value === "string" ? pair.value : String(pair?.value ?? "");
        if (key !== "" && value !== "") fields[key] = value;
      }
    }
    return fields;
  }

  /** Best-effort: the NAS drops the sid; the app drops its copy either way. */
  async logout(): Promise<void> {
    await this.request(AUTH_API, AUTH_VERSION, "logout", {});
  }

  /** One JSON call. 119 and Auth codes are mapped exactly as `errorForNasCode` maps them. */
  private async request(
    api: string,
    version: number,
    method: string,
    params: Record<string, string>,
    signedIn = true,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const body = new URLSearchParams({ api, version: String(version), method, ...params });
    const query = signedIn && this.sid !== "" ? `?_sid=${encodeURIComponent(this.sid)}` : "";

    let envelope: { success?: unknown; data?: unknown; error?: { code?: unknown } };
    try {
      envelope = await runBeforeDeadline(
        async (deadline) => {
          const response = await fetch(`${this.config.url}${ENTRY}${query}`, {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              "User-Agent": USER_AGENT,
            },
            body: body.toString(),
            signal: deadline,
          });
          try {
            return await response.json();
          } catch {
            // A port another service owns, or a proxy page: not DSM's JSON envelope.
            throw new UnreachableError(`这个地址回答的不是 DSM（HTTP ${response.status}）：检查端口`);
          }
        },
        this.timeoutMs,
        () => new NasTimeoutError(),
        signal,
      );
    } catch (error) {
      // A page the window has scrolled away from: the caller cancelled it, and it is
      // not a failure to show.
      if (signal?.aborted) throw error;
      // The deadline, or an answer that was not DSM's: both already name the failure.
      if (error instanceof SynologyError) throw error;
      const detail = error instanceof Error ? error.message : String(error);
      const problem = certificateFailure(detail);
      if (problem !== null) throw new CertificateError(problem);
      throw new UnreachableError(unreachableCopy(detail));
    }

    if (envelope.success === true) return envelope.data ?? null;

    const code = asNumber(envelope.error?.code);
    if (code === 119) throw new SessionExpiredError();
    if (code === 610) throw new PassphraseError();
    if (api === AUTH_API) throw authErrorFor(code ?? 0);
          throw new SynologyError(code, code === undefined ? "NAS 没有正常回应" : (ERROR_TEXT[code] ?? `NAS 错误 ${code}`));
  }
}
