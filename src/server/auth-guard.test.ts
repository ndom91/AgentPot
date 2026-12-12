import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getSession, countOperators } = vi.hoisted(() => ({ getSession: vi.fn(), countOperators: vi.fn() }))
const headers = new Headers()

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeaders: () => headers }))
vi.mock('./auth', () => ({ getAuth: async () => ({ api: { getSession } }), countOperators }))

describe('operator session guard', () => {
  beforeEach(() => {
    getSession.mockReset()
    countOperators.mockReset()
  })

  it.each([0, 1])('reports setup or login when the request has no session and %i operators', async (count) => {
    getSession.mockResolvedValue(null)
    countOperators.mockResolvedValue(count)
    const { readAuthState } = await import('./auth-guard.server')
    await expect(readAuthState()).resolves.toEqual({ user: null, hasOperator: count > 0, signupEnabled: true })
    expect(getSession).toHaveBeenCalledWith({ headers })
  })

  it('returns the authenticated operator after one session lookup', async () => {
    const session = { user: { id: 'user-id' } }
    getSession.mockResolvedValue(session)
    const { readAuthState } = await import('./auth-guard.server')
    await expect(readAuthState()).resolves.toEqual({ user: session.user, hasOperator: true, signupEnabled: true })
    expect(getSession).toHaveBeenCalledExactlyOnceWith({ headers })
    expect(countOperators).not.toHaveBeenCalled()
  })
})
