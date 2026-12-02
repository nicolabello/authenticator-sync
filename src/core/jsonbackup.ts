import { base32Encode } from './encoding';
import { makeEntry } from './otpauth';
import type { OtpEntry } from './types';

export interface JsonBackup {
  entries: OtpEntry[];
  /** One message per account that couldn't be read. */
  errors: string[];
}

/** True for text that looks like a JSON document rather than otpauth:// lines. */
export function isJsonBackup(text: string): boolean {
  return /^\s*[{[]/.test(text);
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown): number | undefined => (v === undefined || v === null || v === '' ? undefined : Number(v));

/** authenticator.cc stores hex secrets as types "hex" (TOTP) and "hhex" (HOTP). */
const TYPES: Record<string, { type: OtpEntry['type']; hex: boolean }> = {
  totp: { type: 'totp', hex: false },
  hotp: { type: 'hotp', hex: false },
  hex: { type: 'totp', hex: true },
  hhex: { type: 'hotp', hex: true },
};

function hexToBase32(hex: string): string {
  if (!/^([0-9a-f]{2})+$/i.test(hex)) throw new Error('Invalid hex secret');
  return base32Encode(Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16)));
}

function readAccount(a: Record<string, unknown>, nameField: string): OtpEntry {
  if (a.encrypted === true || a.dataType === 'EncOTPStorage') {
    throw new Error('Encrypted — remove the extension’s password, then download the backup again');
  }
  const typeName = (str(a.type) || 'totp').toLowerCase();
  const kind = TYPES[typeName];
  if (!kind) throw new Error(`Unsupported account type "${typeName}" (e.g. Steam) — not standard TOTP`);
  const secret = str(a.secret);
  return makeEntry({
    type: kind.type,
    secret: kind.hex && secret ? hexToBase32(secret) : secret,
    issuer: str(a.issuer),
    name: str(a[nameField]),
    algorithm: str(a.algorithm) || undefined,
    digits: num(a.digits),
    period: num(a.period),
    counter: num(a.counter),
  });
}

/** Pick out the account list and the field holding the account name, for each known layout. */
function accountList(data: unknown): { accounts: unknown[]; nameField: string } {
  // A bare array of accounts.
  if (Array.isArray(data)) return { accounts: data, nameField: 'name' };
  if (typeof data !== 'object' || data === null) throw new Error('No accounts in the JSON backup');
  const obj = data as Record<string, unknown>;
  // `{ "version": "2.0", "accounts": [{ "issuer", "name", "secret", … }] }`
  if ('accounts' in obj) {
    if (!Array.isArray(obj.accounts)) throw new Error('No accounts in the JSON backup');
    return { accounts: obj.accounts, nameField: 'name' };
  }
  // authenticator.cc: `{ "<hash>": { "account", "issuer", "secret", "type", … }, … }`. Encrypted
  // backups add key records (`"key": {…}`, `"enc"`/`"hash"` strings, or entries with dataType
  // "Key"); skip them, and any other non-object value, so unrelated JSON isn't read as accounts.
  const accounts = Object.entries(obj)
    .filter(([k, v]) => k !== 'key' && typeof v === 'object' && v !== null && (v as { dataType?: unknown }).dataType !== 'Key')
    .map(([, v]) => v);
  if (!accounts.length) throw new Error('No accounts in the JSON backup');
  return { accounts, nameField: 'account' };
}

/**
 * Parse a Chrome Authenticator extension JSON backup. Accepts both
 * `{ "version": "2.0", "accounts": [{ "issuer", "name", "secret", "algorithm", "digits", "period" }, …] }`
 * (or a bare array of such accounts) and authenticator.cc's `{ "<hash>": { "account", "issuer", "secret", "type", … } }`.
 */
export function parseJsonBackup(text: string): JsonBackup {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Not valid JSON');
  }
  const { accounts, nameField } = accountList(data);

  const result: JsonBackup = { entries: [], errors: [] };
  accounts.forEach((raw, i) => {
    const a = (raw ?? {}) as Record<string, unknown>;
    const label = [str(a.issuer), str(a[nameField])].filter(Boolean).join(': ');
    try {
      if (typeof raw !== 'object' || raw === null) throw new Error('Not an account object');
      result.entries.push(readAccount(a, nameField));
    } catch (err) {
      result.errors.push(`Account ${i + 1}${label ? ` (${label})` : ''}: ${(err as Error).message}`);
    }
  });
  return result;
}
