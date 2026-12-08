// Minimal read-only Synology Photos client: login, count, page of the timeline,
// and thumbnail URLs. Follows the endpoints verified in the web version's
// API_MAP (SYNO.API.Auth v6, SYNO.Foto.Browse.Item v7, SYNO.Foto.Thumbnail v2).

import type { NasConfig } from "./config";

const ENTRY = "/webapi/entry.cgi";
const AUTH_VERSION = 6;
const ITEM_VERSION = 7;
const THUMB_VERSION = 2;
const USER_AGENT = "SynPhoNeo-Native";

export const PAGE_ADDITIONAL = ["thumbnail", "resolution", "orientation"];

export type ThumbSize = "sm" | "m" | "xl";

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
}

export class SynologyError extends Error {
  readonly code?: number;

  constructor(code: number | undefined, message: string) {
    super(message);
    this.name = "SynologyError";
    this.code = code;
  }
}

const ERROR_TEXT: Record<number, string> = {
  101: "API 不存在",
  102: "接口不存在",
  103: "接口方法不存在",
  104: "API 版本不对",
  105: "账号没有 Synology Photos 权限",
  106: "登录超时",
  107: "账号被 DSM 暂时限制，请稍后再试",
  119: "登录已失效",
  400: "账号或密码错误",
  401: "账号或密码错误",
  402: "账号被停用",
  403: "需要两步验证码（配置里加 otp）",
  404: "两步验证码不对",
  407: "IP 被封禁",
  801: "账号没有权限",
};

function describe(code: number | undefined): string {
  if (code === undefined) return "NAS 返回了无法识别的响应";
  return ERROR_TEXT[code] ?? `NAS 错误 ${code}`;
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
  additional?: {
    thumbnail?: { cache_key?: unknown; unit_id?: unknown; sm?: unknown; m?: unknown; xl?: unknown };
  } | null;
}

/** One Browse.Item row → PhotoItem. Rows without a thumbnail unit are kept but never shown. */
export function mapRow(row: unknown): PhotoItem {
  const source = (row ?? {}) as OfficialRow;
  const thumb = source.additional?.thumbnail;
  const ready = (status: unknown) => status === "ready";
  const type = source.type === "video" || source.type === "live" ? source.type : "photo";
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
  };
}

export class SynologyPhotos {
  private sid = "";

  constructor(private readonly config: NasConfig) {}

  get baseUrl(): string {
    return this.config.url;
  }

  get sessionId(): string {
    return this.sid;
  }

  get pageSize(): number {
    return this.config.pageSize ?? 120;
  }

  async login(): Promise<void> {
    const data = (await this.request("SYNO.API.Auth", AUTH_VERSION, "login", {
      format: "sid",
      account: this.config.account,
      passwd: this.config.password,
      enable_device_token: "yes",
      device_name: "SynPhoNeo",
      ...(this.config.otp !== undefined ? { otp_code: this.config.otp } : {}),
    }, false)) as { sid?: unknown } | null;

    const sid = asString((data ?? {}).sid);
    if (sid === "") throw new SynologyError(undefined, "登录成功但没有拿到 session");
    this.sid = sid;
  }

  async count(): Promise<number> {
    const data = (await this.request("SYNO.Foto.Browse.Item", ITEM_VERSION, "count", {})) as
      | { count?: unknown }
      | null;
    return asNumber((data ?? {}).count) ?? 0;
  }

  async page(offset: number, limit: number): Promise<PhotoItem[]> {
    const data = (await this.request("SYNO.Foto.Browse.Item", ITEM_VERSION, "list", {
      offset: String(offset),
      limit: String(limit),
      sort_by: "takentime",
      sort_direction: "desc",
      additional: JSON.stringify(PAGE_ADDITIONAL),
    })) as { list?: unknown } | null;

    const list = (data ?? {}).list;
    if (!Array.isArray(list)) throw new SynologyError(undefined, "NAS 返回的列表格式不对");
    return list.map(mapRow);
  }

  /** One JSON call, with a single re-login on 119 (the session expired). */
  private async request(
    api: string,
    version: number,
    method: string,
    params: Record<string, string>,
    allowRetry = true,
  ): Promise<unknown> {
    const body = new URLSearchParams({ api, version: String(version), method, ...params });
    const query = this.sid === "" ? "" : `?_sid=${encodeURIComponent(this.sid)}`;

    let response: Response;
    try {
      response = await fetch(`${this.config.url}${ENTRY}${query}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": USER_AGENT,
        },
        body: body.toString(),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new SynologyError(undefined, `连不上 NAS（${detail}）`);
    }

    let envelope: { success?: unknown; data?: unknown; error?: { code?: unknown } };
    try {
      envelope = await response.json();
    } catch {
      throw new SynologyError(undefined, `NAS 返回的不是 JSON（HTTP ${response.status}）`);
    }

    if (envelope.success === true) return envelope.data ?? null;

    const code = asNumber(envelope.error?.code);
    if (code === 119 && allowRetry && api !== "SYNO.API.Auth") {
      await this.login();
      return this.request(api, version, method, params, false);
    }
    throw new SynologyError(code, describe(code));
  }
}
