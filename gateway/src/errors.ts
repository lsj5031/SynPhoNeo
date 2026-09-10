/**
 * Gateway error types + the PRD §5.1 copy table (MUST: byte-exact Chinese
 * copy, never 未知错误). Every client-facing error carries an HTTP status and
 * the copy; raw NAS payloads never cross this module.
 *
 * Error-envelope contract (VAL-AUTH-019): `{ code, message[, nasCode] }` —
 * code mirrors the HTTP status; nasCode is present only when the NAS code
 * differs (e.g. 119 → 401).
 */

export class GatewayError extends Error {
  readonly nasCode?: number

  constructor(
    public readonly status: number,
    message: string,
    nasCode?: number,
    options?: { cause?: unknown },
  ) {
    super(message, options)
    this.name = new.target.name
    this.nasCode = nasCode
  }
}

/** NAS Auth error (400–407 class). Status defaults to the NAS code itself. */
export class AuthError extends GatewayError {
  constructor(
    nasCode: number,
    message: string,
    status: number = nasCode,
  ) {
    super(status, message, nasCode)
  }
}

/** PRD §5.1 copy table — verbatim. */
export const AUTH_COPY: Readonly<Record<number, string>> = {
  400: '账号或密码不对',
  401: '这个账号被停用了',
  402: '这个账号没有 Photos 权限',
  403: '需要两步验证码',
  404: '验证码不对',
  406: '这个账号强制两步验证，请填验证码',
  407: '这个 IP 被 NAS 封了，去 DSM 控制面板解封',
}

const UNKNOWN_LOGIN_COPY = '登录失败，请稍后重试'

export function authErrorFor(nasCode: number): AuthError {
  const copy = AUTH_COPY[nasCode]
  if (copy !== undefined) return new AuthError(nasCode, copy)
  return new AuthError(nasCode, UNKNOWN_LOGIN_COPY, 502)
}

export function nasUnreachableCopy(nasUrl: string): string {
  return `连不上 NAS（${nasUrl}），检查网关配置`
}

export class NasUnreachableError extends GatewayError {
  constructor(nasUrl: string, cause?: unknown) {
    super(502, nasUnreachableCopy(nasUrl), undefined, { cause })
  }
}

export class NasTimeoutError extends GatewayError {
  constructor(cause?: unknown) {
    super(504, '连接 NAS 超时，请稍后重试', undefined, { cause })
  }
}

export class QueueOverflowError extends GatewayError {
  constructor() {
    super(503, '当前请求过多，请稍后重试')
  }
}

/** NAS error 119 (sid 失效) → HTTP 401 → frontend inline re-login (D4). */
export class SessionExpiredError extends GatewayError {
  constructor() {
    super(401, '登录已过期，请重新登录', 119)
  }
}

/**
 * The read-only whitelist is the security boundary (PRD §8.2): every write
 * method is rejected here BEFORE any transport byte. The api/method context
 * stays internal — the client-facing copy never includes it.
 */
export class WhitelistError extends GatewayError {
  readonly dsmApi: string
  readonly dsmMethod: string

  constructor(dsmApi: string, dsmMethod: string) {
    super(403, '该操作不被允许')
    this.dsmApi = dsmApi
    this.dsmMethod = dsmMethod
  }
}

/** An API-level NAS error the caller must map per API_MAP §4.9. */
export class NasApiError extends GatewayError {
  readonly dsmApi: string
  readonly dsmMethod: string
  readonly dsmCode: number

  constructor(dsmApi: string, dsmMethod: string, dsmCode: number) {
    // nasCode surfaces the raw Photos-layer code in the log's result field and
    // the error envelope (VAL-AUTH-019 allows explicit code fields; never a
    // raw payload) — validators distinguish 801/642/120-class failures.
    super(502, 'NAS 请求失败，请稍后重试', dsmCode)
    this.dsmApi = dsmApi
    this.dsmMethod = dsmMethod
    this.dsmCode = dsmCode
  }
}

/** NAS answered with something that is not the JSON envelope (D20). */
export class NasBadResponseError extends GatewayError {
  constructor(cause?: unknown) {
    super(502, 'NAS 返回了无法解析的响应', undefined, { cause })
  }
}

export const VALIDATION_COPY = '请填写账号和密码'
export const INTERNAL_COPY = '网关内部错误，请稍后重试'
export const NOT_FOUND_COPY = '接口不存在'
/** Fastify body-parser failures (invalid JSON, wrong content type) → 4xx copy. */
export const BODY_PARSE_COPY = '请求体格式不正确'
/** Fastify body-too-large (FST_ERR_CTP_BODY_TOO_LARGE, HTTP 413) copy. */
export const BODY_TOO_LARGE_COPY = '请求体过大，请检查后重试'
