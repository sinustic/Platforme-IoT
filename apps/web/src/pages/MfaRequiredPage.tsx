import { TwoFactorSetup } from '../components/TwoFactorSetup'
import { Wordmark } from '../components/Wordmark'
import type { Me } from '../lib/types'

/** Écran imposé à un administrateur tant que sa double authentification n'est pas active. */
export function MfaRequiredPage({
  me,
  onDone,
  onLogout,
}: {
  me: Me
  onDone: () => void
  onLogout: () => void
}) {
  return (
    <div className="mfa-required">
      <div className="mfa-required-inner">
        <Wordmark large />
        <h1>Protégez votre compte administrateur</h1>
        <p className="muted">
          {me.name}, votre compte administre {me.isSuperAdmin ? 'la plateforme' : 'un espace'}. La
          double authentification est obligatoire : en plus du mot de passe, un code à usage unique
          de votre téléphone sera demandé à chaque connexion.
        </p>
        <TwoFactorSetup onDone={onDone} />
        <button type="button" className="link" onClick={onLogout}>
          Se déconnecter
        </button>
      </div>
    </div>
  )
}
