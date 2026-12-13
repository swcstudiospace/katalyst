import { randomBytes, type ScryptOptions, scrypt, timingSafeEqual } from 'node:crypto'

function scryptAsync(
  password: string,
  salt: Buffer,
  keyLength: number,
  options: ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, options, (error, derived) => {
      if (error) {
        reject(error)
      } else {
        resolve(derived)
      }
    })
  })
}

/**
 * Password hashing (SPE-47625): scrypt from `node:crypto` — a real,
 * memory-hard KDF available identically under Node and Deno, so the
 * framework needs no native dependency for credential storage.
 *
 * Stored format: `scrypt$N$r$p$<salt base64url>$<hash base64url>`.
 * The parameters travel with the hash, so the cost profile can be
 * raised later without invalidating existing credentials. Plaintext
 * passwords are never stored, logged or returned.
 *
 * Parameters: N=16384, r=8, p=1, 32-byte key, 16-byte random salt —
 * the OWASP interactive-login profile for scrypt.
 */
const SCRYPT_N = 16384
const SCRYPT_R = 8
const SCRYPT_P = 1
const KEY_LENGTH = 32
const SALT_LENGTH = 16

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH)
  const derived = await scryptAsync(password, salt, KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  })
  return [
    'scrypt',
    String(SCRYPT_N),
    String(SCRYPT_R),
    String(SCRYPT_P),
    salt.toString('base64url'),
    derived.toString('base64url'),
  ].join('$')
}

/**
 * Constant-time verification. Any malformed stored value — wrong
 * scheme, non-numeric or out-of-bounds parameters, undecodable
 * parts — is a plain `false`, never a throw: a corrupt record must
 * behave exactly like a wrong password. Parameter bounds are
 * enforced before deriving so a crafted record cannot turn
 * verification into a denial of service.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false
  }
  const n = Number(parts[1])
  const r = Number(parts[2])
  const p = Number(parts[3])
  const paramsAreSane =
    Number.isInteger(n) &&
    n >= 2 &&
    n <= 2 ** 20 &&
    (n & (n - 1)) === 0 &&
    Number.isInteger(r) &&
    r >= 1 &&
    r <= 32 &&
    Number.isInteger(p) &&
    p >= 1 &&
    p <= 32
  if (!paramsAreSane) {
    return false
  }
  const salt = Buffer.from(parts[4] as string, 'base64url')
  const expected = Buffer.from(parts[5] as string, 'base64url')
  if (salt.length === 0 || expected.length === 0 || expected.length > 1024) {
    return false
  }
  let derived: Buffer
  try {
    derived = await scryptAsync(password, salt, expected.length, { N: n, r, p })
  } catch {
    // Parameters inside the sanity bounds can still exceed the
    // runtime's scrypt memory limit (Node's default maxmem rejects
    // e.g. N=2^20 with r=32): a derivation failure is a failed
    // verification, never a throw - the contract above holds for
    // every stored value, crafted or corrupt. (SOTA-V04-01)
    return false
  }
  return derived.length === expected.length && timingSafeEqual(derived, expected)
}
