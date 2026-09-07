import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../../src/api/client'
import { LoginPage } from '../../../../src/features/auth/LoginPage'
import { appActions, appStore } from '../../../../src/app/store'

/**
 * Login page (PRD §5.1 #1, VAL-AUTH-002/004/005/006/007/009/020): fields,
 * collapsed OTP that expands on a login 403, 记住此设备, non-editable NAS
 * address, exact gateway error copy. Transport doubles live at the fetch
 * boundary (D15 discipline) — the real api client runs.
 */

type RouteHandler = (init?: RequestInit) => Response | Promise<Response>

function stubFetchByRoute(routes: Record<string, RouteHandler>): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const handler = routes[url]
      if (handler === undefined) throw new Error(`unexpected fetch: ${url}`)
      return handler(init)
    }),
  )
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/** Last JSON body posted to /api/login (reset per test). */
let loginBody: Record<string, unknown> | null

function routeLogin(status: number, body: unknown): RouteHandler {
  return async (init) => {
    loginBody = JSON.parse(String(init?.body ?? 'null')) as Record<string, unknown>
    return status === 204 ? new Response(null, { status }) : jsonResponse(status, body)
  }
}

async function submit(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
  })
}

describe('LoginPage', () => {
  beforeEach(() => {
    loginBody = null
    appActions.signOut()
    localStorage.clear()
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    appActions.signOut()
    localStorage.clear()
  })

  it('renders 账号/密码 fields, no OTP field, 记住此设备, and the NAS address from /health', async () => {
    stubFetchByRoute({
      '/health': () => jsonResponse(200, { ok: true, nasUrl: 'http://192.168.1.10:5001' }),
    })
    render(<LoginPage />)
    expect(screen.getByLabelText('账号')).toBeTruthy()
    expect(screen.getByLabelText('密码')).toBeTruthy()
    expect(screen.queryByLabelText('两步验证码')).toBeNull()
    expect(screen.getByLabelText('记住此设备')).toBeTruthy()
    // NAS address is display-only text — not an input, not editable (VAL-AUTH-002).
    const address = await screen.findByText('http://192.168.1.10:5001')
    expect(address.tagName).not.toBe('INPUT')
    expect(address.closest('input')).toBeNull()
  })

  it('masks the password input and never leaks the typed value into the DOM markup', () => {
    stubFetchByRoute({
      '/health': () => jsonResponse(200, { ok: true, nasUrl: 'http://nas:5001' }),
    })
    render(<LoginPage />)
    const password = screen.getByLabelText('密码') as HTMLInputElement
    expect(password.getAttribute('type')).toBe('password')
    fireEvent.change(password, { target: { value: 'valpass-secret-1' } })
    expect(document.body.innerHTML).not.toContain('valpass-secret-1')
  })

  it('posts the login body and enters the main view (store flips to authenticated)', async () => {
    stubFetchByRoute({
      '/health': () => jsonResponse(200, { ok: true, nasUrl: 'http://nas:5001' }),
      '/api/login': routeLogin(204, null),
    })
    render(<LoginPage />)
    fireEvent.change(screen.getByLabelText('账号'), { target: { value: 'synphoneo_test' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'pw' } })
    await submit()
    expect(loginBody).toEqual({ account: 'synphoneo_test', password: 'pw' })
    expect(appStore.getState().authenticated).toBe(true)
    expect(appStore.getState().accountName).toBe('synphoneo_test')
    expect(localStorage.getItem('synphoneo.session')).toBe('1')
  })

  it('sends remember:true only when 记住此设备 is checked', async () => {
    stubFetchByRoute({
      '/health': () => jsonResponse(200, { ok: true, nasUrl: 'http://nas:5001' }),
      '/api/login': routeLogin(204, null),
    })
    render(<LoginPage />)
    fireEvent.change(screen.getByLabelText('账号'), { target: { value: 'synphoneo_test' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'pw' } })
    fireEvent.click(screen.getByLabelText('记住此设备'))
    await submit()
    expect(loginBody).toEqual({ account: 'synphoneo_test', password: 'pw', remember: true })
  })

  it('shows 400 copy 账号或密码不对 verbatim and stays on the login page', async () => {
    stubFetchByRoute({
      '/health': () => jsonResponse(200, { ok: true, nasUrl: 'http://nas:5001' }),
      '/api/login': routeLogin(400, { code: 400, message: '账号或密码不对' }),
    })
    render(<LoginPage />)
    fireEvent.change(screen.getByLabelText('账号'), { target: { value: 'synphoneo_test' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'wrong' } })
    await submit()
    expect(screen.getByText('账号或密码不对')).toBeTruthy()
    expect(screen.queryByLabelText('两步验证码')).toBeNull()
    expect(appStore.getState().authenticated).toBe(false)
  })

  it('403 expands the collapsed OTP field (type=password), focuses it, and shows 需要两步验证码', async () => {
    stubFetchByRoute({
      '/health': () => jsonResponse(200, { ok: true, nasUrl: 'http://nas:5001' }),
      '/api/login': routeLogin(403, { code: 403, message: '需要两步验证码' }),
    })
    render(<LoginPage />)
    expect(screen.queryByLabelText('两步验证码')).toBeNull()
    fireEvent.change(screen.getByLabelText('账号'), { target: { value: 'synphoneo_test' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'pw' } })
    await submit()
    expect(screen.getByText('需要两步验证码')).toBeTruthy()
    const otp = screen.getByLabelText('两步验证码') as HTMLInputElement
    expect(otp.getAttribute('type')).toBe('password')
    expect(document.activeElement).toBe(otp)
    expect(appStore.getState().authenticated).toBe(false)
  })

  it('after a 403, resubmitting with the OTP sends it; a wrong code (404) shows 验证码不对 and keeps the field', async () => {
    const responses: Array<{ status: number; message: string }> = [
      { status: 403, message: '需要两步验证码' },
    ]
    stubFetchByRoute({
      '/health': () => jsonResponse(200, { ok: true, nasUrl: 'http://nas:5001' }),
      '/api/login': (init) => {
        const current = responses[Math.min(responses.length - 1, 0)]
        loginBody = JSON.parse(String(init?.body ?? 'null')) as Record<string, unknown>
        return current.status === 204
          ? new Response(null, { status: 204 })
          : jsonResponse(current.status, { code: current.status, message: current.message })
      },
    })
    render(<LoginPage />)
    fireEvent.change(screen.getByLabelText('账号'), { target: { value: 'synphoneo_test' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'pw' } })
    await submit()
    responses[0] = { status: 404, message: '验证码不对' }
    fireEvent.change(screen.getByLabelText('两步验证码'), { target: { value: '000000' } })
    await submit()
    expect(loginBody).toEqual({
      account: 'synphoneo_test',
      password: 'pw',
      otp: '000000',
    })
    expect(screen.getByText('验证码不对')).toBeTruthy()
    expect(screen.getByLabelText('两步验证码')).toBeTruthy()
  })

  it('shows the NAS-unreachable copy verbatim from the 502 envelope', async () => {
    stubFetchByRoute({
      '/health': () => jsonResponse(200, { ok: true, nasUrl: 'http://nas:5001' }),
      '/api/login': routeLogin(502, {
        code: 502,
        message: '连不上 NAS（http://192.0.2.1:5001），检查网关配置',
      }),
    })
    render(<LoginPage />)
    fireEvent.change(screen.getByLabelText('账号'), { target: { value: 'synphoneo_test' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'pw' } })
    await submit()
    expect(screen.getByText('连不上 NAS（http://192.0.2.1:5001），检查网关配置')).toBeTruthy()
  })

  it('disables the submit button while the request is in flight', async () => {
    let resolveLogin: (response: Response) => void = () => undefined
    stubFetchByRoute({
      '/health': () => jsonResponse(200, { ok: true, nasUrl: 'http://nas:5001' }),
      '/api/login': () =>
        new Promise<Response>((resolve) => {
          resolveLogin = (response) => resolve(response)
        }),
    })
    render(<LoginPage />)
    fireEvent.change(screen.getByLabelText('账号'), { target: { value: 'synphoneo_test' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'pw' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '登录' }))
    })
    // In-flight: the button is disabled (double-submit guard).
    expect((screen.getByRole('button', { name: '登录' }) as HTMLButtonElement).disabled).toBe(true)
    await act(async () => {
      resolveLogin(new Response(null, { status: 204 }))
    })
    expect((screen.getByRole('button', { name: '登录' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('surfaces the network-failure copy when the gateway is unreachable (login fetch throws)', async () => {
    stubFetchByRoute({
      '/health': () => jsonResponse(200, { ok: true, nasUrl: 'http://nas:5001' }),
      '/api/login': () => {
        throw new TypeError('Failed to fetch')
      },
    })
    render(<LoginPage />)
    fireEvent.change(screen.getByLabelText('账号'), { target: { value: 'synphoneo_test' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'pw' } })
    await submit()
    // The client maps fetch-level failures to a clean ApiError (never raw text).
    expect(screen.getByText('网络连接失败，请检查网络')).toBeTruthy()
    expect(appStore.getState().authenticated).toBe(false)
  })

  it('rejects non-ApiError throw paths with non-未知错误 copy', async () => {
    stubFetchByRoute({
      '/health': () => jsonResponse(200, { ok: true, nasUrl: 'http://nas:5001' }),
      '/api/login': () => {
        throw new Error('boom')
      },
    })
    render(<LoginPage />)
    fireEvent.change(screen.getByLabelText('账号'), { target: { value: 'synphoneo_test' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'pw' } })
    await submit()
    const error = screen.getByRole('alert')
    expect(error.textContent).toBeTruthy()
    expect(error.textContent).not.toBe('未知错误')
    expect(appStore.getState().authenticated).toBe(false)
  })

  it('maps ApiError instances to their message (sanity: envelope → copy)', () => {
    const error = new ApiError(400, '账号或密码不对')
    expect(error.message).toBe('账号或密码不对')
  })
})
