import {
  AlertTriangle,
  CheckCircle2,
  Play,
  PlusCircle,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  AgencyEndpoint,
  TrafficLogEntry,
} from '../types/mockStudio.ts';
import type { MessageModel } from '../types/telegram.ts';
import { ResponseModelParserPanel } from './ResponseModelParserPanel.tsx';

interface TrafficMonitorViewProps {
  logs: TrafficLogEntry[];
  agencies: AgencyEndpoint[];
  models: MessageModel[];
  onClearLogs: () => Promise<void>;
  onCreateRuleFromTraffic: (entry: TrafficLogEntry) => void;
  onReplayTraffic: (entry: TrafficLogEntry) => void;
}

export function TrafficMonitorView({
  logs,
  agencies,
  models,
  onClearLogs,
  onCreateRuleFromTraffic,
  onReplayTraffic,
}: TrafficMonitorViewProps) {
  const [selectedId, setSelectedId] = useState<string>('');
  const [agencyFilter, setAgencyFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [inspectorTab, setInspectorTab] = useState<'raw' | 'hex' | 'model'>(
    'raw'
  );
  const [parseSide, setParseSide] = useState<'REQ' | 'RES'>('RES');
  const [overrideModelId, setOverrideModelId] = useState<string>('');

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((entry) => {
      if (agencyFilter !== 'ALL' && entry.agencyId !== agencyFilter) return false;
      if (statusFilter !== 'ALL' && entry.status !== statusFilter) return false;
      if (!q) return true;
      return (
        entry.correlationKey.toLowerCase().includes(q) ||
        entry.requestRaw.toLowerCase().includes(q) ||
        entry.responseRaw.toLowerCase().includes(q) ||
        entry.matchedRuleName.toLowerCase().includes(q)
      );
    });
  }, [logs, agencyFilter, statusFilter, searchQuery]);

  const selectedEntry = useMemo(
    () => filteredLogs.find((l) => l.id === selectedId) || filteredLogs[0],
    [filteredLogs, selectedId]
  );

  const effectiveModelId = useMemo(() => {
    if (overrideModelId) return overrideModelId;
    if (!selectedEntry) return '';
    const ag = agencies.find((a) => a.id === selectedEntry.agencyId);
    return parseSide === 'REQ'
      ? ag?.linkedRequestModelId || ''
      : ag?.linkedResponseModelId || '';
  }, [overrideModelId, selectedEntry, agencies, parseSide]);

  const renderStatus = (status: TrafficLogEntry['status']) => {
    switch (status) {
      case 'RESPONDED':
        return (
          <span className="inline-flex items-center gap-1 text-[#4ADE80]">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>응답완료</span>
          </span>
        );
      case 'DROPPED':
        return (
          <span className="inline-flex items-center gap-1 text-[#FBBF24]">
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>타임아웃드롭</span>
          </span>
        );
      case 'RESET':
      case 'ERROR':
        return (
          <span className="inline-flex items-center gap-1 text-[#F87171]">
            <XCircle className="w-3.5 h-3.5" />
            <span>{status === 'RESET' ? 'RST종료' : '오류'}</span>
          </span>
        );
      case 'NO_RULE':
        return (
          <span className="inline-flex items-center gap-1 text-[#FBBF24]">
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>미등록(Echo)</span>
          </span>
        );
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#0B1120]">
      {/* Filter Toolbar */}
      <div className="shrink-0 px-6 py-3 border-b border-[#293548] bg-[#0F172A] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="GUID, 전문 내용, 규칙명 검색..."
              className="w-64 bg-[#162032] border border-[#293548] rounded pl-8 pr-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#38BDF8]"
            />
          </div>

          <select
            value={agencyFilter}
            onChange={(e) => setAgencyFilter(e.target.value)}
            className="bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 text-xs text-white"
          >
            <option value="ALL">전체 대외기관</option>
            {agencies.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.code})
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 text-xs text-white"
          >
            <option value="ALL">전체 상태</option>
            <option value="RESPONDED">응답완료</option>
            <option value="DROPPED">타임아웃드롭</option>
            <option value="RESET">RST종료</option>
            <option value="NO_RULE">규칙미일치</option>
          </select>

          <span className="text-xs font-mono tabular-nums text-[#94A3B8]">
            표시 {filteredLogs.length}건 / 누적 {logs.length}건
          </span>
        </div>

        <button
          type="button"
          onClick={() => void onClearLogs()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#293548] bg-[#162032] text-xs text-[#CBD5E1] hover:text-white whitespace-nowrap"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>관제 로그 비우기</span>
        </button>
      </div>

      {/* Top Grid: Live Wire Log Table */}
      <div className="flex-1 min-h-[220px] overflow-auto border-b border-[#293548]">
        {filteredLogs.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center p-8 text-center text-xs text-[#94A3B8] space-y-2">
            <p className="text-sm text-white font-medium">
              수신된 대외기관 트래픽이 아직 없습니다.
            </p>
            <p>
              우측 상단의 <strong>테스트 발송</strong> 버튼을 눌러 가상 기관으로
              요청을 보내거나, FEP 엔진의 타겟 포트를 시뮬레이터로 연결하세요.
            </p>
          </div>
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 bg-[#162032] border-b border-[#293548] text-[11px] font-semibold text-[#94A3B8]">
              <tr>
                <th className="py-2 px-3 w-28">수신 시각</th>
                <th className="py-2 px-3 w-36">대외기관</th>
                <th className="py-2 px-3 w-44">추적 키 (GUID)</th>
                <th className="py-2 px-3 min-w-[200px]">매칭 규칙</th>
                <th className="py-2 px-3 w-28">장애 모드</th>
                <th className="py-2 px-3 w-28">상태</th>
                <th className="py-2 px-3 text-right w-20">지연</th>
                <th className="py-2 px-3 text-right w-28">요청 / 응답</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E293B]">
              {filteredLogs.map((entry) => {
                const isSel = selectedEntry?.id === entry.id;
                const timeStr = entry.timestamp.slice(11, 23);
                return (
                  <tr
                    key={entry.id}
                    onClick={() => {
                      setSelectedId(entry.id);
                      setOverrideModelId('');
                    }}
                    className={`h-9 cursor-pointer transition-colors ${
                      isSel
                        ? 'bg-[#162032] text-white'
                        : 'hover:bg-[#162032]/50 text-[#CBD5E1]'
                    }`}
                  >
                    <td className="px-3 font-mono tabular-nums text-[#94A3B8]">
                      {timeStr}
                    </td>
                    <td className="px-3 font-mono text-white truncate max-w-[150px]">
                      {entry.agencyCode} · {entry.protocol}
                    </td>
                    <td className="px-3 font-mono text-[#38BDF8] truncate max-w-[180px]">
                      {entry.correlationKey || '-'}
                    </td>
                    <td className="px-3 truncate max-w-[260px]">
                      {entry.matchedRuleName}
                    </td>
                    <td className="px-3 font-mono text-[11px] text-[#94A3B8]">
                      {entry.chaosMode}
                    </td>
                    <td className="px-3 whitespace-nowrap">
                      {renderStatus(entry.status)}
                    </td>
                    <td className="px-3 text-right font-mono tabular-nums text-[#E2E8F0]">
                      {entry.latencyMs}ms
                    </td>
                    <td className="px-3 text-right font-mono tabular-nums text-[#94A3B8]">
                      {entry.requestBytes}B / {entry.responseBytes}B
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Bottom Packet Inspector */}
      {selectedEntry && (
        <div className="h-[46%] shrink-0 bg-[#0F172A] flex flex-col min-h-0">
          <div className="shrink-0 px-6 py-2.5 border-b border-[#293548] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {(
                [
                  { id: 'raw', label: '원문 비교 (Raw)' },
                  { id: 'hex', label: 'Hex 덤프' },
                  { id: 'model', label: '전문 모델 파싱' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setInspectorTab(t.id)}
                  className={`px-3 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                    inspectorTab === t.id
                      ? 'bg-[#38BDF8]/15 text-[#38BDF8]'
                      : 'text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
              {selectedEntry.notes && (
                <span className="ml-2 text-xs text-[#FBBF24]">
                  {selectedEntry.notes}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onReplayTraffic(selectedEntry)}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded border border-[#293548] bg-[#162032] text-xs text-[#E2E8F0] hover:border-[#38BDF8] whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 text-[#38BDF8]" />
                <span>테스트 발송기로 재전송</span>
              </button>
              <button
                type="button"
                onClick={() => onCreateRuleFromTraffic(selectedEntry)}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-[#38BDF8] text-[#0B1120] text-xs font-semibold hover:bg-[#7DD3FC] whitespace-nowrap"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                <span>이 요청으로 새 룰 만들기</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4">
            {inspectorTab === 'raw' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 h-full">
                <div className="flex flex-col space-y-1.5">
                  <div className="text-xs font-mono text-[#94A3B8]">
                    수신 요청 전문 ({selectedEntry.requestBytes}B ·{' '}
                    {selectedEntry.encoding.toUpperCase()})
                  </div>
                  <pre className="flex-1 p-3 rounded border border-[#293548] bg-[#0B1120] font-mono text-xs text-[#E2E8F0] whitespace-pre-wrap break-all overflow-auto">
                    {selectedEntry.requestRaw || '(빈 요청)'}
                  </pre>
                </div>
                <div className="flex flex-col space-y-1.5">
                  <div className="text-xs font-mono text-[#94A3B8]">
                    송신 응답 전문 ({selectedEntry.responseBytes}B
                    {selectedEntry.httpStatus
                      ? ` · HTTP ${selectedEntry.httpStatus}`
                      : ''}
                    )
                  </div>
                  <pre className="flex-1 p-3 rounded border border-[#293548] bg-[#0B1120] font-mono text-xs text-[#38BDF8] whitespace-pre-wrap break-all overflow-auto">
                    {selectedEntry.responseRaw || '(응답 없음)'}
                  </pre>
                </div>
              </div>
            )}

            {inspectorTab === 'hex' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <div className="text-xs font-mono text-[#94A3B8]">
                    요청 Hex ({selectedEntry.requestBytes}B)
                  </div>
                  <pre className="p-3 rounded border border-[#293548] bg-[#0B1120] font-mono text-xs text-[#CBD5E1] whitespace-pre-wrap break-all">
                    {selectedEntry.requestHex || '-'}
                  </pre>
                </div>
                <div className="space-y-1.5">
                  <div className="text-xs font-mono text-[#94A3B8]">
                    응답 Hex ({selectedEntry.responseBytes}B)
                  </div>
                  <pre className="p-3 rounded border border-[#293548] bg-[#0B1120] font-mono text-xs text-[#38BDF8] whitespace-pre-wrap break-all">
                    {selectedEntry.responseHex || '-'}
                  </pre>
                </div>
              </div>
            )}

            {inspectorTab === 'model' && (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-[#94A3B8]">파싱 대상:</span>
                  <button
                    type="button"
                    onClick={() => setParseSide('REQ')}
                    className={`px-2.5 py-1 rounded text-xs ${
                      parseSide === 'REQ'
                        ? 'bg-[#38BDF8] text-[#0B1120] font-semibold'
                        : 'bg-[#162032] text-[#CBD5E1]'
                    }`}
                  >
                    수신 요청
                  </button>
                  <button
                    type="button"
                    onClick={() => setParseSide('RES')}
                    className={`px-2.5 py-1 rounded text-xs ${
                      parseSide === 'RES'
                        ? 'bg-[#38BDF8] text-[#0B1120] font-semibold'
                        : 'bg-[#162032] text-[#CBD5E1]'
                    }`}
                  >
                    송신 응답
                  </button>
                </div>

                <ResponseModelParserPanel
                  rawResponse={
                    parseSide === 'REQ'
                      ? selectedEntry.requestRaw
                      : selectedEntry.responseRaw
                  }
                  encoding={selectedEntry.encoding}
                  modelId={effectiveModelId}
                  allModels={models}
                  onChangeModelId={setOverrideModelId}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
