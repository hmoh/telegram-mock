import type { TcpFramingType } from '../src/types/mockStudio.ts';

export function getFramingHeaderSize(framing: TcpFramingType): number {
  if (framing === 'LEN_4') return 4;
  if (framing === 'LEN_6') return 6;
  return 0;
}

export function wrapTcpFrame(
  body: Buffer,
  framing: TcpFramingType,
  includeHeaderInLength: boolean
): Buffer {
  const hdrSize = getFramingHeaderSize(framing);
  if (hdrSize === 0) return body;
  const totalLen = body.length + (includeHeaderInLength ? hdrSize : 0);
  const hdrText = String(totalLen).padStart(hdrSize, '0').slice(-hdrSize);
  return Buffer.concat([Buffer.from(hdrText, 'ascii'), body]);
}

/**
 * Extracts complete length-prefixed frames from a cumulative TCP buffer.
 * Returns extracted body buffers (without framing header) and remaining unparsed bytes.
 */
export function extractTcpFrames(
  buffer: Buffer,
  framing: TcpFramingType,
  includeHeaderInLength: boolean
): { frames: Buffer[]; remainder: Buffer } {
  const hdrSize = getFramingHeaderSize(framing);
  if (hdrSize === 0) {
    if (buffer.length === 0) return { frames: [], remainder: buffer };
    return { frames: [buffer], remainder: Buffer.alloc(0) };
  }

  const frames: Buffer[] = [];
  let offset = 0;

  while (buffer.length - offset >= hdrSize) {
    const hdrText = buffer.subarray(offset, offset + hdrSize).toString('ascii');
    const declaredLen = parseInt(hdrText, 10);
    if (Number.isNaN(declaredLen) || declaredLen < 0) {
      // Fallback: treat entire remaining buffer as one frame to avoid deadlock on malformed stream
      frames.push(buffer.subarray(offset));
      offset = buffer.length;
      break;
    }

    const bodyLen = includeHeaderInLength
      ? Math.max(0, declaredLen - hdrSize)
      : declaredLen;
    const fullFrameLen = hdrSize + bodyLen;

    if (buffer.length - offset < fullFrameLen) {
      break;
    }

    frames.push(buffer.subarray(offset + hdrSize, offset + fullFrameLen));
    offset += fullFrameLen;
  }

  return {
    frames,
    remainder: buffer.subarray(offset),
  };
}
