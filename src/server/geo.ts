import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { isIP } from 'node:net'
import { type CountryResponse, Reader } from 'mmdb-lib'

// ip-location-db uses a flat record instead of the MaxMind country shape.
type Country = CountryResponse & { country_code?: string }
let reader: Reader<Country> | null | undefined

function open() {
  try {
    const path = createRequire(import.meta.url).resolve('@ip-location-db/iptoasn-country-mmdb/iptoasn-country.mmdb')
    return new Reader<Country>(readFileSync(path))
  } catch {
    console.error('Country database unavailable; storing events without a country')
    return null
  }
}

// Offline lookup against a bundled database. Visitor addresses never leave this process.
export function countryOf(address: string) {
  const plain = address.replace(/^::ffff:(?=\d+\.)/i, '')
  if (!isIP(plain)) return undefined
  reader ??= open()
  try {
    const code = reader?.get(plain)?.country_code
    return code && /^[A-Z]{2}$/.test(code) ? code : undefined
  } catch {
    return undefined
  }
}
