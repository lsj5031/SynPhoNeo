import { LoginForm } from './LoginForm'
import { appActions } from '../../app/store'

/**
 * Login page (PRD §5.1 #1, §7): full-screen centered card. The form logic
 * (fields, OTP-on-403, error copy, NAS address) is shared with the inline
 * re-login dialog — see LoginForm.
 */
export function LoginPage() {
  return (
    <div className="login-page">
      <LoginForm
        title="SynPhoNeo"
        onAuthenticated={(account) => {
          appActions.setAccountName(account)
          appActions.setAuthenticated(true)
        }}
      />
    </div>
  )
}
