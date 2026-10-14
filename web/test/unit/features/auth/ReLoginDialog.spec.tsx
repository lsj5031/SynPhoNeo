import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notifyReloginSuccess } from '../../../../src/api/client'
import { pushOverlay } from '../../../../src/app/overlays'
import { appActions, appStore } from '../../../../src/app/store'
import { ReLoginDialog } from '../../../../src/features/auth/ReLoginDialog'

/**
 * Inline re-login dialog (PRD §5.1 会话过期, VAL-AUTH-012/013/014, VAL-UI-010,
 * VAL-LB-017): opens OVER the intact main view — never a redirect — with the
 * account pre-filled, OTP collapsed until a 403, exact gateway error copy,
 * and on success closes the dialog + notifies the parked-request gate.
 * Transport doubles live at the fetch boundary (D15 discipline).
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

let loginBody: Record<string, unknown> | null

function routeLogin(status: number, body: unknown): RouteHandler {
  return async (init) => {
    loginBody = JSON.parse(String(init?.body ?? 'null')) as Record<string, unknown>
    return status === 204 ? new Response(null, { status }) : jsonResponse(status, body)
  }
}

function renderDialog(): void {
  render(<ReLoginDialog />)
}

async function submit(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
  })
}

describe('ReLoginDialog', () => {
  beforeEach(() => {
    loginBody = null
    appActions.signOut()
    localStorage.clear()
    act(() => {
      appActions.setAuthenticated(true)
      appActions.setAccountName('SynPhoNeo')
      appActions.openRelogin()
    })
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    notifyReloginSuccess()
    act(() => {
      appActions.closeRelogin()
    })
    appActions.signOut()
    localStorage.clear()
  })

  it('renders a modal dialog (aria-modal) titled 登录已过期 over the page', () => {
    renderDialog()
    const dialog = screen.getByRole('dialog', { name: '登录已过期' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
  })

  it('pre-fills the account from the store and keeps the OTP field collapsed', () => {
    renderDialog()
    const account = screen.getByLabelText('账号') as HTMLInputElement
    expect(account.value).toBe('SynPhoNeo')
    expect(screen.getByLabelText('密码')).toBeTruthy()
    expect(screen.queryByLabelText('两步验证码')).toBeNull()
    expect(screen.getByLabelText('记住此设备')).toBeTruthy()
  })

  it('submits account+password (remember flag when checked) and closes on success', async () => {
    stubFetchByRoute({
      '/health': () => jsonResponse(200, { ok: true, nasUrl: 'http://nas:5001' }),
      '/api/login': routeLogin(204, null),
    })
    renderDialog()
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'pw' } })
    fireEvent.click(screen.getByLabelText('记住此设备'))
    await submit()
    expect(loginBody).toEqual({ account: 'SynPhoNeo', password: 'pw', remember: true })
    expect(appStore.getState().reloginOpen).toBe(false)
    // The main view was never torn down — authenticated stays true throughout.
    expect(appStore.getState().authenticated).toBe(true)
  })

  it('bumps the session epoch on success (grid retries 401-broken thumbnails once)', async () => {
    stubFetchByRoute({
      '/health': () => jsonResponse(200, { ok: true, nasUrl: 'http://nas:5001' }),
      '/api/login': routeLogin(204, null),
    })
    renderDialog()
    const before = appStore.getState().sessionEpoch
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'pw' } })
    await submit()
    expect(appStore.getState().sessionEpoch).toBe(before + 1)
  })

  it('completes a parked 401’d request after the dialog submits valid credentials (full re-issue loop)', async () => {
    const { getItems, setUnauthorizedHandler } = await import('../../../../src/api/client')
    let itemsCalls = 0
    stubFetchByRoute({
      '/health': () => jsonResponse(200, { ok: true, nasUrl: 'http://nas:5001' }),
      '/api/login': routeLogin(204, null),
      '/api/items': async () => {
        itemsCalls += 1
        return itemsCalls === 1
          ? jsonResponse(401, { code: 401, message: '登录已过期，请重新登录', nasCode: 119 })
          : jsonResponse(200, { offset: 0, items: [{ id: 7 }] })
      },
    })
    // The app registers exactly this handler (App.tsx) — a 401 opens the dialog.
    setUnauthorizedHandler(() => appActions.openRelogin())
    const filter = {
      space: 'personal' as const,
      albumIds: [],
      personIds: [],
      cameraIds: [],
      lensIds: [],
      tagIds: [],
      ratings: [],
    }
    const pending = getItems(filter, 0, 200)
    await waitFor(() => expect(appStore.getState().reloginOpen).toBe(true))
    renderDialog()
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'pw' } })
    await submit()
    // The failed request re-fires after the dialog's successful login and the
    // caller's promise resolves with the retried response — transparently.
    await expect(pending).resolves.toEqual({ offset: 0, items: [{ id: 7 }] })
    expect(itemsCalls).toBe(2)
    expect(appStore.getState().reloginOpen).toBe(false)
    setUnauthorizedHandler(null)
  })

  it('shows 400 copy verbatim and STAYS OPEN (the session is still dead)', async () => {
    stubFetchByRoute({
      '/health': () => jsonResponse(200, { ok: true, nasUrl: 'http://nas:5001' }),
      '/api/login': routeLogin(400, { code: 400, message: '账号或密码不对' }),
    })
    renderDialog()
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'wrong' } })
    await submit()
    expect(screen.getByText('账号或密码不对')).toBeTruthy()
    expect(appStore.getState().reloginOpen).toBe(true)
  })

  it('403 expands the OTP field, focuses it, and keeps the dialog open', async () => {
    stubFetchByRoute({
      '/health': () => jsonResponse(200, { ok: true, nasUrl: 'http://nas:5001' }),
      '/api/login': routeLogin(403, { code: 403, message: '需要两步验证码' }),
    })
    renderDialog()
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'pw' } })
    await submit()
    expect(screen.getByText('需要两步验证码')).toBeTruthy()
    const otp = screen.getByLabelText('两步验证码') as HTMLInputElement
    expect(otp.getAttribute('type')).toBe('password')
    expect(document.activeElement).toBe(otp)
    expect(appStore.getState().reloginOpen).toBe(true)
  })

  it('never leaks the typed password into the DOM markup', () => {
    stubFetchByRoute({
      '/health': () => jsonResponse(200, { ok: true, nasUrl: 'http://nas:5001' }),
    })
    renderDialog()
    const password = screen.getByLabelText('密码') as HTMLInputElement
    expect(password.getAttribute('type')).toBe('password')
    fireEvent.change(password, { target: { value: 'valpass-secret-2' } })
    expect(document.body.innerHTML).not.toContain('valpass-secret-2')
  })

  it('Escape neither closes the dialog nor any overlay beneath it (lightbox preserved, VAL-LB-017)', () => {
    renderDialog()
    const closed = vi.fn()
    const unregister = pushOverlay(closed) // stands in for the open lightbox
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(appStore.getState().reloginOpen).toBe(true)
    expect(screen.getByRole('dialog', { name: '登录已过期' })).toBeTruthy()
    expect(closed).not.toHaveBeenCalled()
    unregister()
  })

  it('blocks lightbox arrow/i keys aimed outside the dialog, typing still works inside', () => {
    renderDialog()
    const nav = vi.fn()
    const onKey = (event: KeyboardEvent): void => nav(event.key)
    window.addEventListener('keydown', onKey) // bubble-phase stand-in for the lightbox keys
    // Outside target: blocked before it can reach the lightbox.
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    fireEvent.keyDown(window, { key: 'i' })
    // Inside the dialog inputs: passes (cursor movement / typing letters).
    const password = screen.getByLabelText('密码') as HTMLInputElement
    fireEvent.keyDown(password, { key: 'ArrowRight' })
    fireEvent.keyDown(password, { key: 'i' })
    window.removeEventListener('keydown', onKey)
    expect(nav).toEqual(expect.objectContaining({ mock: expect.anything() }))
    expect(nav.mock.calls.filter(([key]) => key === 'ArrowRight' || key === 'i')).toHaveLength(2)
  })

  it('focuses the password input on mount when the account is pre-filled', async () => {
    renderDialog()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('密码')))
  })

  it('restores the previously focused viewer control when dismissed', () => {
    render(<button type="button">Viewer control</button>)
    const trigger = screen.getByRole('button', { name: 'Viewer control' })
    trigger.focus()
    const dialog = render(<ReLoginDialog />)
    expect(document.activeElement).toBe(screen.getByLabelText('密码'))
    dialog.unmount()
    expect(document.activeElement).toBe(trigger)
  })
})
