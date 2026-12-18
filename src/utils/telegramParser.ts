import type {
  CharByteSpan,
  EncodingType,
  FieldDefinition,
  MessageModel,
  ParsedFieldResult,
  TelegramParseSummary,
} from '../types/telegram';
import { decodeByteRange, encodePayloadWithSpans, formatHexPreview } from './byteCodec';

const MAX_OCCURS_SAFETY_LIMIT = 500;

export function resolveEffectiveFields(
  model: MessageModel,
  allModels: MessageModel[]
): FieldDefinition[] {
  if (!model.linkedHeaderId) {
    return model.fields;
  }
  const headerModel = allModels.find((m) => m.id === model.linkedHeaderId);
  if (!headerModel || headerModel.id === model.id) {
    return model.fields;
  }
  const headerFields = headerModel.fields.map((f) => ({
    ...f,
    section: 'HEADER' as const,
  }));
  return [...headerFields, ...model.fields];
}

export function computeStaticModelByteLength(
  fields: FieldDefinition[]
): { fixedBytes: number; hasDynamicOccurs: boolean } {
  let total = 0;
  let hasDynamic = false;
  let i = 0;

  while (i < fields.length) {
    const f = fields[i];
    if (f.type === 'GROUP_START') {
      const endIdx = findMatchingGroupEnd(fields, i);
      const inner = fields.slice(i + 1, endIdx);
      const innerStats = computeStaticModelByteLength(inner);
      if (f.occursMode === 'FIXED') {
        const count = Math.max(0, parseInt(f.occursValue || '0', 10) || 0);
        total += innerStats.fixedBytes * count;
        if (innerStats.hasDynamicOccurs) hasDynamic = true;
      } else {
        hasDynamic = true;
      }
      i = endIdx + 1;
    } else if (f.type === 'GROUP_END') {
      i++;
    } else {
      total += Math.max(0, Number(f.length) || 0);
      i++;
    }
  }

  return { fixedBytes: total, hasDynamicOccurs: hasDynamic };
}

