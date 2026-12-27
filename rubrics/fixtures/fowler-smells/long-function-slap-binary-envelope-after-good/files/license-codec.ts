export interface DecodedLicensePayload {
  readonly canonicalBytes: Buffer;
  readonly normalizedArmor: string;
  readonly issuerKeyBytes: Buffer;
  readonly edition: string;
  readonly issuedAtMs: number;
  readonly expiresAtMs: number;
}

export function decodeBinaryLicense(bytes: Buffer): DecodedLicensePayload {
  if (bytes.length < 16) {
    throw new Error('Invalid binary license payload.');
  }
  return {
    canonicalBytes: bytes,
    normalizedArmor: `-----BEGIN LICENSE-----\n${bytes.toString('base64')}\n-----END LICENSE-----\n`,
    issuerKeyBytes: bytes.subarray(0, 8),
    edition: 'standard',
    issuedAtMs: 1_700_000_000_000,
    expiresAtMs: 1_800_000_000_000,
  };
}
