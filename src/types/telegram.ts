export type EncodingType = 'euc-kr' | 'utf-8';

export type SectionType = 'HEADER' | 'BODY';

export type FieldDataType = 'CHAR' | 'NUM' | 'GROUP_START' | 'GROUP_END';

export type OccursMode = 'NONE' | 'FIXED' | 'REF_FIELD';

export interface FieldDefinition {
  id: string;
  section: SectionType;
  fieldId: string;
  label: string;
  type: FieldDataType;
  length: number;
  decimal?: number;
  occursMode: OccursMode;
  occursValue?: string;
  description?: string;
}

export interface MessageModel {
  id: string;
  name: string;
  code: string;
  category: 'MCA' | 'FEP' | 'COMMON';
  isCommonHeader?: boolean;
  linkedHeaderId?: string;
  defaultEncoding: EncodingType;
  fields: FieldDefinition[];
  samplePayload?: string;
  updatedAt: string;
}

export type FieldParseStatus = 'OK' | 'TRUNCATED' | 'TYPE_ERROR' | 'ENCODING_SPLIT';

export interface ParsedFieldResult {
  uid: string;
  seq: number;
  depth: number;
  iterationIndex?: number;
  iterationTotal?: number;
  groupLabel?: string;
  fieldDef: FieldDefinition;
  byteStart: number;
  byteEnd: number;
  expectedLength: number;
  actualByteLength: number;
  rawSlice: string;
  trimmedValue: string;
  formattedValue: string;
  hexBytes: string;
  status: FieldParseStatus;
  statusMessage: string;
}

export interface CharByteSpan {
  char: string;
  charIndex: number;
  byteStart: number;
  byteEnd: number;
  byteLength: number;
  matchedUid?: string;
}

export interface TelegramParseSummary {
  totalExpectedBytes: number;
  totalActualBytes: number;
  trailingBytes: number;
  trailingText: string;
  okCount: number;
  errorCount: number;
  warningCount: number;
  results: ParsedFieldResult[];
  charSpans: CharByteSpan[];
  rawBytes: Uint8Array;
  parseErrors: string[];
}
