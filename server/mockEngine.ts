import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import net from 'node:net';
import { SAMPLE_AGENCIES, SAMPLE_RULES } from '../src/data/sampleAgencies.ts';
import type {
  AgencyEndpoint,
  MockRule,
  ProbeChunkEvent,
  ProbeRequest,
  ProbeResult,
  RuleCondition,
  SimulatorSnapshot,
  StatefulRecord,
  TrafficLogEntry,
} from '../src/types/mockStudio.ts';
import {
  bufferToHex,
  decodeBufferToText,
  encodeTextToBuffer,
  expandPattern,
  nextSequenceNumber,
} from './codec.ts';
import {
  extractTcpFrames,
  getFramingHeaderSize,
  wrapTcpFrame,
} from './framing.ts';
import {
  validateHttpTarget,
  validateListenPort,
  validateTcpTarget,
} from './security.ts';

const MAX_TRAFFIC_LOGS = 250;
const MAX_STATE_RECORDS = 500;
const MAX_CHAOS_DELAY_MS = 30000;

interface TcpServerHandle {
  port: number;
  server: net.Server;
  sockets: Set<net.Socket>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractJsonPath(obj: unknown, dotPath: string): string {
  if (!obj || typeof obj !== 'object' || !dotPath.trim()) return '';
  const parts = dotPath.trim().split('.');
  let current: unknown = obj;
  for (const part of parts) {
    if (
      current !== null &&
      typeof current === 'object' &&
      part in (current as Record<string, unknown>)
    ) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return '';
    }
  }
  if (current === undefined || current === null) return '';
  return String(current);
}

function tryParseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

class AgencyMockEngine extends EventEmitter {
  private agencies = new Map<string, AgencyEndpoint>();
  private rules = new Map<string, MockRule>();
  private states = new Map<string, StatefulRecord>();
  private trafficLogs: TrafficLogEntry[] = [];
  private agencyCallCounts = new Map<string, number>();
  private tcpServers = new Map<string, TcpServerHandle>();

  constructor() {
    super();
    for (const agency of SAMPLE_AGENCIES) {
      this.agencies.set(agency.id, { ...agency, running: false });
    }
    for (const rule of SAMPLE_RULES) {
      this.rules.set(rule.id, structuredClone(rule));
    }
  }

  async initDefaultListeners(): Promise<void> {
    for (const agency of SAMPLE_AGENCIES) {
      if (agency.protocol === 'TCP' && agency.running) {
        try {
          await this.startAgency(agency.id);
        } catch (err) {
          const current = this.agencies.get(agency.id);
          if (current) {
            current.running = false;
            current.lastError =
              err instanceof Error ? err.message : '기본 포트 시작 실패';
          }
        }
      } else if (agency.protocol === 'HTTP') {
        const current = this.agencies.get(agency.id);
        if (current) {
          current.running = agency.running;
        }
      }
    }
    this.emit('agencies:updated', this.getAgencies());
  }

  getAgencies(): AgencyEndpoint[] {
    return Array.from(this.agencies.values());
  }

  getRules(): MockRule[] {
    return Array.from(this.rules.values()).sort(
      (a, b) => a.priority - b.priority
    );
  }

  getStates(): StatefulRecord[] {
    return Array.from(this.states.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
  }

  getTrafficLogs(): TrafficLogEntry[] {
    return this.trafficLogs;
  }

  getSnapshot(): SimulatorSnapshot {
    return {
      agencies: this.getAgencies(),
      rules: this.getRules(),
      states: this.getStates(),
      trafficLogs: this.getTrafficLogs(),
    };
  }

  syncWorkspaceFromClient(payload: {
    agencies?: AgencyEndpoint[];
    rules?: MockRule[];
  }): SimulatorSnapshot {
    if (Array.isArray(payload.agencies)) {
      const incomingIds = new Set(payload.agencies.map((a) => a.id));
      for (const existingId of Array.from(this.agencies.keys())) {
        if (!incomingIds.has(existingId)) {
          void this.stopAgency(existingId);
          this.agencies.delete(existingId);
        }
      }
      for (const ag of payload.agencies) {
        const prev = this.agencies.get(ag.id);
        const isTcpRunning = this.tcpServers.has(ag.id);
        this.agencies.set(ag.id, {
          ...ag,
          running: ag.protocol === 'TCP' ? isTcpRunning : ag.running,
          activeConnections: prev?.activeConnections ?? 0,
          handledCount: prev?.handledCount ?? ag.handledCount ?? 0,
          errorCount: prev?.errorCount ?? ag.errorCount ?? 0,
          lastError: prev?.lastError,
        });
      }
    }

    if (Array.isArray(payload.rules)) {
      const prevHits = new Map<string, { hitCount: number; lastHitAt?: string }>();
      for (const r of this.rules.values()) {
        prevHits.set(r.id, { hitCount: r.hitCount, lastHitAt: r.lastHitAt });
      }
      this.rules.clear();
      for (const rule of payload.rules) {
        const prev = prevHits.get(rule.id);
        this.rules.set(rule.id, {
          ...structuredClone(rule),
          hitCount: prev?.hitCount ?? rule.hitCount ?? 0,
          lastHitAt: prev?.lastHitAt ?? rule.lastHitAt,
        });
      }
    }

    const snap = this.getSnapshot();
    this.emit('agencies:updated', snap.agencies);
    this.emit('rules:updated', snap.rules);
    return snap;
  }

  async upsertAgency(input: Partial<AgencyEndpoint> & { id: string }): Promise<AgencyEndpoint> {
    const existing = this.agencies.get(input.id);
    if (input.tcpPort !== undefined) {
      const check = validateListenPort(Number(input.tcpPort));
      if (!check.ok) {
        throw new Error(check.error);
      }
    }

    const slug = (input.slug || existing?.slug || input.code || input.id)
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, '-')
      .replace(/^-+|-+$/g, '') || 'agency';

    const merged: AgencyEndpoint = {
      id: input.id,
      name: input.name ?? existing?.name ?? '새 대외기관',
      code: input.code ?? existing?.code ?? 'NEW_AGENCY',
      slug,
      description: input.description ?? existing?.description ?? '',
      protocol: input.protocol ?? existing?.protocol ?? 'TCP',
      tcpPort: Number(input.tcpPort ?? existing?.tcpPort ?? 9210),
      tcpFraming: input.tcpFraming ?? existing?.tcpFraming ?? 'LEN_4',
      includeFramingInLength:
        input.includeFramingInLength ?? existing?.includeFramingInLength ?? false,
      encoding: input.encoding ?? existing?.encoding ?? 'euc-kr',
      defaultCorrelationOffset: Number(
        input.defaultCorrelationOffset ?? existing?.defaultCorrelationOffset ?? 0
      ),
      defaultCorrelationLength: Number(
        input.defaultCorrelationLength ?? existing?.defaultCorrelationLength ?? 12
      ),
      defaultCorrelationJsonPath:
        input.defaultCorrelationJsonPath ??
        existing?.defaultCorrelationJsonPath ??
        'header.guid',
      linkedRequestModelId:
        input.linkedRequestModelId !== undefined
          ? input.linkedRequestModelId
          : existing?.linkedRequestModelId,
      linkedResponseModelId:
        input.linkedResponseModelId !== undefined
          ? input.linkedResponseModelId
          : existing?.linkedResponseModelId,
      running: existing?.running ?? false,
      activeConnections: existing?.activeConnections ?? 0,
      handledCount: existing?.handledCount ?? 0,
      errorCount: existing?.errorCount ?? 0,
      lastError: undefined,
      sampleRequestPayload:
        input.sampleRequestPayload ?? existing?.sampleRequestPayload ?? '',
      updatedAt: new Date().toISOString(),
    };

    const wasTcpRunning = this.tcpServers.has(merged.id);
    const portOrProtocolChanged =
      existing &&
      (existing.tcpPort !== merged.tcpPort || existing.protocol !== merged.protocol);

    this.agencies.set(merged.id, merged);

    if (wasTcpRunning && portOrProtocolChanged) {
      await this.stopAgency(merged.id);
      if (merged.protocol === 'TCP') {
        await this.startAgency(merged.id);
      }
    }

    this.emit('agencies:updated', this.getAgencies());
    return this.agencies.get(merged.id)!;
  }

