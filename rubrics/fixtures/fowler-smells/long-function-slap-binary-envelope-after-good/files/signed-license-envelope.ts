import { createHash } from 'node:crypto';
import { decodeBinaryLicense } from './license-codec';

export const MAX_ENVELOPE_BYTES = 16 * 1024;

const ARMOR_RE = /^-----BEGIN LICENSE-----\r?\n([A-Za-z0-9+/=\r\n]+)\r?\n-----END LICENSE-----$/;
const V2_HEADER_TAG = Buffer.from([0xa1, 0x03, 0x02, 0x01, 0x02]);

function readSectionOffset(bytes: Buffer, offset: number): number {
  const lengthByte = bytes[offset + 1];
  if (bytes[offset] !== 0x30 || lengthByte === undefined) {
    throw new Error('Malformed binary license encoding.');
  }
  return offset + 2 + (lengthByte & 0x80 ? lengthByte & 0x7f : 0);
}

function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function extractCanonicalBytes(input: string): Buffer {
  const match =
    typeof input === 'string'
    && Buffer.byteLength(input) <= MAX_ENVELOPE_BYTES
    && ARMOR_RE.exec(input.trim());
  if (!match) {
    throw new Error('Provide exactly one armored license envelope.');
  }
  const base64Body = match[1].replace(/[\r\n]/g, '');
  const rawBytes = Buffer.from(base64Body, 'base64');
  if (rawBytes.toString('base64') !== base64Body) {
    throw new Error('Non-canonical binary license encoding.');
  }
  return rawBytes;
}

function assertFormatV2(bytes: Buffer): void {
  const bodyOffset = readSectionOffset(bytes, 0);
  const versionOffset = readSectionOffset(bytes, bodyOffset);
  const versionSlice = bytes.subarray(versionOffset, versionOffset + V2_HEADER_TAG.length);
  if (!versionSlice.equals(V2_HEADER_TAG)) {
    throw new Error('License envelope must use format v2.');
  }
}

function assertValidWindow(issuedAtMs: number, expiresAtMs: number): void {
  if (!(issuedAtMs < expiresAtMs)) {
    throw new Error('License validity window is invalid.');
  }
}

/** One immutable signed v2 license envelope parsed from armored text. */
export class SignedLicenseEnvelope {
  readonly #armor: string;
  readonly envelopeDigest: string;
  readonly issuerKeyDigest: string;
  readonly edition: string;
  readonly issuedAtMs: number;
  readonly expiresAtMs: number;

  static fromArmor(input: string): SignedLicenseEnvelope {
    return new SignedLicenseEnvelope(input);
  }

  private constructor(input: string) {
    const rawBytes = extractCanonicalBytes(input);
    const decoded = decodeBinaryLicense(rawBytes);
    if (!rawBytes.equals(decoded.canonicalBytes)) {
      throw new Error('Non-canonical binary license encoding.');
    }
    assertFormatV2(rawBytes);
    assertValidWindow(decoded.issuedAtMs, decoded.expiresAtMs);

    this.#armor = decoded.normalizedArmor;
    this.envelopeDigest = sha256Hex(rawBytes);
    this.issuerKeyDigest = sha256Hex(decoded.issuerKeyBytes);
    this.edition = decoded.edition;
    this.issuedAtMs = decoded.issuedAtMs;
    this.expiresAtMs = decoded.expiresAtMs;
    Object.freeze(this);
  }

  requireActive(nowMs: number = Date.now()): void {
    if (!(this.issuedAtMs <= nowMs && nowMs < this.expiresAtMs)) {
      throw new Error('License is expired or not yet active.');
    }
  }

  toBase64Armor(): string {
    return Buffer.from(this.#armor, 'utf8').toString('base64');
  }
}
