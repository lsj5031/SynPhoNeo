import { LoginForm } from './LoginForm'
import { appActions } from '../../app/store'

/**
 * Login page (PRD §5.1 #1, §7): an editorial split — brand, promise and three
 * operating facts on the left; the form on the right. The form logic (fields,
 * OTP-on-403, error copy, NAS address) is shared with the inline re-login
 * dialog — see LoginForm.
 */
export function LoginPage() {
  return (
    <div className="login-page">
      <section className="login-intro" aria-label="SynPhoNeo">
        <div className="login-brand">
          <PhotoStackMark />
          <span className="login-brand-name">SynPhoNeo</span>
        </div>

        <div className="login-lede">
          <p className="login-eyebrow">私人照片库 · 本地优先</p>
          <p className="login-wordmark">
            SynPhoNeo<span className="login-wordmark-dot">.</span>
          </p>
          <p className="login-tagline">你的照片，只属于你。</p>
          <p className="login-copy">
            从 NAS 直接读取，不上传、不同步到云端。两万张照片，依然一划到底。
          </p>
        </div>

        <dl className="login-facts">
          <div>
            <dt>读取</dt>
            <dd>只读，绝不修改原图</dd>
          </div>
          <div>
            <dt>网络</dt>
            <dd>仅在你的局域网内</dd>
          </div>
          <div>
            <dt>规模</dt>
            <dd>为两万张照片调校</dd>
          </div>
        </dl>
      </section>

      <section className="login-panel">
        <LoginForm
          title="登录"
          onAuthenticated={(account) => {
            appActions.setAccountName(account)
            appActions.setAuthenticated(true)
          }}
        />
        <p className="login-footnote">使用 DSM 账号登录 · 会话仅保存在此浏览器</p>
      </section>
    </div>
  )
}

/**
 * Stacked-photo monogram: two wireframe frames behind a mint cover frame.
 * The offsets are a full 5 units so the layering still reads at 34px;
 * thinner strokes just dissolved into a halo at small sizes.
 */
function PhotoStackMark() {
  return (
    <svg
      className="login-mark"
      viewBox="0 0 32 32"
      width="34"
      height="34"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="11" y="1" width="20" height="20" rx="5.5" fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1.3" />
      <rect x="6" y="6" width="20" height="20" rx="5.5" fill="none" stroke="currentColor" strokeOpacity="0.36" strokeWidth="1.3" />
      <rect x="1" y="11" width="20" height="20" rx="5.5" fill="var(--accent)" />
      <circle cx="7.4" cy="17.6" r="1.9" fill="var(--accent-ink)" />
      <path d="M2.6 28.6 8 22.6 11.6 26 13.8 23.6 19.4 28.6Z" fill="var(--accent-ink)" />
    </svg>
  )
}