function findMatchingGroupEnd(fields: FieldDefinition[], startIndex: number): number {
  let depth = 0;
  for (let i = startIndex; i < fields.length; i++) {
    if (fields[i].type === 'GROUP_START') depth++;
    else if (fields[i].type === 'GROUP_END') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return fields.length;
}

function formatNumericValue(trimmed: string, decimal?: number): string {
  if (!trimmed) return '0';
  const sign = trimmed.startsWith('-') || trimmed.startsWith('+') ? trimmed[0] : '';
  const digits = sign ? trimmed.slice(1) : trimmed;
  if (!/^\d+$/.test(digits)) return trimmed;

  if (decimal && decimal > 0) {
    const padded = digits.padStart(decimal + 1, '0');
    const intPart = padded.slice(0, padded.length - decimal).replace(/^0+(?=\d)/, '');
    const fracPart = padded.slice(padded.length - decimal);
    const formattedInt = Number(intPart).toLocaleString('en-US');
    return `${sign === '-' ? '-' : ''}${formattedInt}.${fracPart}`;
  }

  const normalized = digits.replace(/^0+(?=\d)/, '');
  const asNum = Number(normalized);
  if (Number.isSafeInteger(asNum)) {
    return `${sign === '-' ? '-' : ''}${asNum.toLocaleString('en-US')}`;
  }
  return `${sign === '-' ? '-' : ''}${normalized}`;
}

export function parseFlatTelegram(
  rawInput: string,
  model: MessageModel,
  allModels: MessageModel[],
  encoding: EncodingType,
  options: { stripNewlines?: boolean } = {}
): TelegramParseSummary {
  const cleanedInput = options.stripNewlines
    ? rawInput.replace(/\r?\n/g, '')
    : rawInput;

  const { bytes, charSpans } = encodePayloadWithSpans(cleanedInput, encoding);
  const effectiveFields = resolveEffectiveFields(model, allModels);

  const results: ParsedFieldResult[] = [];
  const parseErrors: string[] = [];
  const parsedValuesById: Record<string, string> = {};

  let cursor = 0;
  let seq = 1;
  let totalExpectedBytes = 0;

  function hasEncodingBoundarySplit(start: number, end: number): boolean {
    if (end <= start) return false;
    for (let idx = 0; idx < charSpans.length; idx++) {
      const span = charSpans[idx];
      if (span.byteEnd <= start) continue;
      if (span.byteStart >= end) break;
      if (span.byteStart < start && span.byteEnd > start) return true;
      if (span.byteStart < end && span.byteEnd > end) return true;
    }
    return false;
  }

  function processBlock(
    blockFields: FieldDefinition[],
    depth: number,
    iterationIndex?: number,
    iterationTotal?: number,
    groupLabel?: string
  ) {
    let i = 0;
    while (i < blockFields.length) {
      const field = blockFields[i];

      if (field.type === 'GROUP_START') {
        const endIdx = findMatchingGroupEnd(blockFields, i);
        if (endIdx >= blockFields.length) {
          parseErrors.push(
            `그룹 [${field.fieldId || field.label}]에 대응하는 GROUP_END가 없습니다.`
          );
        }
        const innerFields = blockFields.slice(i + 1, endIdx);

        let repeatCount = 0;
        if (field.occursMode === 'FIXED') {
          repeatCount = Math.max(0, parseInt(field.occursValue || '0', 10) || 0);
        } else if (field.occursMode === 'REF_FIELD') {
          const refKey = (field.occursValue || '').trim();
          const refRaw = parsedValuesById[refKey];
          if (refRaw === undefined) {
            parseErrors.push(
              `반복부 [${field.fieldId || field.label}]가 참조하는 필드(${refKey || '미지정'})를 찾을 수 없습니다.`
            );
            repeatCount = 0;
          } else {
            const parsedCount = parseInt(refRaw.trim(), 10);
            if (Number.isNaN(parsedCount) || parsedCount < 0) {
              parseErrors.push(
                `반복 횟수 참조 필드(${refKey}) 값 '${refRaw}'이 유효한 숫자가 아닙니다.`
              );
              repeatCount = 0;
            } else {
              repeatCount = parsedCount;
            }
          }
        }

        if (repeatCount > MAX_OCCURS_SAFETY_LIMIT) {
          parseErrors.push(
            `반복부 [${field.fieldId || field.label}] 반복 횟수(${repeatCount})가 안전 상한(${MAX_OCCURS_SAFETY_LIMIT})을 초과하여 제한되었습니다.`
          );
          repeatCount = MAX_OCCURS_SAFETY_LIMIT;
        }

        for (let iter = 1; iter <= repeatCount; iter++) {
          processBlock(
            innerFields,
            depth + 1,
            iter,
            repeatCount,
            field.label || field.fieldId
          );
        }

        i = endIdx + 1;
        continue;
      }

      if (field.type === 'GROUP_END') {
        parseErrors.push(
          `짝이 맞지 않는 GROUP_END(${field.fieldId || field.label})가 발견되었습니다.`
        );
        i++;
        continue;
      }

      const expectedLen = Math.max(0, Number(field.length) || 0);
      const byteStart = cursor;
      const byteEnd = cursor + expectedLen;
      const availableEnd = Math.min(byteEnd, bytes.length);
      const actualByteLength = Math.max(0, availableEnd - byteStart);

      totalExpectedBytes += expectedLen;
      cursor = byteEnd;

      const rawSlice = decodeByteRange(bytes, byteStart, availableEnd, encoding);
      const trimmedValue = rawSlice.trim();
      const hexBytes = formatHexPreview(bytes, byteStart, availableEnd);

      const uid = `${field.id}_${seq}`;
      parsedValuesById[field.fieldId] = rawSlice;

      let status: ParsedFieldResult['status'] = 'OK';
      let statusMessage = '정상';

      const splitError = hasEncodingBoundarySplit(byteStart, availableEnd);

      if (actualByteLength < expectedLen) {
        status = 'TRUNCATED';
        statusMessage = `바이트 부족 (${actualByteLength}/${expectedLen}B)`;
      } else if (splitError) {
        status = 'ENCODING_SPLIT';
        statusMessage = '멀티바이트 문자 경계 절단';
      } else if (field.type === 'NUM') {
        if (trimmedValue !== '' && !/^[+-]?\d+$/.test(trimmedValue)) {
          status = 'TYPE_ERROR';
          statusMessage = '숫자형(NUM) 필드에 비숫자 포함';
        }
      }

      const formattedValue =
        field.type === 'NUM' && status !== 'TYPE_ERROR'
          ? formatNumericValue(trimmedValue, field.decimal)
          : trimmedValue;

      results.push({
        uid,
        seq,
        depth,
        iterationIndex,
        iterationTotal,
        groupLabel,
        fieldDef: field,
        byteStart,
        byteEnd,
        expectedLength: expectedLen,
        actualByteLength,
        rawSlice,
        trimmedValue,
        formattedValue,
        hexBytes,
        status,
        statusMessage,
      });

      seq++;
      i++;
    }
  }

  processBlock(effectiveFields, 0);

  // Map each character span to the parsed field covering it
  let resultIdx = 0;
  const enrichedSpans: CharByteSpan[] = charSpans.map((span) => {
    while (
      resultIdx < results.length &&
      results[resultIdx].byteEnd <= span.byteStart
    ) {
      resultIdx++;
    }
    const current = results[resultIdx];
    const matchedUid =
      current &&
      span.byteStart < current.byteEnd &&
      span.byteEnd > current.byteStart
        ? current.uid
        : undefined;
    return {
      ...span,
      matchedUid,
    };
  });

  const trailingBytes = Math.max(0, bytes.length - totalExpectedBytes);
  const trailingText =
    trailingBytes > 0
      ? decodeByteRange(bytes, totalExpectedBytes, bytes.length, encoding)
      : '';

  let okCount = 0;
  let errorCount = 0;
  let warningCount = 0;

  for (const r of results) {
    if (r.status === 'OK') okCount++;
    else if (r.status === 'TYPE_ERROR') warningCount++;
    else errorCount++;
  }

  return {
    totalExpectedBytes,
    totalActualBytes: bytes.length,
    trailingBytes,
    trailingText,
    okCount,
    errorCount,
    warningCount,
    results,
    charSpans: enrichedSpans,
    rawBytes: bytes,
    parseErrors,
  };
}
