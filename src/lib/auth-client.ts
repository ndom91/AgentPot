import { passkeyClient } from '@better-auth/passkey/client'
import { twoFactorClient, usernameClient } from 'better-auth/client/plugins'
import { createAuthClient } from 'better-auth/react'
import { useEffect, useState } from 'react'

export const authClient = createAuthClient({
  plugins: [usernameClient(), twoFactorClient(), passkeyClient()],
})

export function usePasskeySupport() {
  const [supported, setSupported] = useState(false)
  useEffect(() => {
    const host = window.location.hostname
    setSupported(window.isSecureContext && !!window.PublicKeyCredential && !/^[\d.]+$|^\[/.test(host))
  }, [])
  return supported
}
