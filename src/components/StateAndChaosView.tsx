import {
  CheckCircle2,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import type {
  AgencyEndpoint,
  ProbeRequest,
  ProbeResult,
  StatefulRecord,
} from '../types/mockStudio.ts';

interface StateAndChaosViewProps {
  agencies: AgencyEndpoint[];
  states: StatefulRecord[];
  onUpsertManualState: (input: {
    agencyId: string;
    correlationKey: string;
    status: 'ACTIVE' | 'CANCELLED';
  }) => Promise<void>;
  onDeleteState: (id: string) => Promise<void>;
  onClearStates: () => Promise<void>;
  onResetCounters: () => Promise<void>;
  onRunProbe: (req: ProbeRequest) => Promise<ProbeResult>;
}

interface ScenarioStepLog {
  stepTitle: string;
  ok: boolean;
  rttMs: number;
  summary: string;
  detail: string;
}

export function StateAndChaosView({
  agencies,
  states,
  onUpsertManualState,
  onDeleteState,
  onClearStates,
  onResetCounters,
  onRunProbe,
}: StateAndChaosViewProps) {
  const [newAgencyId, setNewAgencyId] = useState(
    agencies[0]?.id || 'ag_bc_card'
  );
  const [newKey, setNewKey] = useState('');
  const [newStatus, setNewStatus] = useState<'ACTIVE' | 'CANCELLED'>('ACTIVE');
  const [scenarioLogs, setScenarioLogs] = useState<ScenarioStepLog[]>([]);
  const [runningScenario, setRunningScenario] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const runApprovalCancelScenario = async () => {
    const bc = agencies.find((a) => a.code === 'BC_CARD_GW') || agencies[0];
    if (!bc) return;
    setRunningScenario('approval_cancel');
    setScenarioLogs([]);
    const uniqueKey = `TR${Date.now().toString().slice(-10)}`;

    const step1Payload = `0066BC010200${uniqueKey.padEnd(12, ' ')}김철수    000000150000스타벅스강남점      `;
    const r1 = await onRunProbe({
      agencyId: bc.id,
      protocol: 'TCP',
      tcpHost: '127.0.0.1',
      tcpPort: bc.tcpPort,
      tcpFraming: bc.tcpFraming,
      includeFramingInLength: bc.includeFramingInLength,
      httpUrl: '',
      httpMethod: 'POST',
      encoding: bc.encoding,
      timeoutMs: 4000,
      payload: step1Payload,
    });

    const logs: ScenarioStepLog[] = [
      {
        stepTitle: `1단계: 0200 승인 요청 (키 ${uniqueKey})`,
        ok: r1.ok && r1.responseRaw.includes('00'),
        rttMs: r1.rttMs,
        summary: r1.ok ? `응답 수신 (${r1.responseBytes}B)` : r1.errorMessage || '실패',
        detail: r1.responseRaw,
      },
    ];
    setScenarioLogs([...logs]);

    // Step 2: Duplicate request with same key -> expect code 94
    const r2 = await onRunProbe({
      agencyId: bc.id,
      protocol: 'TCP',
      tcpHost: '127.0.0.1',
      tcpPort: bc.tcpPort,
      tcpFraming: bc.tcpFraming,
      includeFramingInLength: bc.includeFramingInLength,
      httpUrl: '',
      httpMethod: 'POST',
      encoding: bc.encoding,
      timeoutMs: 4000,
      payload: step1Payload,
    });
    logs.push({
      stepTitle: '2단계: 동일 키 중복 승인 재전송 → 중복 차단(94) 검증',
      ok: r2.ok && r2.responseRaw.includes('94'),
      rttMs: r2.rttMs,
      summary: r2.ok ? `응답 수신 (${r2.responseBytes}B)` : r2.errorMessage || '실패',
      detail: r2.responseRaw,
    });
    setScenarioLogs([...logs]);

    // Step 3: 0420 cancel -> expect 0430 + 00
    const step3Payload = `0046BC010420${uniqueKey.padEnd(12, ' ')}김철수    000000150000`;
    const r3 = await onRunProbe({
      agencyId: bc.id,
      protocol: 'TCP',
      tcpHost: '127.0.0.1',
      tcpPort: bc.tcpPort,
      tcpFraming: bc.tcpFraming,
      includeFramingInLength: bc.includeFramingInLength,
      httpUrl: '',
      httpMethod: 'POST',
      encoding: bc.encoding,
      timeoutMs: 4000,
      payload: step3Payload,
    });
    logs.push({
      stepTitle: '3단계: 0420 망취소 요청 → 원거래 확인 후 정상취소(00) 전환',
      ok: r3.ok && r3.responseRaw.includes('0430') && r3.responseRaw.includes('00'),
      rttMs: r3.rttMs,
      summary: r3.ok ? `응답 수신 (${r3.responseBytes}B)` : r3.errorMessage || '실패',
      detail: r3.responseRaw,
    });
    setScenarioLogs([...logs]);
    setRunningScenario(null);
  };

  const runTcpFragmentScenario = async () => {
    const kftc =
      agencies.find((a) => a.code === 'KFTC_TRANSFER') || agencies[1];
    if (!kftc) return;
    setRunningScenario('tcp_frag');
    setScenarioLogs([]);

    const payload =
      '000142MCA TR1001000120261218103000MCA0000999202612180000    110234567890    0993330987654321   0000001500000홍길동        패킷분할테스트      ';

    const res = await onRunProbe({
      agencyId: kftc.id,
      protocol: 'TCP',
      tcpHost: '127.0.0.1',
      tcpPort: kftc.tcpPort,
      tcpFraming: kftc.tcpFraming,
      includeFramingInLength: kftc.includeFramingInLength,
      httpUrl: '',
      httpMethod: 'POST',
      encoding: kftc.encoding,
      timeoutMs: 6000,
      payload,
    });

    const chunkTrace = res.chunks
      .map((c) => `#${c.index} (${c.elapsedMs}ms, ${c.bytes}B)`)
      .join(' → ');

    setScenarioLogs([
      {
        stepTitle: `TCP 패킷 분할 전송 검증 (은행코드 099 · 총 ${res.chunks.length}개 청크 수신)`,
        ok: res.ok && res.chunks.length > 1,
        rttMs: res.rttMs,
        summary: chunkTrace || res.errorMessage || '단일 수신',
        detail: res.responseRaw,
      },
    ]);
    setRunningScenario(null);
  };

  const runHttp503Scenario = async () => {
    const obk =
      agencies.find((a) => a.protocol === 'HTTP') || agencies[2];
    if (!obk) return;
    setRunningScenario('http_503');
    setScenarioLogs([]);

    const res = await onRunProbe({
      agencyId: obk.id,
      protocol: 'HTTP',
      tcpHost: '127.0.0.1',
      tcpPort: obk.tcpPort,
      tcpFraming: 'NONE',
      includeFramingInLength: false,
      httpUrl: `${window.location.origin}/mock/agency/${obk.slug}`,
      httpMethod: 'POST',
      encoding: obk.encoding,
      timeoutMs: 5000,
      payload: JSON.stringify(
        {
          header: {
            guid: `OBK${Date.now().toString().slice(-12)}`,
            msgType: 'PAY_REQ',
          },
          body: { trCode: 'ERR503', amount: 12000 },
        },
        null,
        2
      ),
    });

    setScenarioLogs([
      {
        stepTitle: '오픈뱅킹 HTTP 503 + 랜덤 지터 장애 재현',
        ok: res.httpStatus === 503,
        rttMs: res.rttMs,
        summary: `HTTP ${res.httpStatus || '-'} · ${res.rttMs}ms 지연`,
        detail: res.responseRaw || res.errorMessage || '',
      },
    ]);
    setRunningScenario(null);
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#0B1120] p-6 space-y-6">
      {/* Section 1: Stateful Memory Store */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#293548] pb-3">
          <div>
            <h2 className="text-base font-semibold text-white">
              거래 상태 메모리 저장소 ({states.length}건)
            </h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              승인(0200) 시 저장된 추적번호·GUID가 망취소(0420) 및 중복거래
              차단 규칙의 기준으로 사용됩니다.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {notice && (
              <span className="text-xs text-[#4ADE80] mr-2">{notice}</span>
            )}
            <button
              type="button"
              onClick={async () => {
                await onResetCounters();
                setNotice('기관별 N회차 호출 카운터가 0으로 초기화되었습니다.');
                setTimeout(() => setNotice(null), 2200);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#293548] bg-[#162032] text-xs text-[#CBD5E1] hover:text-white whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>N회차 카운터 초기화</span>
            </button>
            <button
              type="button"
              onClick={() => void onClearStates()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#293548] bg-[#162032] text-xs text-[#F87171] hover:bg-[#7F1D1D]/20 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>상태 저장소 비우기</span>
            </button>
          </div>
        </div>

        {/* Manual State Registration */}
        <div className="p-4 border border-[#293548] rounded-md bg-[#0F172A] flex flex-wrap items-end gap-3 text-xs">
          <div>
            <label className="block text-[#94A3B8] mb-1">대상 기관</label>
            <select
              value={newAgencyId}
              onChange={(e) => setNewAgencyId(e.target.value)}
              className="bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 text-white"
            >
              {agencies.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.code})
                </option>
              ))}
            </select>
          </div>
          <div className="flex-1 min-w-[200px]">
            <label className="block text-[#94A3B8] mb-1">
              수동 등록할 거래 추적 키 (GUID / 추적번호)
            </label>
            <input
              type="text"
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
              placeholder="예: TR2026121801"
              className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white focus:outline-none focus:border-[#38BDF8]"
            />
          </div>
          <div>
            <label className="block text-[#94A3B8] mb-1">초기 상태</label>
            <select
              value={newStatus}
              onChange={(e) =>
                setNewStatus(e.target.value as 'ACTIVE' | 'CANCELLED')
              }
              className="bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 text-white"
            >
              <option value="ACTIVE">ACTIVE (승인 유지)</option>
              <option value="CANCELLED">CANCELLED (취소 완료)</option>
            </select>
          </div>
          <button
            type="button"
            onClick={async () => {
              if (!newKey.trim()) return;
              await onUpsertManualState({
                agencyId: newAgencyId,
                correlationKey: newKey.trim(),
                status: newStatus,
              });
              setNewKey('');
            }}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded bg-[#38BDF8] text-[#0B1120] font-semibold hover:bg-[#7DD3FC] whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>상태 키 등록</span>
          </button>
        </div>

        <div className="border border-[#293548] rounded-md overflow-hidden bg-[#0F172A]">
          {states.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#94A3B8]">
              현재 메모리에 저장된 원거래 상태가 없습니다. 승인 거래를 수신하거나
              아래 원클릭 시나리오를 실행해 보세요.
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead className="bg-[#162032] border-b border-[#293548] text-[11px] font-semibold text-[#94A3B8]">
                <tr>
                  <th className="py-2 px-3 w-36">기관 코드</th>
                  <th className="py-2 px-3 w-48">추적 키 (GUID)</th>
                  <th className="py-2 px-3 w-28">상태</th>
                  <th className="py-2 px-3 text-right w-20">누적 조회</th>
                  <th className="py-2 px-3 w-52">마지막 적용 규칙</th>
                  <th className="py-2 px-3 w-32">갱신 시각</th>
                  <th className="py-2 px-3 text-right w-16">삭제</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E293B]">
                {states.map((st) => (
                  <tr key={st.id} className="h-9 hover:bg-[#162032]/50">
                    <td className="px-3 font-mono text-white">
                      {st.agencyCode}
                    </td>
                    <td className="px-3 font-mono text-[#38BDF8]">
                      {st.correlationKey}
                    </td>
                    <td className="px-3 font-mono">
                      {st.status === 'ACTIVE' ? (
                        <span className="text-[#4ADE80]">ACTIVE</span>
                      ) : (
                        <span className="text-[#94A3B8]">CANCELLED</span>
                      )}
                    </td>
                    <td className="px-3 text-right font-mono tabular-nums text-[#E2E8F0]">
                      {st.hitCount}회
                    </td>
                    <td className="px-3 text-[#CBD5E1] truncate max-w-[220px]">
                      {st.lastRuleName}
                    </td>
                    <td className="px-3 font-mono tabular-nums text-[#94A3B8]">
                      {st.updatedAt.slice(11, 19)}
                    </td>
                    <td className="px-3 text-right">
                      <button
                        type="button"
                        onClick={() => void onDeleteState(st.id)}
                        className="p-1 text-[#94A3B8] hover:text-[#F87171]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Section 2: 1-Click Scenario & Chaos Verification Lab */}
      <section className="space-y-4 pt-2 border-t border-[#293548]">
        <div>
          <h2 className="text-base font-semibold text-white">
            원클릭 시나리오 · 장애 동작 검증
          </h2>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            실제 TCP 소켓과 HTTP 요청을 시뮬레이터 포트에 발사해 상태 연계 및
            패킷 분할·지연 장애가 기대대로 작동하는지 즉시 확인합니다.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 border border-[#293548] rounded-md bg-[#0F172A] flex flex-col justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-white">
                01. 승인 → 중복차단 → 망취소 연계
              </h3>
              <p className="mt-1.5 text-xs text-[#94A3B8]">
                비씨카드 TCP(:9201)로 0200 승인, 동일 키 재전송(94 차단),
                0420 망취소(0430 정상 취소) 3단계를 연속 실행합니다.
              </p>
            </div>
            <button
              type="button"
              disabled={runningScenario !== null}
              onClick={() => void runApprovalCancelScenario()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-[#38BDF8] text-[#0B1120] text-xs font-semibold hover:bg-[#7DD3FC] disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              <span>
                {runningScenario === 'approval_cancel'
                  ? '실행 중...'
                  : '3단계 시나리오 실행'}
              </span>
            </button>
          </div>

          <div className="p-4 border border-[#293548] rounded-md bg-[#0F172A] flex flex-col justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-white">
                02. TCP 패킷 분할(Fragmentation) 검증
              </h3>
              <p className="mt-1.5 text-xs text-[#94A3B8]">
                금결원 TCP(:9202)로 은행코드 099 요청을 보내 18B 청크로 나뉘어
                도착하는 소켓 스트림을 측정합니다.
              </p>
            </div>
            <button
              type="button"
              disabled={runningScenario !== null}
              onClick={() => void runTcpFragmentScenario()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded border border-[#293548] bg-[#162032] text-xs font-semibold text-white hover:border-[#38BDF8] disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>
                {runningScenario === 'tcp_frag'
                  ? '실행 중...'
                  : '패킷 분할 테스트'}
              </span>
            </button>
          </div>

          <div className="p-4 border border-[#293548] rounded-md bg-[#0F172A] flex flex-col justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-white">
                03. HTTP 503 · 랜덤 지터 장애 재현
              </h3>
              <p className="mt-1.5 text-xs text-[#94A3B8]">
                오픈뱅킹 HTTP 엔드포인트로 ERR503 JSON 요청을 전송해 지연 및
                HTTP 503 오류 응답을 확인합니다.
              </p>
            </div>
            <button
              type="button"
              disabled={runningScenario !== null}
              onClick={() => void runHttp503Scenario()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded border border-[#293548] bg-[#162032] text-xs font-semibold text-white hover:border-[#38BDF8] disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>
                {runningScenario === 'http_503'
                  ? '실행 중...'
                  : 'HTTP 장애 테스트'}
              </span>
            </button>
          </div>
        </div>

        {scenarioLogs.length > 0 && (
          <div className="border border-[#293548] rounded-md bg-[#0F172A] divide-y divide-[#1E293B]">
            {scenarioLogs.map((log, i) => (
              <div key={i} className="p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    {log.ok ? (
                      <CheckCircle2 className="w-4 h-4 text-[#4ADE80]" />
                    ) : (
                      <XCircle className="w-4 h-4 text-[#F87171]" />
                    )}
                    <span>{log.stepTitle}</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-[#94A3B8]">
                    <span>{log.summary}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#38BDF8]">{log.rttMs}ms</span>
                  </div>
                </div>
                {log.detail && (
                  <pre className="p-2.5 rounded border border-[#293548] bg-[#0B1120] font-mono text-[11px] text-[#CBD5E1] whitespace-pre-wrap break-all">
                    {log.detail}
                  </pre>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
