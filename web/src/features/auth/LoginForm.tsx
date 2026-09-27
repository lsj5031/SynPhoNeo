import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiError, getHealth, login } from '../../api/client'
import './LoginPage.css'

export interface LoginFormProps {
  /** Card heading — 「SynPhoNeo」 on the login page, 「登录已过期」 in the dialog. */
  title: string
  /** Pre-filled account (the re-login dialog knows the account name). */
  initialAccount?: string
  /** Focus the first empty field on mount (dialog-only; the page never steals focus). */
  focusOnMount?: boolean
  /** Called after a successful login POST. */
  onAuthenticated: (account: string) => void
}

/**
 * Shared login form (PRD §5.1 #1 + 会话过期): 账号 / 密码, the OTP field
 * collapsed until a login 403 (需要两步验证码) expands it, 「记住此设备」, and
 * the gateway's NAS_URL as non-editable display text. Error copy comes
 * verbatim from the gateway's §5.1 mapping — never 未知错误 (VAL-AUTH-005/
 * 006/007/009). Used by BOTH the login page and the inline re-login dialog.
 *
 * 账号/密码/OTP inputs are UNCONTROLLED on purpose: React controlled inputs
 * mirror the typed value into the DOM `value` attribute, which would leak the
 * password into markup snapshots (VAL-AUTH-020 negative grep). Uncontrolled
 * fields keep the typed value in the property only; type=password masks it.
 */
export function LoginForm({ title, initialAccount = '', focusOnMount = false, onAuthenticated }: LoginFormProps) {
  const [otpRequired, setOtpRequired] = useState(false)
  const [remember, setRemember] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [nasUrl, setNasUrl] = useState<string | null>(null)
  const accountInputRef = useRef<HTMLInputElement | null>(null)
  const passwordInputRef = useRef<HTMLInputElement | null>(null)
  const otpInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    let cancelled = false
    getHealth()
      .then((health) => {
        if (!cancelled) setNasUrl(health.nasUrl)
      })
      .catch(() => {
        // Gateway unreachable: the address stays a placeholder; submitting
        // surfaces the network-failure copy.
      })
    return () => {
      cancelled = true
    }
  }, [])

  // The 403 arrives after a submit — move focus into the just-expanded field.
  useEffect(() => {
    if (otpRequired) otpInputRef.current?.focus()
  }, [otpRequired])

  // Dialog convenience: land focus on the first field the user must fill.
  // Mount-only by design — the pre-filled account never changes for a mounted
  // form (uncontrolled inputs).
  useEffect(() => {
    if (!focusOnMount) return
    const target = initialAccount === '' ? accountInputRef.current : passwordInputRef.current
    target?.focus()
    // Mount-only: no reactive deps on purpose.
  }, [])

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (submitting) return
    const account = accountInputRef.current?.value.trim() ?? ''
    const password = passwordInputRef.current?.value ?? ''
    const otp = otpInputRef.current?.value ?? ''
    setSubmitting(true)
    setError(null)
    try {
      await login({
        account,
        password,
        ...(otp !== '' ? { otp } : {}),
        ...(remember ? { remember: true } : {}),
      })
      onAuthenticated(account)
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message)
        // A login 403 is exactly the NAS demanding the two-step code (§5.1).
        if (err.status === 403) setOtpRequired(true)
      } else {
        setError('登录失败，请稍后重试')
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form className="login-card" onSubmit={handleSubmit}>
      <h1 className="login-title">{title}</h1>
      <label className="login-field">
        <span>账号</span>
        <input
          ref={accountInputRef}
          type="text"
          autoComplete="username"
          defaultValue={initialAccount}
          required
        />
      </label>
      <label className="login-field">
        <span>密码</span>
        <input ref={passwordInputRef} type="password" autoComplete="current-password" required />
      </label>
      {otpRequired && (
        <label className="login-field">
          <span>两步验证码</span>
          <input
            ref={otpInputRef}
            type="password"
            autoComplete="one-time-code"
            required
          />
        </label>
      )}
      <label className="login-remember">
        <input
          type="checkbox"
          checked={remember}
          onChange={(event) => setRemember(event.target.checked)}
        />
        记住此设备
      </label>
      {error !== null && (
        <p className="login-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="login-submit" disabled={submitting}>
        {submitting ? '登录中…' : '登录'}
      </button>
      {/* Non-editable confirmation of the gateway's NAS_URL (PRD §5.1 #1,
          decision D17). The inner span carries exactly the address. */}
      <p className="nas-address">
        <span className="nas-address-label">NAS 地址：</span>
        <span className="nas-address-value">{nasUrl ?? '…'}</span>
      </p>
    </form>
  )
}
