import { argon2, randomBytes, timingSafeEqual } from 'node:crypto'

// Kept free of framework imports: the reset-password CLI runs this file directly with Node.
export { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../lib/credentials.ts'

// OWASP's baseline Argon2id profile: 19 MiB memory, 2 passes, 1 lane.
const MEMORY_KIB = 19_456
const PASSES = 2
const PARALLELISM = 1
const TAG_LENGTH = 32

function derive(
  password: string,
  nonce: Buffer,
  memory: number,
  passes: number,
  parallelism: number,
  tagLength: number,
) {
  return new Promise<Buffer>((resolve, reject) => {
    argon2('argon2id', { message: password, nonce, memory, passes, parallelism, tagLength }, (error, key) =>
      error ? reject(error) : resolve(key),
    )
  })
}

export async function hashPassword(password: string): Promise<string> {
  const nonce = randomBytes(16)
  const key = await derive(password, nonce, MEMORY_KIB, PASSES, PARALLELISM, TAG_LENGTH)
  return `$argon2id$v=19$m=${MEMORY_KIB},t=${PASSES},p=${PARALLELISM}$${nonce.toString('base64url')}$${key.toString('base64url')}`
}

export async function verifyPassword({ hash, password }: { hash: string; password: string }): Promise<boolean> {
  const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([\w-]+)\$([\w-]+)$/.exec(hash)
  if (!match) {
    // Accounts created before the switch to Argon2id carry Better Auth's scrypt hashes.
    const legacy = await import('better-auth/crypto')
    return legacy.verifyPassword({ hash, password })
  }
  const [, memory, passes, parallelism, nonce, expected] = match
  const expectedKey = Buffer.from(expected, 'base64url')
  const key = await derive(
    password,
    Buffer.from(nonce, 'base64url'),
    Number(memory),
    Number(passes),
    Number(parallelism),
    expectedKey.length,
  )
  return timingSafeEqual(key, expectedKey)
}
