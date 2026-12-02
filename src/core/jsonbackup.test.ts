import { describe, expect, it } from 'vitest';
import { base32Decode } from './encoding';
import { isJsonBackup, parseJsonBackup } from './jsonbackup';

// Shape of the extension's JSON export. All secrets are fake test values.
const account = (overrides: Record<string, unknown> = {}) => ({
  algorithm: 'SHA1',
  color: '#06b6d4',
  createdAt: 1794875251257,
  digits: 6,
  id: '17948752512570bvieia',
  issuer: 'Zoho',
  name: 'info@example.com',
  period: 30,
  secret: 'JBSWY3DPEHPK3PXP',
  updatedAt: 1794875251259,
  ...overrides,
});

const backup = (accounts: unknown[]) =>
  JSON.stringify({ version: '2.0', exportDate: '2026-12-02T13:21:14.283Z', appVersion: '1.16.4', accountCount: accounts.length, accounts });

describe('isJsonBackup', () => {
  it('detects JSON objects and arrays, ignoring leading whitespace', () => {
    expect(isJsonBackup('{"accounts":[]}')).toBe(true);
    expect(isJsonBackup('\n  [ ]')).toBe(true);
    expect(isJsonBackup('otpauth://totp/x?secret=AA')).toBe(false);
    expect(isJsonBackup('x {')).toBe(false);
  });
});

describe('parseJsonBackup', () => {
  it('reads the extension export', () => {
    const r = parseJsonBackup(
      backup([account(), account({ issuer: ' Fast ', name: 'dave', secret: 'mfrg gzdf', algorithm: 'sha256', digits: 8, period: 60 })]),
    );
    expect(r.errors).toEqual([]);
    expect(r.entries).toEqual([
      { secret: base32Decode('JBSWY3DPEHPK3PXP'), issuer: 'Zoho', name: 'info@example.com', algorithm: 'SHA1', digits: 6, period: 30, type: 'totp', counter: 0 },
      { secret: base32Decode('MFRGGZDF'), issuer: 'Fast', name: 'dave', algorithm: 'SHA256', digits: 8, period: 60, type: 'totp', counter: 0 },
    ]);
  });

  it('applies defaults for missing fields and accepts numeric strings', () => {
    const r = parseJsonBackup(
      JSON.stringify([
        { secret: 'GEZDGNBV', digits: '7', period: '', algorithm: '' },
        { secret: 'GEZDGNBV', digits: null, name: 'n' },
      ]),
    );
    expect(r.errors).toEqual([]);
    expect(r.entries).toEqual([
      { secret: base32Decode('GEZDGNBV'), issuer: '', name: '', algorithm: 'SHA1', digits: 7, period: 30, type: 'totp', counter: 0 },
      { secret: base32Decode('GEZDGNBV'), issuer: '', name: 'n', algorithm: 'SHA1', digits: 6, period: 30, type: 'totp', counter: 0 },
    ]);
  });

  it('reads HOTP accounts with their counter', () => {
    const r = parseJsonBackup(backup([account({ type: 'HOTP', counter: 5 })]));
    expect(r.entries[0]).toMatchObject({ type: 'hotp', counter: 5 });
  });

  it('skips bad accounts with their position and label', () => {
    const r = parseJsonBackup(
      backup([
        account({ secret: '' }),
        account({ issuer: '', name: '', digits: 11 }),
        account({ type: 'steam' }),
        account({ name: '', algorithm: 'SHA3' }),
        null,
        'x',
        account(),
      ]),
    );
    expect(r.entries).toHaveLength(1);
    expect(r.errors).toEqual([
      'Account 1 (Zoho: info@example.com): Missing secret',
      'Account 2: Invalid digits',
      'Account 3 (Zoho: info@example.com): Unsupported account type "steam" (e.g. Steam) — not standard TOTP',
      'Account 4 (Zoho): Unsupported algorithm "SHA3"',
      'Account 5: Not an account object',
      'Account 6: Not an account object',
    ]);
  });

  it('ignores non-string text fields', () => {
    const r = parseJsonBackup(backup([account({ issuer: 42, name: ['x'] })]));
    expect(r.entries[0]).toMatchObject({ issuer: '', name: '' });
  });

  it('rejects invalid JSON and JSON without accounts', () => {
    expect(() => parseJsonBackup('{oops')).toThrow('Not valid JSON');
    expect(() => parseJsonBackup('{"accounts":{}}')).toThrow('No accounts in the JSON backup');
    expect(() => parseJsonBackup('{"version":"2.0","list":null}')).toThrow('No accounts in the JSON backup');
    expect(() => parseJsonBackup('{"key":{"enc":"x","hash":"y"}}')).toThrow('No accounts in the JSON backup');
    expect(() => parseJsonBackup('null')).toThrow('No accounts in the JSON backup');
    expect(() => parseJsonBackup('42')).toThrow('No accounts in the JSON backup');
  });
});

