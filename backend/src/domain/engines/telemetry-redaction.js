/**
 * Redaction of sensitive data before telemetry is stored as evidence.
 * Pure, no I/O. Stored evidence is built from an explicit allow-list of fields and the
 * free-text message is additionally scrubbed, so a secret that sneaks into a log line
 * cannot reach the database.
 */

const SENSITIVE_KEY = /(authorization|api[-_]?key|secret|passw(or)?d|passwd|cookie|set-cookie|bearer|access[-_]?token|refresh[-_]?token|id[-_]?token|card|pan\b|cvv|cvc|iban|account[-_]?number|ssn|private[-_]?key)/i;

const PATTERNS = [
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{3,}/gi, '$1 [REDACTED]'],
  [/\bgsk_[A-Za-z0-9]{10,}\b/g, '[REDACTED_KEY]'],
  [/\bsk-[A-Za-z0-9]{16,}\b/g, '[REDACTED_KEY]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, '[REDACTED_JWT]'],
  [/(authorization|api[-_]?key|secret|password|token)\s*[=:]\s*(?:(?:Bearer|Basic)\s+)?\S+/gi, '$1=[REDACTED]'],
  // 13-19 digit runs (card numbers / long account numbers), allowing space or dash separators.
  [/\b(?:\d[ -]?){13,19}\b/g, '[REDACTED_NUMBER]'],
];

/**
 * @param {unknown} text
 * @returns {string}
 */
export function redactText(text) {
  let out = String(text ?? '');
  for (const [pattern, replacement] of PATTERNS) {
    out = out.replace(pattern, /** @type {string} */ (replacement));
  }
  return out;
}

/**
 * @param {string} key
 */
export function isSensitiveKey(key) {
  return SENSITIVE_KEY.test(key);
}

/**
 * Copy only allow-listed keys; sensitive keys are dropped even if allow-listed.
 * Free-text values are text-redacted; identifier keys (ids, pod names, ...) are copied
 * verbatim because digit-run scrubbing would corrupt them.
 * @param {Record<string, unknown>} fields
 * @param {readonly string[]} allowList
 * @param {readonly string[]} [identifierKeys]
 * @returns {Record<string, unknown>}
 */
export function pickSafeFields(fields, allowList, identifierKeys = []) {
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const key of allowList) {
    if (!(key in fields) || isSensitiveKey(key)) continue;
    const value = fields[key];
    if (value == null) continue;
    out[key] =
      typeof value === 'string' && !identifierKeys.includes(key)
        ? redactText(value)
        : value;
  }
  return out;
}
