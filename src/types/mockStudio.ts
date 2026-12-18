import type { EncodingType } from './telegram.ts';

export type AgencyProtocol = 'TCP' | 'HTTP';
export type TcpFramingType = 'NONE' | 'LEN_4' | 'LEN_6';

export type ConditionSourceType = 'OFFSET' | 'JSON_PATH' | 'REGEX' | 'CONTAINS';
export type ConditionOperator =
  | 'EQUALS'
  | 'NOT_EQUALS'
  | 'STARTS_WITH'
  | 'CONTAINS'
  | 'REGEX'
  | 'GTE_NUM'
  | 'LTE_NUM'
  | 'ALWAYS';

export interface RuleCondition {
  id: string;
  sourceType: ConditionSourceType;
  byteOffset: number;
  byteLength: number;
  jsonPath: string;
  regexPattern: string;
  operator: ConditionOperator;
  expectedValue: string;
}

export type CallTriggerMode = 'ANY' | 'ONLY_NTH' | 'EVERY_N';
export type StateRequirementMode =
  | 'NONE'
  | 'REQUIRE_ACTIVE_KEY'
  | 'REJECT_IF_DUPLICATE';
export type StateMutationAction = 'NONE' | 'SAVE_KEY' | 'MARK_CANCELLED';

export interface StatefulRuleConfig {
  callTriggerMode: CallTriggerMode;
  nthCall: number;
  stateRequirement: StateRequirementMode;
  stateAction: StateMutationAction;
  keySourceType: 'OFFSET' | 'JSON_PATH';
  keyByteOffset: number;
  keyByteLength: number;
  keyJsonPath: string;
  duplicateTtlSec: number;
}

export interface EchoMapping {
  id: string;
  label: string;
  reqSourceType: 'OFFSET' | 'JSON_PATH';
  reqByteOffset: number;
  reqByteLength: number;
  reqJsonPath: string;
  resTargetMode: 'OFFSET' | 'TOKEN';
  resByteOffset: number;
  resByteLength: number;
  resTokenName: string;
  padChar: string;
}

export interface FieldOverride {
  id: string;
  label: string;
  byteOffset: number;
  byteLength: number;
  valuePattern: string;
  padChar: string;
}

export interface TotLenRuleConfig {
  enabled: boolean;
  byteOffset: number;
  byteLength: number;
  includeFramingHeader: boolean;
}

export type ChaosMode =
  | 'NORMAL'
  | 'FIXED_DELAY'
  | 'RANDOM_JITTER'
  | 'TIMEOUT_DROP'
  | 'RESET_CONNECTION'
  | 'TCP_FRAGMENT'
  | 'CORRUPT_HEADER'
  | 'CORRUPT_EUCKR';

export interface ChaosConfig {
  mode: ChaosMode;
  delayMs: number;
  jitterMaxMs: number;
  fragmentChunkBytes: number;
  fragmentIntervalMs: number;
  corruptLengthDelta: number;
  httpStatus: number;
}

export interface MockRule {
  id: string;
  agencyId: string;
  name: string;
  description: string;
  enabled: boolean;
  priority: number;
  matchLogic: 'ALL' | 'ANY';
  conditions: RuleCondition[];
  stateful: StatefulRuleConfig;
  responseTemplate: string;
  echoMappings: EchoMapping[];
  fieldOverrides: FieldOverride[];
  totLenConfig: TotLenRuleConfig;
  chaos: ChaosConfig;
  hitCount: number;
  lastHitAt?: string;
}

export interface AgencyEndpoint {
  id: string;
  name: string;
  code: string;
  slug: string;
  description: string;
  protocol: AgencyProtocol;
  tcpPort: number;
  tcpFraming: TcpFramingType;
  includeFramingInLength: boolean;
  encoding: EncodingType;
  defaultCorrelationOffset: number;
  defaultCorrelationLength: number;
  defaultCorrelationJsonPath: string;
  linkedRequestModelId?: string;
  linkedResponseModelId?: string;
  running: boolean;
  activeConnections: number;
  handledCount: number;
  errorCount: number;
  lastError?: string;
  sampleRequestPayload: string;
  updatedAt: string;
}

export interface StatefulRecord {
  id: string;
  agencyId: string;
  agencyCode: string;
  correlationKey: string;
  status: 'ACTIVE' | 'CANCELLED';
  hitCount: number;
  lastRuleName: string;
  requestPreview: string;
  createdAt: string;
  updatedAt: string;
}

export interface TrafficLogEntry {
  id: string;
  timestamp: string;
  agencyId: string;
  agencyName: string;
  agencyCode: string;
  protocol: AgencyProtocol;
  encoding: EncodingType;
  remoteAddress: string;
  correlationKey: string;
  matchedRuleId?: string;
  matchedRuleName: string;
  chaosMode: ChaosMode;
  latencyMs: number;
  status: 'RESPONDED' | 'DROPPED' | 'RESET' | 'NO_RULE' | 'ERROR';
  httpStatus?: number;
  requestBytes: number;
  requestRaw: string;
  requestHex: string;
  responseBytes: number;
  responseRaw: string;
  responseHex: string;
  notes?: string;
}

export interface ProbeRequest {
  agencyId: string;
  protocol: AgencyProtocol;
  tcpHost: string;
  tcpPort: number;
  tcpFraming: TcpFramingType;
  includeFramingInLength: boolean;
  httpUrl: string;
  httpMethod: 'POST' | 'GET' | 'PUT';
  encoding: EncodingType;
  timeoutMs: number;
  payload: string;
}

export interface ProbeChunkEvent {
  index: number;
  elapsedMs: number;
  bytes: number;
  preview: string;
}

export interface ProbeResult {
  ok: boolean;
  status: 'SUCCESS' | 'TIMEOUT' | 'RESET' | 'ERROR';
  rttMs: number;
  httpStatus?: number;
  requestBytes: number;
  responseBytes: number;
  responseRaw: string;
  responseHex: string;
  chunks: ProbeChunkEvent[];
  errorMessage?: string;
}

export interface SimulatorSnapshot {
  agencies: AgencyEndpoint[];
  rules: MockRule[];
  states: StatefulRecord[];
  trafficLogs: TrafficLogEntry[];
}
