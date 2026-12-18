import crypto from 'node:crypto';
import iconv from 'iconv-lite';
import type { EncodingType } from '../src/types/telegram.ts';

let globalSeqCounter = 1;

export function nextSequenceNumber(): number {
  const val = globalSeqCounter;
  globalSeqCounter = (globalSeqCounter % 999999999) + 1;
  return val;
}

export function encodeTextToBuffer(text: string, encoding: EncodingType): Buffer {
  if (encoding === 'euc-kr') {
    return iconv.encode(text, 'cp949');
  }
  return Buffer.from(text, 'utf8');
}

export function decodeBufferToText(buf: Buffer, encoding: EncodingType): string {
  if (encoding === 'euc-kr') {
    return iconv.decode(buf, 'cp949');
  }
  return buf.toString('utf8');
}

export function bufferToHex(buf: Buffer, maxBytes = 512): string {
  const slice = buf.length > maxBytes ? buf.subarray(0, maxBytes) : buf;
  const parts: string[] = [];
  for (let i = 0; i < slice.length; i++) {
    parts.push(slice[i].toString(16).toUpperCase().padStart(2, '0'));
  }
  return buf.length > maxBytes ? `${parts.join(' ')} ...` : parts.join(' ');
}

function padTwo(n: number): string {
  return String(n).padStart(2, '0');
}

export function expandPattern(pattern: string, seqNum: number): string {
  const now = new Date();
  const yyyy = String(now.getFullYear());
  const mm = padTwo(now.getMonth() + 1);
  const dd = padTwo(now.getDate());
  const hh = padTwo(now.getHours());
  const mi = padTwo(now.getMinutes());
  const ss = padTwo(now.getSeconds());
  const ms = String(now.getMilliseconds()).padStart(3, '0');

  return pattern.replace(/\{\{([^}]+)\}\}/g, (_match, rawExpr: string) => {
    const expr = rawExpr.trim();
    const [rawKey, rawArg] = expr.split(':');
    const key = rawKey.trim().toUpperCase();
    const arg = rawArg?.trim();

    switch (key) {
      case 'DATE': {
        if (arg === 'YYMMDD') return `${yyyy.slice(2)}${mm}${dd}`;
        return `${yyyy}${mm}${dd}`;
      }
      case 'TIME': {
        if (arg === 'HHmmssSSS') return `${hh}${mi}${ss}${ms}`;
        return `${hh}${mi}${ss}`;
      }
      case 'DATETIME':
        return `${yyyy}${mm}${dd}${hh}${mi}${ss}`;
      case 'TIMESTAMP':
        return String(Date.now());
      case 'SEQ': {
        const width = Math.max(1, Math.min(18, parseInt(arg || '6', 10) || 6));
        const mod = Math.pow(10, Math.min(width, 9));
        return String(seqNum % mod).padStart(width, '0').slice(-width);
      }
      case 'RAND_NUM': {
        const width = Math.max(1, Math.min(18, parseInt(arg || '4', 10) || 4));
        let out = '';
        while (out.length < width) {
          out += String(crypto.randomInt(0, 10));
        }
        return out.slice(0, width);
      }
      case 'RAND_HEX': {
        const width = Math.max(1, Math.min(32, parseInt(arg || '8', 10) || 8));
        return crypto
          .randomBytes(Math.ceil(width / 2))
          .toString('hex')
          .toUpperCase()
          .slice(0, width);
      }
      case 'UUID':
        return crypto.randomUUID().toUpperCase();
      case 'GUID': {
        const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
        const seqPart = String(seqNum % 10000).padStart(4, '0');
        return `${yyyy}${mm}${dd}${hh}${mi}${ss}${ms}${rand}${seqPart}`;
      }
      default:
        return `{{${expr}}}`;
    }
  });
}