  async deleteAgency(agencyId: string): Promise<void> {
    await this.stopAgency(agencyId);
    this.agencies.delete(agencyId);
    for (const [ruleId, rule] of this.rules.entries()) {
      if (rule.agencyId === agencyId) {
        this.rules.delete(ruleId);
      }
    }
    for (const [stateKey, st] of this.states.entries()) {
      if (st.agencyId === agencyId) {
        this.states.delete(stateKey);
      }
    }
    this.emit('agencies:updated', this.getAgencies());
    this.emit('rules:updated', this.getRules());
    this.emit('state:updated', this.getStates());
  }

  upsertRule(rule: MockRule): MockRule {
    const existing = this.rules.get(rule.id);
    const saved: MockRule = {
      ...structuredClone(rule),
      hitCount: existing?.hitCount ?? rule.hitCount ?? 0,
      lastHitAt: existing?.lastHitAt ?? rule.lastHitAt,
    };
    this.rules.set(saved.id, saved);
    this.emit('rules:updated', this.getRules());
    return saved;
  }

  deleteRule(ruleId: string): void {
    this.rules.delete(ruleId);
    this.emit('rules:updated', this.getRules());
  }

  async startAgency(agencyId: string): Promise<AgencyEndpoint> {
    const agency = this.agencies.get(agencyId);
    if (!agency) {
      throw new Error('대외기관을 찾을 수 없습니다.');
    }

    if (agency.protocol === 'HTTP') {
      agency.running = true;
      agency.lastError = undefined;
      this.emit('agencies:updated', this.getAgencies());
      return agency;
    }

    const portCheck = validateListenPort(agency.tcpPort);
    if (!portCheck.ok) {
      throw new Error(portCheck.error);
    }

    for (const [otherId, handle] of this.tcpServers.entries()) {
      if (otherId !== agencyId && handle.port === agency.tcpPort) {
        throw new Error(
          `포트 ${agency.tcpPort}번은 이미 다른 가상 기관에서 사용 중입니다.`
        );
      }
    }

    if (this.tcpServers.has(agencyId)) {
      await this.stopAgency(agencyId);
    }

    const sockets = new Set<net.Socket>();
    const server = net.createServer((socket) => {
      sockets.add(socket);
      const currentAg = this.agencies.get(agencyId);
      if (currentAg) {
        currentAg.activeConnections = sockets.size;
        this.emit('agencies:updated', this.getAgencies());
      }

      let acc: Buffer = Buffer.alloc(0);
      const remoteAddr = `${socket.remoteAddress || '127.0.0.1'}:${socket.remotePort || 0}`;

      socket.on('data', (chunk: Buffer) => {
        const ag = this.agencies.get(agencyId);
        if (!ag) return;
        acc = Buffer.concat([acc, chunk]);
        if (acc.length > 2 * 1024 * 1024) {
          socket.destroy();
          return;
        }
        const extracted = extractTcpFrames(
          acc,
          ag.tcpFraming,
          ag.includeFramingInLength
        );
        acc = extracted.remainder;

        for (const frameBody of extracted.frames) {
          void this.handleTcpFrame(agencyId, socket, frameBody, remoteAddr);
        }
      });

      socket.on('close', () => {
        sockets.delete(socket);
        const ag = this.agencies.get(agencyId);
        if (ag) {
          ag.activeConnections = sockets.size;
          this.emit('agencies:updated', this.getAgencies());
        }
      });

      socket.on('error', () => {
        sockets.delete(socket);
      });
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', (err) => {
        reject(err);
      });
      server.listen(agency.tcpPort, '0.0.0.0', () => {
        resolve();
      });
    });

    this.tcpServers.set(agencyId, {
      port: agency.tcpPort,
      server,
      sockets,
    });
    agency.running = true;
    agency.lastError = undefined;
    this.emit('agencies:updated', this.getAgencies());
    return agency;
  }

  async stopAgency(agencyId: string): Promise<AgencyEndpoint | undefined> {
    const agency = this.agencies.get(agencyId);
    const handle = this.tcpServers.get(agencyId);
    if (handle) {
      for (const sock of handle.sockets) {
        sock.destroy();
      }
      handle.sockets.clear();
      await new Promise<void>((resolve) => {
        handle.server.close(() => resolve());
      });
      this.tcpServers.delete(agencyId);
    }
    if (agency) {
      agency.running = false;
      agency.activeConnections = 0;
      this.emit('agencies:updated', this.getAgencies());
    }
    return agency;
  }

  clearTrafficLogs(): TrafficLogEntry[] {
    this.trafficLogs = [];
    this.emit('traffic:cleared');
    return [];
  }

  resetCallCounters(): void {
    this.agencyCallCounts.clear();
  }

  clearStates(): StatefulRecord[] {
    this.states.clear();
    this.emit('state:updated', []);
    return [];
  }

  deleteState(stateId: string): StatefulRecord[] {
    for (const [k, v] of this.states.entries()) {
      if (v.id === stateId) {
        this.states.delete(k);
        break;
      }
    }
    const list = this.getStates();
    this.emit('state:updated', list);
    return list;
  }

  upsertManualState(input: {
    agencyId: string;
    correlationKey: string;
    status: 'ACTIVE' | 'CANCELLED';
  }): StatefulRecord[] {
    const agency = this.agencies.get(input.agencyId);
    if (!agency || !input.correlationKey.trim()) {
      return this.getStates();
    }
    const cleanKey = input.correlationKey.trim();
    const mapKey = `${agency.id}::${cleanKey}`;
    const now = new Date().toISOString();
    const existing = this.states.get(mapKey);
    this.states.set(mapKey, {
      id: existing?.id ?? crypto.randomUUID(),
      agencyId: agency.id,
      agencyCode: agency.code,
      correlationKey: cleanKey,
      status: input.status,
      hitCount: (existing?.hitCount ?? 0) + 1,
      lastRuleName: existing?.lastRuleName ?? '수동 등록',
      requestPreview: existing?.requestPreview ?? '(수동 등록 키)',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
    const list = this.getStates();
    this.emit('state:updated', list);
    return list;
  }

  private extractByOffset(
    buf: Buffer,
    offset: number,
    length: number,
    agency: AgencyEndpoint
  ): string {
    if (length <= 0 || offset < 0 || offset >= buf.length) return '';
    const slice = buf.subarray(offset, Math.min(buf.length, offset + length));
    return decodeBufferToText(slice, agency.encoding).trim();
  }

  private extractConditionValue(
    cond: RuleCondition,
    reqBuf: Buffer,
    reqText: string,
    reqJson: unknown,
    agency: AgencyEndpoint
  ): string {
    switch (cond.sourceType) {
      case 'OFFSET':
        return this.extractByOffset(
          reqBuf,
          cond.byteOffset,
          cond.byteLength,
          agency
        );
      case 'JSON_PATH':
        return extractJsonPath(reqJson, cond.jsonPath);
      case 'REGEX': {
        if (!cond.regexPattern) return '';
        try {
          const m = new RegExp(cond.regexPattern).exec(reqText);
          if (!m) return '';
          return (m[1] ?? m[0] ?? '').trim();
        } catch {
          return '';
        }
      }
      case 'CONTAINS':
        return reqText;
      default:
        return '';
    }
  }

  private evaluateCondition(
    cond: RuleCondition,
    reqBuf: Buffer,
    reqText: string,
    reqJson: unknown,
    agency: AgencyEndpoint
  ): boolean {
    if (cond.operator === 'ALWAYS') return true;
    const actual = this.extractConditionValue(
      cond,
      reqBuf,
      reqText,
      reqJson,
      agency
    );
    const expected = cond.expectedValue ?? '';

    switch (cond.operator) {
      case 'EQUALS':
        return actual === expected;
      case 'NOT_EQUALS':
        return actual !== expected;
      case 'STARTS_WITH':
        return actual.startsWith(expected);
      case 'CONTAINS':
        return actual.includes(expected);
      case 'REGEX': {
        if (!expected) return true;
        try {
          return new RegExp(expected).test(actual);
        } catch {
          return false;
        }
      }
      case 'GTE_NUM': {
        const a = Number(actual.replace(/,/g, ''));
        const b = Number(expected.replace(/,/g, ''));
        return Number.isFinite(a) && Number.isFinite(b) && a >= b;
      }
      case 'LTE_NUM': {
        const a = Number(actual.replace(/,/g, ''));
        const b = Number(expected.replace(/,/g, ''));
        return Number.isFinite(a) && Number.isFinite(b) && a <= b;
      }
      default:
        return false;
    }
  }

  private extractCorrelationKey(
    agency: AgencyEndpoint,
    reqBuf: Buffer,
    reqJson: unknown,
    rule?: MockRule
  ): string {
    if (rule) {
      if (rule.stateful.keySourceType === 'JSON_PATH' && rule.stateful.keyJsonPath) {
        const v = extractJsonPath(reqJson, rule.stateful.keyJsonPath).trim();
        if (v) return v;
      } else if (rule.stateful.keyByteLength > 0) {
        const v = this.extractByOffset(
          reqBuf,
          rule.stateful.keyByteOffset,
          rule.stateful.keyByteLength,
          agency
        );
        if (v) return v;
      }
    }

    if (reqJson && agency.defaultCorrelationJsonPath) {
      const v = extractJsonPath(reqJson, agency.defaultCorrelationJsonPath).trim();
      if (v) return v;
    }
    if (agency.defaultCorrelationLength > 0) {
      return this.extractByOffset(
        reqBuf,
        agency.defaultCorrelationOffset,
        agency.defaultCorrelationLength,
        agency
      );
    }
    return '';
  }

  private findMatchingRule(
    agency: AgencyEndpoint,
    reqBuf: Buffer,
    reqText: string,
    reqJson: unknown,
    callNum: number
  ): MockRule | undefined {
    const agencyRules = Array.from(this.rules.values())
      .filter((r) => r.agencyId === agency.id && r.enabled)
      .sort((a, b) => a.priority - b.priority);

    for (const rule of agencyRules) {
      // 1. Call sequence trigger check
      if (rule.stateful.callTriggerMode === 'ONLY_NTH') {
        if (callNum !== Math.max(1, rule.stateful.nthCall)) continue;
      } else if (rule.stateful.callTriggerMode === 'EVERY_N') {
        const n = Math.max(1, rule.stateful.nthCall);
        if (callNum % n !== 0) continue;
      }

      // 2. Conditions match
      const conds = rule.conditions;
      if (conds.length > 0) {
        const matched =
          rule.matchLogic === 'ANY'
            ? conds.some((c) =>
                this.evaluateCondition(c, reqBuf, reqText, reqJson, agency)
              )
            : conds.every((c) =>
                this.evaluateCondition(c, reqBuf, reqText, reqJson, agency)
              );
        if (!matched) continue;
      }

      // 3. Stateful memory requirement check
      const stateKey = this.extractCorrelationKey(agency, reqBuf, reqJson, rule);
      const mapKey = `${agency.id}::${stateKey}`;
      const existingState = stateKey ? this.states.get(mapKey) : undefined;

      if (rule.stateful.stateRequirement === 'REQUIRE_ACTIVE_KEY') {
        if (!existingState || existingState.status !== 'ACTIVE') {
          continue;
        }
      } else if (rule.stateful.stateRequirement === 'REJECT_IF_DUPLICATE') {
        if (!existingState) {
          continue;
        }
        const ttlMs = Math.max(1, rule.stateful.duplicateTtlSec || 60) * 1000;
        const ageMs = Date.now() - Date.parse(existingState.updatedAt);
        if (ageMs > ttlMs) {
          continue;
        }
      }

      return rule;
    }

    return undefined;
  }

  private assembleResponseBody(
    agency: AgencyEndpoint,
    rule: MockRule,
    reqBuf: Buffer,
    reqText: string,
    reqJson: unknown
  ): Buffer {
    const seq = nextSequenceNumber();
    let workingText = rule.responseTemplate || '';

    // Token-based echo mappings before encoding
    for (const mapping of rule.echoMappings) {
      if (mapping.resTargetMode !== 'TOKEN' || !mapping.resTokenName.trim()) {
        continue;
      }
      const extracted =
        mapping.reqSourceType === 'JSON_PATH'
          ? extractJsonPath(reqJson, mapping.reqJsonPath)
          : this.extractByOffset(
              reqBuf,
              mapping.reqByteOffset,
              mapping.reqByteLength,
              agency
            );
      const escaped = mapping.resTokenName
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      workingText = workingText.replace(
        new RegExp(`\\{\\{${escaped}\\}\\}`, 'g'),
        extracted
      );
    }

    // Inline {{ECHO:offset:len}} convenience token
    workingText = workingText.replace(
      /\{\{ECHO:(\d+):(\d+)\}\}/gi,
      (_m, offStr: string, lenStr: string) =>
        this.extractByOffset(
          reqBuf,
          parseInt(offStr, 10) || 0,
          parseInt(lenStr, 10) || 0,
          agency
        )
    );
    workingText = workingText.replace(/\{\{REQ_RAW\}\}/g, reqText);

    workingText = expandPattern(workingText, seq);
    let bodyBuf = encodeTextToBuffer(workingText, agency.encoding);

    // Offset-based echo mappings
    for (const mapping of rule.echoMappings) {
      if (mapping.resTargetMode !== 'OFFSET' || mapping.resByteLength <= 0) {
        continue;
      }
      const extractedText =
        mapping.reqSourceType === 'JSON_PATH'
          ? extractJsonPath(reqJson, mapping.reqJsonPath)
          : this.extractByOffset(
              reqBuf,
              mapping.reqByteOffset,
              mapping.reqByteLength,
              agency
            );
      const valBuf = encodeTextToBuffer(extractedText, agency.encoding);
      bodyBuf = this.writeSliceWithPadding(
        bodyBuf,
        valBuf,
        mapping.resByteOffset,
        mapping.resByteLength,
        mapping.padChar || ' '
      );
    }

    // Explicit byte field overrides
    for (const ov of rule.fieldOverrides) {
      if (ov.byteLength <= 0) continue;
      const val = expandPattern(ov.valuePattern, seq);
      const valBuf = encodeTextToBuffer(val, agency.encoding);
      bodyBuf = this.writeSliceWithPadding(
        bodyBuf,
        valBuf,
        ov.byteOffset,
        ov.byteLength,
        ov.padChar || ' '
      );
    }

    // Optional TOT_LEN auto-calculation
    if (
      rule.totLenConfig.enabled &&
      rule.totLenConfig.byteLength > 0 &&
      bodyBuf.length >=
        rule.totLenConfig.byteOffset + rule.totLenConfig.byteLength
    ) {
      const framingSize =
        agency.protocol === 'TCP'
          ? getFramingHeaderSize(agency.tcpFraming)
          : 0;
      const totalVal =
        bodyBuf.length +
        (rule.totLenConfig.includeFramingHeader ? framingSize : 0);
      const lenStr = String(totalVal)
        .padStart(rule.totLenConfig.byteLength, '0')
        .slice(-rule.totLenConfig.byteLength);
      Buffer.from(lenStr, 'ascii').copy(bodyBuf, rule.totLenConfig.byteOffset);
    }

    // Chaos: Corrupt EUC-KR multibyte sequence injection
    if (rule.chaos.mode === 'CORRUPT_EUCKR' && bodyBuf.length > 0) {
      const corrupted = Buffer.from(bodyBuf);
      const pos = Math.max(0, corrupted.length - 4);
      corrupted[pos] = 0xff;
      if (pos + 1 < corrupted.length) corrupted[pos + 1] = 0xfe;
      if (pos + 2 < corrupted.length) corrupted[pos + 2] = 0xea;
      bodyBuf = corrupted;
    }

    return bodyBuf;
  }

  private writeSliceWithPadding(
    targetBuf: Buffer,
    valueBuf: Buffer,
    offset: number,
    length: number,
    padChar: string
  ): Buffer {
    const safeOffset = Math.max(0, offset);
    const safeLength = Math.max(0, length);
    let out = targetBuf;
    const needed = safeOffset + safeLength;
    if (out.length < needed) {
      const expanded = Buffer.alloc(needed, 0x20);
      out.copy(expanded, 0);
      out = expanded;
    }
    const padByte = (padChar || ' ').charCodeAt(0) || 0x20;
    const slot = Buffer.alloc(safeLength, padByte);
    valueBuf.copy(slot, 0, 0, Math.min(valueBuf.length, safeLength));
    slot.copy(out, safeOffset);
    return out;
  }

  private applyStateMutation(
    agency: AgencyEndpoint,
    rule: MockRule,
    correlationKey: string,
    reqPreview: string
  ): void {
    if (!correlationKey || rule.stateful.stateAction === 'NONE') return;
    const mapKey = `${agency.id}::${correlationKey}`;
    const now = new Date().toISOString();
    const existing = this.states.get(mapKey);

    if (rule.stateful.stateAction === 'SAVE_KEY') {
      if (this.states.size >= MAX_STATE_RECORDS && !existing) {
        const oldestKey = this.states.keys().next().value;
        if (oldestKey) this.states.delete(oldestKey);
      }
      this.states.set(mapKey, {
        id: existing?.id ?? crypto.randomUUID(),
        agencyId: agency.id,
        agencyCode: agency.code,
        correlationKey,
        status: 'ACTIVE',
        hitCount: (existing?.hitCount ?? 0) + 1,
        lastRuleName: rule.name,
        requestPreview: reqPreview.slice(0, 120),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });
      this.emit('state:updated', this.getStates());
    } else if (rule.stateful.stateAction === 'MARK_CANCELLED' && existing) {
      existing.status = 'CANCELLED';
      existing.hitCount += 1;
      existing.lastRuleName = rule.name;
      existing.updatedAt = now;
      this.emit('state:updated', this.getStates());
    }
  }

  private computeChaosDelayMs(rule?: MockRule): number {
    if (!rule) return 0;
    const { mode, delayMs, jitterMaxMs } = rule.chaos;
    if (mode === 'FIXED_DELAY') {
      return Math.min(MAX_CHAOS_DELAY_MS, Math.max(0, delayMs || 0));
    }
    if (mode === 'RANDOM_JITTER') {
      const minD = Math.max(0, delayMs || 0);
      const maxD = Math.max(minD, jitterMaxMs || minD);
      const chosen = minD + crypto.randomInt(0, maxD - minD + 1);
      return Math.min(MAX_CHAOS_DELAY_MS, chosen);
    }
    return 0;
  }

  private recordTraffic(entry: TrafficLogEntry): void {
    this.trafficLogs.unshift(entry);
    if (this.trafficLogs.length > MAX_TRAFFIC_LOGS) {
      this.trafficLogs.length = MAX_TRAFFIC_LOGS;
    }
    this.emit('traffic:logged', entry);
    this.emit('agencies:updated', this.getAgencies());
    this.emit('rules:updated', this.getRules());
  }

  private async handleTcpFrame(
    agencyId: string,
    socket: net.Socket,
    reqBuf: Buffer,
    remoteAddress: string
  ): Promise<void> {
    const startedAt = Date.now();
    const agency = this.agencies.get(agencyId);
    if (!agency) return;

    const callNum = (this.agencyCallCounts.get(agencyId) || 0) + 1;
    this.agencyCallCounts.set(agencyId, callNum);
    agency.handledCount += 1;

    const reqText = decodeBufferToText(reqBuf, agency.encoding);
    const reqJson = tryParseJson(reqText);
    const rule = this.findMatchingRule(agency, reqBuf, reqText, reqJson, callNum);
    const correlationKey = this.extractCorrelationKey(
      agency,
      reqBuf,
      reqJson,
      rule
    );

    if (!rule) {
      agency.errorCount += 1;
      const fallbackBody = encodeTextToBuffer(
        reqText.slice(0, 64),
        agency.encoding
      );
      const wire = wrapTcpFrame(
        fallbackBody,
        agency.tcpFraming,
        agency.includeFramingInLength
      );
      if (!socket.destroyed) socket.write(wire);
      this.recordTraffic({
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        agencyId: agency.id,
        agencyName: agency.name,
        agencyCode: agency.code,
        protocol: 'TCP',
        encoding: agency.encoding,
        remoteAddress,
        correlationKey,
        matchedRuleName: '일치하는 규칙 없음 (Echo Fallback)',
        chaosMode: 'NORMAL',
        latencyMs: Date.now() - startedAt,
        status: 'NO_RULE',
        requestBytes: reqBuf.length,
        requestRaw: reqText,
        requestHex: bufferToHex(reqBuf),
        responseBytes: fallbackBody.length,
        responseRaw: decodeBufferToText(fallbackBody, agency.encoding),
        responseHex: bufferToHex(fallbackBody),
      });
      return;
    }

    rule.hitCount += 1;
    rule.lastHitAt = new Date().toISOString();

    const delay = this.computeChaosDelayMs(rule);
    if (delay > 0) {
      await sleep(delay);
    }

    if (rule.chaos.mode === 'TIMEOUT_DROP') {
      agency.errorCount += 1;
      this.recordTraffic({
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        agencyId: agency.id,
        agencyName: agency.name,
        agencyCode: agency.code,
        protocol: 'TCP',
        encoding: agency.encoding,
        remoteAddress,
        correlationKey,
        matchedRuleId: rule.id,
        matchedRuleName: rule.name,
        chaosMode: rule.chaos.mode,
        latencyMs: Date.now() - startedAt,
        status: 'DROPPED',
        requestBytes: reqBuf.length,
        requestRaw: reqText,
        requestHex: bufferToHex(reqBuf),
        responseBytes: 0,
        responseRaw: '',
        responseHex: '',
        notes: '응답 미전송 (타임아웃 시뮬레이션)',
      });
      return;
    }

    if (rule.chaos.mode === 'RESET_CONNECTION') {
      agency.errorCount += 1;
      if (!socket.destroyed) {
        socket.resetAndDestroy();
      }
      this.recordTraffic({
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        agencyId: agency.id,
        agencyName: agency.name,
        agencyCode: agency.code,
        protocol: 'TCP',
        encoding: agency.encoding,
        remoteAddress,
        correlationKey,
        matchedRuleId: rule.id,
        matchedRuleName: rule.name,
        chaosMode: rule.chaos.mode,
        latencyMs: Date.now() - startedAt,
        status: 'RESET',
        requestBytes: reqBuf.length,
        requestRaw: reqText,
        requestHex: bufferToHex(reqBuf),
        responseBytes: 0,
        responseRaw: '',
        responseHex: '',
        notes: 'TCP RST 강제 연결 끊김 주입',
      });
      return;
    }

    const resBodyBuf = this.assembleResponseBody(
      agency,
      rule,
      reqBuf,
      reqText,
      reqJson
    );
    this.applyStateMutation(agency, rule, correlationKey, reqText);

    let wire = wrapTcpFrame(
      resBodyBuf,
      agency.tcpFraming,
      agency.includeFramingInLength
    );
    let noteText = '';

    if (
      rule.chaos.mode === 'CORRUPT_HEADER' &&
      agency.tcpFraming !== 'NONE'
    ) {
      const hdrSize = getFramingHeaderSize(agency.tcpFraming);
      const declared =
        resBodyBuf.length +
        (agency.includeFramingInLength ? hdrSize : 0) +
        (rule.chaos.corruptLengthDelta || 25);
      const badHdr = String(Math.max(0, declared))
        .padStart(hdrSize, '0')
        .slice(-hdrSize);
      wire = Buffer.concat([Buffer.from(badHdr, 'ascii'), resBodyBuf]);
      noteText = `길이 헤더 변조 (${badHdr}, 실제 ${resBodyBuf.length}B)`;
    }

    if (rule.chaos.mode === 'TCP_FRAGMENT') {
      const chunkBytes = Math.max(1, Math.min(4096, rule.chaos.fragmentChunkBytes || 16));
      const intervalMs = Math.max(5, Math.min(400, rule.chaos.fragmentIntervalMs || 30));
      let offset = 0;
      let chunkCount = 0;
      while (offset < wire.length && !socket.destroyed) {
        const nextEnd =
          chunkCount >= 120 ? wire.length : Math.min(wire.length, offset + chunkBytes);
        socket.write(wire.subarray(offset, nextEnd));
        offset = nextEnd;
        chunkCount++;
        if (offset < wire.length) {
          await sleep(intervalMs);
        }
      }
      noteText = `${chunkCount}개 청크(${chunkBytes}B/${intervalMs}ms) 분할 전송`;
    } else if (!socket.destroyed) {
      socket.write(wire);
    }

    this.recordTraffic({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      agencyId: agency.id,
      agencyName: agency.name,
      agencyCode: agency.code,
      protocol: 'TCP',
      encoding: agency.encoding,
      remoteAddress,
      correlationKey,
      matchedRuleId: rule.id,
      matchedRuleName: rule.name,
      chaosMode: rule.chaos.mode,
      latencyMs: Date.now() - startedAt,
      status: 'RESPONDED',
      requestBytes: reqBuf.length,
      requestRaw: reqText,
      requestHex: bufferToHex(reqBuf),
      responseBytes: resBodyBuf.length,
      responseRaw: decodeBufferToText(resBodyBuf, agency.encoding),
      responseHex: bufferToHex(resBodyBuf),
      notes: noteText || undefined,
    });
  }

  async handleHttpAgencyRequest(
    slug: string,
    reqBuf: Buffer,
    remoteAddress: string
  ): Promise<{
    found: boolean;
    stopped?: boolean;
    dropped?: boolean;
    reset?: boolean;
    httpStatus: number;
    contentType: string;
    body: Buffer;
  }> {
    const startedAt = Date.now();
    const agency = Array.from(this.agencies.values()).find(
      (a) => a.slug === slug || a.code.toLowerCase() === slug.toLowerCase()
    );

    if (!agency) {
      return {
        found: false,
        httpStatus: 404,
        contentType: 'application/json; charset=utf-8',
        body: Buffer.from(
          JSON.stringify({ error: `등록되지 않은 대외기관 경로(${slug})입니다.` }),
          'utf8'
        ),
      };
    }

    if (!agency.running) {
      return {
        found: true,
        stopped: true,
        httpStatus: 503,
        contentType: 'application/json; charset=utf-8',
        body: Buffer.from(
          JSON.stringify({ error: `${agency.name} 엔드포인트가 중지 상태입니다.` }),
          'utf8'
        ),
      };
    }

    const callNum = (this.agencyCallCounts.get(agency.id) || 0) + 1;
    this.agencyCallCounts.set(agency.id, callNum);
    agency.handledCount += 1;

    const reqText = decodeBufferToText(reqBuf, agency.encoding);
    const reqJson = tryParseJson(reqText);
    const rule = this.findMatchingRule(agency, reqBuf, reqText, reqJson, callNum);
    const correlationKey = this.extractCorrelationKey(
      agency,
      reqBuf,
      reqJson,
      rule
    );

    if (!rule) {
      agency.errorCount += 1;
      const body = encodeTextToBuffer(reqText, agency.encoding);
      this.recordTraffic({
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        agencyId: agency.id,
        agencyName: agency.name,
        agencyCode: agency.code,
        protocol: 'HTTP',
        encoding: agency.encoding,
        remoteAddress,
        correlationKey,
        matchedRuleName: '일치하는 규칙 없음 (Echo Fallback)',
        chaosMode: 'NORMAL',
        latencyMs: Date.now() - startedAt,
        status: 'NO_RULE',
        httpStatus: 200,
        requestBytes: reqBuf.length,
        requestRaw: reqText,
        requestHex: bufferToHex(reqBuf),
        responseBytes: body.length,
        responseRaw: reqText,
        responseHex: bufferToHex(body),
      });
      return {
        found: true,
        httpStatus: 200,
        contentType: 'text/plain; charset=utf-8',
        body,
      };
    }

    rule.hitCount += 1;
    rule.lastHitAt = new Date().toISOString();

    const delay = this.computeChaosDelayMs(rule);
    if (delay > 0) {
      await sleep(delay);
    }

    if (rule.chaos.mode === 'TIMEOUT_DROP') {
      agency.errorCount += 1;
      this.recordTraffic({
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        agencyId: agency.id,
        agencyName: agency.name,
        agencyCode: agency.code,
        protocol: 'HTTP',
        encoding: agency.encoding,
        remoteAddress,
        correlationKey,
        matchedRuleId: rule.id,
        matchedRuleName: rule.name,
        chaosMode: rule.chaos.mode,
        latencyMs: Date.now() - startedAt,
        status: 'DROPPED',
        requestBytes: reqBuf.length,
        requestRaw: reqText,
        requestHex: bufferToHex(reqBuf),
        responseBytes: 0,
        responseRaw: '',
        responseHex: '',
        notes: 'HTTP 무응답(Drop) 타임아웃 테스트',
      });
      return {
        found: true,
        dropped: true,
        httpStatus: 504,
        contentType: 'text/plain',
        body: Buffer.alloc(0),
      };
    }

    if (rule.chaos.mode === 'RESET_CONNECTION') {
      agency.errorCount += 1;
      this.recordTraffic({
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        agencyId: agency.id,
        agencyName: agency.name,
        agencyCode: agency.code,
        protocol: 'HTTP',
        encoding: agency.encoding,
        remoteAddress,
        correlationKey,
        matchedRuleId: rule.id,
        matchedRuleName: rule.name,
        chaosMode: rule.chaos.mode,
        latencyMs: Date.now() - startedAt,
        status: 'RESET',
        requestBytes: reqBuf.length,
        requestRaw: reqText,
        requestHex: bufferToHex(reqBuf),
        responseBytes: 0,
        responseRaw: '',
        responseHex: '',
        notes: 'HTTP 소켓 강제 종료 주입',
      });
      return {
        found: true,
        reset: true,
        httpStatus: 500,
        contentType: 'text/plain',
        body: Buffer.alloc(0),
      };
    }

    const resBodyBuf = this.assembleResponseBody(
      agency,
      rule,
      reqBuf,
      reqText,
      reqJson
    );
    this.applyStateMutation(agency, rule, correlationKey, reqText);

    const resText = decodeBufferToText(resBodyBuf, agency.encoding);
    const isJson = tryParseJson(resText) !== null;
    const httpStatus = rule.chaos.httpStatus || 200;

    this.recordTraffic({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      agencyId: agency.id,
      agencyName: agency.name,
      agencyCode: agency.code,
      protocol: 'HTTP',
      encoding: agency.encoding,
      remoteAddress,
      correlationKey,
      matchedRuleId: rule.id,
      matchedRuleName: rule.name,
      chaosMode: rule.chaos.mode,
      latencyMs: Date.now() - startedAt,
      status: 'RESPONDED',
      httpStatus,
      requestBytes: reqBuf.length,
      requestRaw: reqText,
      requestHex: bufferToHex(reqBuf),
      responseBytes: resBodyBuf.length,
      responseRaw: resText,
      responseHex: bufferToHex(resBodyBuf),
    });

    return {
      found: true,
      httpStatus,
      contentType: isJson
        ? 'application/json; charset=utf-8'
        : 'text/plain; charset=utf-8',
      body: resBodyBuf,
    };
  }

  async executeProbe(req: ProbeRequest): Promise<ProbeResult> {
    const startedAt = Date.now();
    const expandedPayload = expandPattern(req.payload, nextSequenceNumber());
    const bodyBuf = encodeTextToBuffer(expandedPayload, req.encoding);
    const timeoutMs = Math.max(200, Math.min(30000, Number(req.timeoutMs) || 3000));

    if (req.protocol === 'HTTP') {
      const check = validateHttpTarget(req.httpUrl);
      if (!check.ok) {
        return {
          ok: false,
          status: 'ERROR',
          rttMs: Date.now() - startedAt,
          requestBytes: bodyBuf.length,
          responseBytes: 0,
          responseRaw: '',
          responseHex: '',
          chunks: [],
          errorMessage: check.error,
        };
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(check.url.toString(), {
          method: req.httpMethod || 'POST',
          headers: {
            'Content-Type':
              tryParseJson(expandedPayload) !== null
                ? 'application/json; charset=utf-8'
                : 'text/plain; charset=utf-8',
          },
          body: req.httpMethod === 'GET' ? undefined : new Uint8Array(bodyBuf),
          signal: controller.signal,
        });
        clearTimeout(timer);
        const ab = await res.arrayBuffer();
        const resBuf = Buffer.from(ab);
        const resText = decodeBufferToText(resBuf, req.encoding);
        const rttMs = Date.now() - startedAt;
        return {
          ok: res.ok,
          status: 'SUCCESS',
          rttMs,
          httpStatus: res.status,
          requestBytes: bodyBuf.length,
          responseBytes: resBuf.length,
          responseRaw: resText,
          responseHex: bufferToHex(resBuf),
          chunks: [
            {
              index: 1,
              elapsedMs: rttMs,
              bytes: resBuf.length,
              preview: resText.slice(0, 60),
            },
          ],
        };
      } catch (err) {
        clearTimeout(timer);
        const isAbort =
          err instanceof Error &&
          (err.name === 'AbortError' || err.message.includes('aborted'));
        return {
          ok: false,
          status: isAbort ? 'TIMEOUT' : 'RESET',
          rttMs: Date.now() - startedAt,
          requestBytes: bodyBuf.length,
          responseBytes: 0,
          responseRaw: '',
          responseHex: '',
          chunks: [],
          errorMessage: isAbort
            ? `응답 대기 시간(${timeoutMs}ms) 초과 (Timeout)`
            : err instanceof Error
              ? err.message
              : 'HTTP 요청 실패',
        };
      }
    }

    // TCP Probe
    const tcpCheck = validateTcpTarget(req.tcpHost, Number(req.tcpPort));
    if (!tcpCheck.ok) {
      return {
        ok: false,
        status: 'ERROR',
        rttMs: Date.now() - startedAt,
        requestBytes: bodyBuf.length,
        responseBytes: 0,
        responseRaw: '',
        responseHex: '',
        chunks: [],
        errorMessage: tcpCheck.error,
      };
    }

    const wire = wrapTcpFrame(
      bodyBuf,
      req.tcpFraming,
      req.includeFramingInLength
    );

    return new Promise<ProbeResult>((resolve) => {
      let settled = false;
      const chunks: ProbeChunkEvent[] = [];
      let rawAcc: Buffer = Buffer.alloc(0);

      const finish = (res: ProbeResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutTimer);
        if (idleTimer) clearTimeout(idleTimer);
        if (!socket.destroyed) socket.destroy();
        resolve(res);
      };

      const socket = net.createConnection({
        host: req.tcpHost.trim(),
        port: Number(req.tcpPort),
      });

      let idleTimer: ReturnType<typeof setTimeout> | null = null;
      const timeoutTimer = setTimeout(() => {
        finish({
          ok: false,
          status: 'TIMEOUT',
          rttMs: Date.now() - startedAt,
          requestBytes: bodyBuf.length,
          responseBytes: rawAcc.length,
          responseRaw: decodeBufferToText(rawAcc, req.encoding),
          responseHex: bufferToHex(rawAcc),
          chunks,
          errorMessage: `TCP 응답 시간(${timeoutMs}ms) 초과 — Timeout 또는 길이 헤더 불일치`,
        });
      }, timeoutMs);

      socket.on('connect', () => {
        socket.write(wire);
      });

      socket.on('data', (chunk: Buffer) => {
        rawAcc = Buffer.concat([rawAcc, chunk]);
        chunks.push({
          index: chunks.length + 1,
          elapsedMs: Date.now() - startedAt,
          bytes: chunk.length,
          preview: decodeBufferToText(chunk, req.encoding).slice(0, 48),
        });

        if (req.tcpFraming === 'NONE') {
          if (idleTimer) clearTimeout(idleTimer);
          idleTimer = setTimeout(() => {
            const resText = decodeBufferToText(rawAcc, req.encoding);
            finish({
              ok: true,
              status: 'SUCCESS',
              rttMs: Date.now() - startedAt,
              requestBytes: bodyBuf.length,
              responseBytes: rawAcc.length,
              responseRaw: resText,
              responseHex: bufferToHex(rawAcc),
              chunks,
            });
          }, 180);
          return;
        }

        const extracted = extractTcpFrames(
          rawAcc,
          req.tcpFraming,
          req.includeFramingInLength
        );
        if (extracted.frames.length > 0) {
          const frameBody = extracted.frames[0];
          const resText = decodeBufferToText(frameBody, req.encoding);
          finish({
            ok: true,
            status: 'SUCCESS',
            rttMs: Date.now() - startedAt,
            requestBytes: bodyBuf.length,
            responseBytes: frameBody.length,
            responseRaw: resText,
            responseHex: bufferToHex(frameBody),
            chunks,
          });
        }
      });

      socket.on('error', (err) => {
        finish({
          ok: false,
          status: 'RESET',
          rttMs: Date.now() - startedAt,
          requestBytes: bodyBuf.length,
          responseBytes: rawAcc.length,
          responseRaw: decodeBufferToText(rawAcc, req.encoding),
          responseHex: bufferToHex(rawAcc),
          chunks,
          errorMessage: `TCP 소켓 오류: ${err.message}`,
        });
      });

      socket.on('close', () => {
        if (settled) return;
        if (rawAcc.length > 0) {
          const extracted = extractTcpFrames(
            rawAcc,
            req.tcpFraming,
            req.includeFramingInLength
          );
          const body = extracted.frames[0] || rawAcc;
          finish({
            ok: true,
            status: 'SUCCESS',
            rttMs: Date.now() - startedAt,
            requestBytes: bodyBuf.length,
            responseBytes: body.length,
            responseRaw: decodeBufferToText(body, req.encoding),
            responseHex: bufferToHex(body),
            chunks,
          });
        } else {
          finish({
            ok: false,
            status: 'RESET',
            rttMs: Date.now() - startedAt,
            requestBytes: bodyBuf.length,
            responseBytes: 0,
            responseRaw: '',
            responseHex: '',
            chunks,
            errorMessage: '상대방 서버가 응답 없이 연결을 종료했습니다.',
          });
        }
      });
    });
  }
}

export const mockEngine = new AgencyMockEngine();
