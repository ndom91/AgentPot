const regions = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'code' })

export function countryName(code: string) {
  try {
    return regions.of(code) ?? code
  } catch {
    return code
  }
}

// Regional indicator symbols start at U+1F1E6 for "A".
function flag(code: string) {
  return String.fromCodePoint(...[...code].map((c) => 0x1f1a5 + c.charCodeAt(0)))
}

export function CountryFlag({ code }: { code: string | null }) {
  if (!code || !/^[A-Z]{2}$/.test(code)) return null
  const name = countryName(code)
  return (
    <span className="country-flag" role="img" aria-label={name} title={name}>
      {flag(code)}
    </span>
  )
}