describe('parseJsonBackup with an authenticator.cc backup', () => {
  // Shape written by authenticator.cc's "Download backup file": keyed by hash, defaults omitted.
  const cc = (entries: Record<string, unknown>) => JSON.stringify(entries, null, 2).replace(/\n/g, '\r\n');
  const item = (overrides: Record<string, unknown> = {}) => ({
    encrypted: false,
    hash: 'b1946ac9-2f0e-4a5a-9d1e-1f6a5c3d2e10',
    index: 0,
    type: 'totp',
    secret: 'JBSWY3DPEHPK3PXP',
    issuer: 'ExampleCo',
    account: 'alice@example.com',
    dataType: 'OTPStorage',
    ...overrides,
  });

  it('reads entries, applying defaults for omitted fields', () => {
    const r = parseJsonBackup(
      cc({
        a: item(),
        b: item({ index: 1, issuer: undefined, account: 'bob', algorithm: 'SHA512', digits: 8, period: 60, pinned: true }),
        c: item({ index: 2, type: 'hotp', counter: 7 }),
      }),
    );
    expect(r.errors).toEqual([]);
    expect(r.entries).toEqual([
      { secret: base32Decode('JBSWY3DPEHPK3PXP'), issuer: 'ExampleCo', name: 'alice@example.com', algorithm: 'SHA1', digits: 6, period: 30, type: 'totp', counter: 0 },
      { secret: base32Decode('JBSWY3DPEHPK3PXP'), issuer: '', name: 'bob', algorithm: 'SHA512', digits: 8, period: 60, type: 'totp', counter: 0 },
      { secret: base32Decode('JBSWY3DPEHPK3PXP'), issuer: 'ExampleCo', name: 'alice@example.com', algorithm: 'SHA1', digits: 6, period: 30, type: 'hotp', counter: 7 },
    ]);
  });

  it('reads older entries without a type or dataType as TOTP', () => {
    const r = parseJsonBackup(cc({ a: { secret: 'GEZDGNBV', account: 'old' } }));
    expect(r.entries).toEqual([{ secret: base32Decode('GEZDGNBV'), issuer: '', name: 'old', algorithm: 'SHA1', digits: 6, period: 30, type: 'totp', counter: 0 }]);
  });

  it('decodes hex secrets for the hex and hhex types', () => {
    const r = parseJsonBackup(cc({ a: item({ type: 'hex', secret: '0102ABff' }), b: item({ type: 'HHEX', secret: '0a0b', counter: 2 }) }));
    expect(r.errors).toEqual([]);
    expect(r.entries.map((e) => [Array.from(e.secret), e.type, e.counter])).toEqual([
      [[1, 2, 0xab, 0xff], 'totp', 0],
      [[10, 11], 'hotp', 2],
    ]);
  });

  it('skips Steam, Battle.net, encrypted entries and bad hex, and ignores key records', () => {
    const r = parseJsonBackup(
      cc({
        key: { enc: 'U2FsdGVkX1-fake', hash: 'x' },
        enc: 'U2FsdGVkX1-fake',
        hash: 'x',
        'c8a1e0f2-0000-4000-8000-000000000000': { dataType: 'Key', id: 'k', salt: 's', hash: 'h', version: 3 },
        a: item({ type: 'steam', account: 'gaben' }),
        b: item({ type: 'battle' }),
        c: item({ encrypted: true, secret: 'U2FsdGVkX1-fake' }),
        d: { dataType: 'EncOTPStorage', keyId: 'k', data: 'U2FsdGVkX1-fake', index: 3 },
        e: item({ type: 'hex', secret: 'abc' }),
        f: item({ type: 'hex', secret: 'zz' }),
        g: item({ type: 'hex', secret: '' }),
        n: null,
        h: item(),
      }),
    );
    expect(r.entries).toHaveLength(1);
    expect(r.errors).toEqual([
      'Account 1 (ExampleCo: gaben): Unsupported account type "steam" (e.g. Steam) — not standard TOTP',
      'Account 2 (ExampleCo: alice@example.com): Unsupported account type "battle" (e.g. Steam) — not standard TOTP',
      'Account 3 (ExampleCo: alice@example.com): Encrypted — remove the extension’s password, then download the backup again',
      'Account 4: Encrypted — remove the extension’s password, then download the backup again',
      'Account 5 (ExampleCo: alice@example.com): Invalid hex secret',
      'Account 6 (ExampleCo: alice@example.com): Invalid hex secret',
      'Account 7 (ExampleCo: alice@example.com): Missing secret',
    ]);
  });
});
