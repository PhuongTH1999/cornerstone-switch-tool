// Hide secrets and personal data in a feedback log before anything is shown.
// The log is parsed in the browser and never sent anywhere, but people copy and screenshot it.

/** Shown in place of a hidden value. The viewer highlights it. */
export const MASK = '•••'

/** Keys whose value is a secret or personal data, in JSON ("key":"v") or Java map (key=v) form. Case-insensitive. */
const SECRET_KEYS = new Set([
  'authorization', 'atoken', 'jwt', 'otp', 'otpcode', 'otp_code', 'otpbanknet', 'pin', 'pass', 'password', 'passport',
  'phash', 'shash', 'authcode', 'auth_code', 'secret', 'signature', 'm-signature', 'cookie',
  'sessionkey', 'session_key', 'sessionid', 'fs-session-id', 'momo-session-key-tracking', 'agent_id', 'agentid',
  'wbsign', 'wbti', 'wbmtd', 'wbmky', 'wbcode',
  'phone', 'phonenumber', 'phone_number', 'msisdn', 'user', 'userid', 'user_id', 'username', 'email',
  'secureid', 'modelid', 'devicesecureid', 'devicemodelid', 'deviceid', 'device_os_id', 'checksum', 'publickey',
  'ssid', 'bssid', 'cardnumber', 'rowcardnum', 'rowcardid', 'accid', 'idcard', 'personalid',
])
/** Any key that ends in token, hash, phone, msisdn or email (accessToken, DEVICE_TOKEN, source_agent_phone, …). */
const SECRET_SUFFIX = /(token|hash|phone|msisdn|email)$/i

/** Request-signing fields of the MoMo app: wbSign, wbCode, wbti, wbmw, wbmtd, wbmky, … */
const SIGNING_KEY = /^wb[a-z]{1,6}$/i

export function isSecretKey(key: string): boolean {
  const k = key.toLowerCase()
  return SECRET_KEYS.has(k) || SECRET_SUFFIX.test(k) || SIGNING_KEY.test(k)
}

// "key": "value" | "key": 123 | "key": "value cut off by the logger at the end of the line
const JSON_PAIR = /("([\w$.-]+)"\s*:\s*)("(?:[^"\\]|\\.)*(?:"|$)|-?\d[\d.eE+-]*)/g
// key=value inside {a=b, c=d} or a query string
// The value may not start with { or [: then it is a nested map, and its own pairs are checked one by one
const MAP_PAIR = /(^|[\s{,?&(\[])([\w$.-]+)=([^,{}\[\]\s&)][^,}\]\s&)]*)/g
// Vietnamese mobile numbers: 0xxxxxxxxx or 84xxxxxxxxx
const PHONE = /(?<![\w.])(?:\+?84|0)(?:3|5|7|8|9)\d{8}(?![\w.])/g
// JWT and bearer tokens anywhere
const JWT = /eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g
const BEARER = /\b(Bearer\s+)[\w.~+/=-]{12,}/gi
// The account id inside the User-Agent: "… AgentID/123456"
const AGENT_IN_UA = /\b(AgentID\/)\d+/g

export interface MaskResult { text: string, count: number }

/** Replace every secret value with MASK and count how many were hidden. */
export function maskSecrets(text: string): MaskResult {
  let count = 0
  const hit = () => { count++ }
  let out = text.replace(JSON_PAIR, (m, lead: string, key: string, value: string) => {
    if (!isSecretKey(key) || value === '""' || value === `"${MASK}"`) return m
    hit()
    return `${lead}"${MASK}"`
  })
  out = out.replace(MAP_PAIR, (m, lead: string, key: string, value: string) => {
    if (!isSecretKey(key) || value === MASK || value === 'null') return m
    hit()
    return `${lead}${key}=${MASK}`
  })
  out = out.replace(JWT, () => { hit(); return MASK })
  out = out.replace(BEARER, (_m, lead: string) => { hit(); return lead + MASK })
  out = out.replace(AGENT_IN_UA, (_m, lead: string) => { hit(); return lead + MASK })
  out = out.replace(PHONE, () => { hit(); return MASK })
  return { text: out, count }
}

/** Deep copy of a JSON value with secret keys and phone numbers hidden (for events that did not go through maskSecrets). */
export function maskDeep(value: unknown, depth = 0): unknown {
  if (depth > 20) return value
  if (Array.isArray(value)) return value.map(item => maskDeep(item, depth + 1))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = isSecretKey(key) && item !== null && item !== '' && typeof item !== 'boolean' && typeof item !== 'object' ? MASK : maskDeep(item, depth + 1)
    }
    return out
  }
  if (typeof value === 'string') return maskSecrets(value).text
  return value
}
