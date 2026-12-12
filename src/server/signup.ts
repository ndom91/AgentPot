/** Sign-up for additional accounts is on unless AGENTPOT_SIGNUP is set to off, false, 0 or disabled. */
export function signupEnabled(): boolean {
  return !['off', 'false', '0', 'disabled'].includes((process.env.AGENTPOT_SIGNUP ?? '').trim().toLowerCase())
}
