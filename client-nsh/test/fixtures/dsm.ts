// DSM stubs for the acceptance pipeline: one entry per endpoint the client uses,
// answered from test/fixtures/*.json. The shapes there follow the real NAS
// responses (API_MAP.md / PRD §8.3); the values are fixtures — no real address,
// account, sid or did lives in this directory.
//
// `open(entry, { network })` is NSH's stub layer for fetch (see
// https://nsh.dev/docs/testing-and-trace, "Stubbing the network"); `app.fake()`
// is for native modules, not for HTTP, so the network option is what a DSM call
// is stubbed with.

import authSuccess from "./auth-success.json";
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

/** The code the stub accepts, and the one a test types. */
export const OTP_CODE = "123456";
export const WRONG_OTP_CODE = "000000";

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
  | "bad-password";

export interface StubOptions {
  auth?: AuthScenario;
  /** Items the library reports. */
  total?: number;
  /** Month buckets the timeline answers with (default: the real distribution captured on 2026-12-08). */
  buckets?: readonly { year: number; month: number; count: number }[];
  /** Answer 119 to every Photos call: the session was swept. */
  expire?: boolean;
}

/** `Browse.Timeline get`: day entries inside page chunks, as the real NAS sends them. */
function timelineBody(buckets: readonly { year: number; month: number; count: number }[]) {
  const days = buckets.map((bucket) => ({
    year: bucket.year,
    month: bucket.month,
    day: 1,
    item_count: bucket.count,
  }));
  return { success: true, data: { section: [{ limit: days.length, list: days }] } };
}

interface StubRequest {
  body?: string | null;
}

/** One Browse.Item row, in the shape of test/fixtures/browse-item-list.json. */
function itemRow(index: number) {
  const unit = 900000 + index;
  return {
    id: 800000 + index,
    filename: `IMG_${String(index + 1).padStart(5, "0")}.jpg`,
    type: "photo",
    time: 1_700_000_000 - index * 3600,
    additional: {
      thumbnail: {
        unit_id: unit,
        cache_key: `${unit}_${1_700_000_000 - index * 3600}`,
        sm: "ready",
        m: "ready",
        xl: "ready",
        orientation: 1,
        resolution: { width: 4032, height: 3024 },
      },
    },
  };
}

/** A page of the list; ids and times follow the fixture row's shape. */
export function itemPage(offset: number, limit: number, total: number) {
  const list = [];
  for (let i = offset; i < Math.min(total, offset + limit); i++) list.push(itemRow(i));
  return list;
}

function body() {
  return (request: StubRequest) => new URLSearchParams(request.body ?? "");
}

/**
 * The four endpoints the client talks to. A handler may answer by request, so a
 * test can drive the multi-step flows (403 → code → sid) without a real NAS.
 */
export function dsmRoutes(options: StubOptions = {}) {
  const scenario = options.auth ?? "otp";
  const total = options.total ?? 20_000;

  return {
    [ENDPOINT]: (request: StubRequest) => {
      const params = body()(request);
      const api = params.get("api");
      const method = params.get("method");

      if (api === "SYNO.API.Auth") {
        if (scenario === "bad-password") return { body: auth400 };
        if (scenario === "disabled") return { body: auth401 };
        if (scenario === "no-photos") return { body: auth402 };

        const otp = params.get("otp_code");
        if (otp === null || otp === "") {
          if (scenario === "no-otp") return { body: authSuccess };
          if (scenario === "forced-otp") return { body: auth406 };
          return { body: auth403 };
        }
        if (otp !== OTP_CODE) return { body: auth404 };
        return { body: authSuccess };
      }

      // Every Photos endpoint answers 119 when the session has been swept.
      if (api === "SYNO.Foto.UserInfo") {
        return { body: options.expire === true ? sessionExpired : userInfoOk };
      }
      if (options.expire === true) return { body: sessionExpired };

      if (api === "SYNO.Foto.Browse.Timeline") {
        return { body: timelineBody(options.buckets ?? REAL_BUCKETS.months) };
      }

      if (api === "SYNO.Foto.Browse.Item" && method === "count") {
        return { body: { success: true, data: { ...browseCount.data, count: total } } };
      }
      if (api === "SYNO.Foto.Browse.Item" && method === "list") {
        const offset = Number(params.get("offset") ?? 0);
        const limit = Number(params.get("limit") ?? 120);
        return { body: { success: true, data: { list: itemPage(offset, limit, total) } } };
      }

      return { body: auth403 };
    },
  };
}

/** The list requests the app made, as the offsets it asked for. */
export function listOffsets(requests: { body?: string | null }[]): number[] {
  return requests
    .filter((request) => (request.body ?? "").includes("SYNO.Foto.Browse.Item"))
    .filter((request) => (request.body ?? "").includes("method=list"))
    .map((request) => Number(new URLSearchParams(request.body ?? "").get("offset") ?? -1));
}

/** The login requests the app made (not the heartbeat, not the list). */
export function loginRequests(requests: { body?: string | null }[]) {
  return requests.filter((request) => (request.body ?? "").includes("SYNO.API.Auth"));
}

export const AUTH_ERROR_FIXTURES = { auth400, auth401, auth402, auth403, auth404, auth406 };
