import type { CharByteSpan, EncodingType } from '../types/telegram';

let eucKrEncodeMap: Map<string, [number, number]> | null = null;
const utf8Encoder = new TextEncoder();

/**
 * Builds a complete Unicode -> EUC-KR/CP949 2-byte lookup table using the
 * browser's native WHATWG TextDecoder('euc-kr') implementation.
 */
function getEucKrEncodeMap(): Map<string, [number, number]> {
  if (eucKrEncodeMap) {
    return eucKrEncodeMap;
  }

  const map = new Map<string, [number, number]>();
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder('euc-kr');
  } catch {
    eucKrEncodeMap = map;
    return map;
  }

  const pair = new Uint8Array(2);

  // Pass 1: Standard KS X 1001 range (0xA1..0xFE x 0xA1..0xFE)
  for (let b1 = 0xa1; b1 <= 0xfe; b1++) {
    pair[0] = b1;
    for (let b2 = 0xa1; b2 <= 0xfe; b2++) {
      pair[1] = b2;
      const ch = decoder.decode(pair);
      if (ch.length === 1 && ch !== '\uFFFD' && !map.has(ch)) {
        map.set(ch, [b1, b2]);
      }
    }
  }

  // Pass 2: CP949 / UHC extended Hangul & symbols
  for (let b1 = 0x81; b1 <= 0xfe; b1++) {
    pair[0] = b1;
    for (let b2 = 0x41; b2 <= 0xfe; b2++) {
      if ((b2 > 0x5a && b2 < 0x61) || (b2 > 0x7a && b2 < 0x81)) continue;
      pair[1] = b2;
      const ch = decoder.decode(pair);
      if (ch.length === 1 && ch !== '\uFFFD' && !map.has(ch)) {
        map.set(ch, [b1, b2]);
      }
    }
  }

  eucKrEncodeMap = map;
  return map;
}

export interface EncodedPayload {
  bytes: Uint8Array;
  charSpans: CharByteSpan[];
}

export function encodePayloadWithSpans(input: string, encoding: EncodingType): EncodedPayload {
  const byteList: number[] = [];
  const charSpans: CharByteSpan[] = [];
  const eucMap = encoding === 'euc-kr' ? getEucKrEncodeMap() : null;

  let charIndex = 0;
  for (const ch of input) {
    const byteStart = byteList.length;

    if (encoding === 'utf-8') {
      const encoded = utf8Encoder.encode(ch);
      for (let i = 0; i < encoded.length; i++) {
        byteList.push(encoded[i]);
      }
    } else {
      const code = ch.codePointAt(0) ?? 0x3f;
      if (code <= 0x7f) {
        byteList.push(code);
      } else {
        const pair = eucMap?.get(ch);
        if (pair) {
          byteList.push(pair[0], pair[1]);
        } else {
          // Unmappable character fallback to '?' (1 byte)
          byteList.push(0x3f);
        }
      }
    }

    const byteEnd = byteList.length;
    charSpans.push({
      char: ch,
      charIndex,
      byteStart,
      byteEnd,
      byteLength: byteEnd - byteStart,
    });
    charIndex++;
  }

  return {
    bytes: new Uint8Array(byteList),
    charSpans,
  };
}

export function decodeByteRange(
  bytes: Uint8Array,
  start: number,
  end: number,
  encoding: EncodingType
): string {
  if (start >= bytes.length || end <= start) return '';
  const safeEnd = Math.min(end, bytes.length);
  const slice = bytes.slice(start, safeEnd);
  try {
    const decoder = new TextDecoder(encoding, { fatal: false });
    return decoder.decode(slice);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(slice);
  }
}

export function formatHexPreview(bytes: Uint8Array, start: number, end: number): string {
  if (start >= bytes.length || end <= start) return '';
  const safeEnd = Math.min(end, bytes.length);
  const parts: string[] = [];
  for (let i = start; i < safeEnd; i++) {
    parts.push(bytes[i].toString(16).toUpperCase().padStart(2, '0'));
  }
  return parts.join(' ');
}

export function getByteLength(text: string, encoding: EncodingType): number {
  return encodePayloadWithSpans(text, encoding).bytes.length;
}
