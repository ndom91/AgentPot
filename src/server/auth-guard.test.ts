import { beforeEach, describe, expect, it, vi } from 'vitest'

const getSession = vi.fn()
const headers = new Headers()

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeaders: () => headers }))
vi.mock('./auth', () => ({ getAuth: async () => ({ api: { getSession } }) }))

describe('operator session guard', () => {
  beforeEach(() => getSession.mockReset())

  it('rejects requests without a session', async () => {
    getSession.mockResolvedValue(null)
    const { requireSession } = await import('./auth-guard.server')
    await expect(requireSession()).rejects.toThrow('Unauthorized')
    expect(getSession).toHaveBeenCalledWith({ headers })
  })

  it('returns the authenticated session', async () => {
    const session = { user: { id: 'user-id' } }
    getSession.mockResolvedValue(session)
    const { requireSession } = await import('./auth-guard.server')
    await expect(requireSession()).resolves.toEqual(session)
  })
})
