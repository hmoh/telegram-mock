import { Play, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type {
  AgencyEndpoint,
  ProbeRequest,
  ProbeResult,
  TcpFramingType,
} from '../types/mockStudio.ts';
import type { EncodingType, MessageModel } from '../types/telegram.ts';
import { getByteLength } from '../utils/byteCodec.ts';
import { ResponseModelParserPanel } from './ResponseModelParserPanel.tsx';

interface ProbeClientModalProps {
  open: boolean;
  agencies: AgencyEndpoint[];
  models: MessageModel[];
  initialAgencyId?: string;
  initialPayload?: string;
  onClose: () => void;
  onExecuteProbe: (req: ProbeRequest) => Promise<ProbeResult>;
}

export function ProbeClientModal({
  open,
  agencies,
  models,
  initialAgencyId,
  initialPayload,
  onClose,
  onExecuteProbe,
}: ProbeClientModalProps) {
  const [selectedAgencyId, setSelectedAgencyId] = useState<string>(
    initialAgencyId || agencies[0]?.id || ''
  );
  const [protocol, setProtocol] = useState<'TCP' | 'HTTP'>('TCP');
  const [tcpHost, setTcpHost] = useState('127.0.0.1');
  const [tcpPort, setTcpPort] = useState(9201);
  const [tcpFraming, setTcpFraming] = useState<TcpFramingType>('LEN_4');
  const [includeFramingInLength, setIncludeFramingInLength] = useState(false);
  const [httpUrl, setHttpUrl] = useState('');
  const [encoding, setEncoding] = useState<EncodingType>('euc-kr');
  const [timeoutMs, setTimeoutMs] = useState(4000);
  const [payload, setPayload] = useState('');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<ProbeResult | null>(null);
  const [resTab, setResTab] = useState<'raw' | 'hex' | 'chunks' | 'model'>(
    'raw'
  );
  const [parseModelId, setParseModelId] = useState<string>('');

  const selectedAgency = useMemo(
    () => agencies.find((a) => a.id === selectedAgencyId) || agencies[0],
    [agencies, selectedAgencyId]
  );

  useEffect(() => {
    if (!open) return;
    if (initialAgencyId) {
      setSelectedAgencyId(initialAgencyId);
    }
  }, [open, initialAgencyId]);

  useEffect(() => {
    if (!selectedAgency) return;
    setProtocol(selectedAgency.protocol);
    setTcpHost('127.0.0.1');
    setTcpPort(selectedAgency.tcpPort);
    setTcpFraming(selectedAgency.tcpFraming);
    setIncludeFramingInLength(selectedAgency.includeFramingInLength);
    setHttpUrl(
      `${window.location.origin}/mock/agency/${selectedAgency.slug}`
    );
    setEncoding(selectedAgency.encoding);
    setParseModelId(selectedAgency.linkedResponseModelId || '');
    setPayload(initialPayload ?? selectedAgency.sampleRequestPayload ?? '');
  }, [selectedAgency, initialPayload]);

  const payloadBytes = useMemo(
    () => getByteLength(payload, encoding),
    [payload, encoding]
  );

  const quickSnippets = useMemo(() => {
    if (!selectedAgency) return [];
    if (selectedAgency.code === 'BC_CARD_GW') {
      return [
        {
          label: '0200 정상 승인 ({{RAND_NUM}})',
          text: '0066BC010200TR{{RAND_NUM:10}}김철수    000000150000스타벅스강남점      ',
        },
        {
          label: '0200 고액 한도초과 (150만원)',
          text: '0066BC010200TR{{RAND_NUM:10}}김철수    000001500000백화점명품관        ',
        },
        {
          label: '0420 망취소 요청',
          text: '0046BC010420TR2026121801김철수    000000150000',
        },
      ];
    }
    if (selectedAgency.code === 'KFTC_TRANSFER') {
      return [
        {
          label: '정상 타행이체',
          text: '000142MCA TR1001000120261218103000MCA{{RAND_NUM:7}}202612180000    110234567890    0883330987654321   0000001500000홍길동        12월급여이체        ',
        },
        {
          label: '099 패킷 분할 테스트',
          text: '000142MCA TR1001000120261218103000MCA{{RAND_NUM:7}}202612180000    110234567890    0993330987654321   0000001500000홍길동        패킷분할테스트      ',
        },
        {
          label: '6천만원 지연 테스트',
          text: '000142MCA TR1001000120261218103000MCA{{RAND_NUM:7}}202612180000    110234567890    0883330987654321   0000060000000홍길동        고액지연테스트      ',
        },
      ];
    }
    return [
      {
        label: '정상 결제 JSON',
        text: JSON.stringify(
          {
            header: {
              guid: 'OPEN{{DATETIME}}{{RAND_NUM:4}}',
              msgType: 'PAY_REQ',
            },
            body: { trCode: 'OBK_PAY', amount: 45000 },
          },
          null,
          2
        ),
      },
      {
        label: 'ERR503 장애 유발',
        text: JSON.stringify(
          {
            header: {
              guid: 'OPEN{{DATETIME}}{{RAND_NUM:4}}',
              msgType: 'PAY_REQ',
            },
            body: { trCode: 'ERR503', amount: 45000 },
          },
          null,
          2
        ),
      },
    ];
  }, [selectedAgency]);

  if (!open) return null;

  const handleSend = async () => {
    setSending(true);
    try {
      const res = await onExecuteProbe({
        agencyId: selectedAgencyId,
        protocol,
        tcpHost,
        tcpPort,
        tcpFraming,
        includeFramingInLength,
        httpUrl,
        httpMethod: 'POST',
        encoding,
        timeoutMs,
        payload,
      });
      setResult(res);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-5xl max-h-[90vh] bg-[#0F172A] border border-[#293548] rounded-lg flex flex-col overflow-hidden">
        <div className="shrink-0 px-5 py-3.5 border-b border-[#293548] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white">
              내장 테스트 송신 클라이언트
            </h2>
            <p className="text-[11px] text-[#94A3B8]">
              실제 TCP 소켓 및 HTTP 요청을 가상 대외기관 리스너에 전송해 규칙
              동작과 패킷 분할을 즉시 검증합니다.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-[#94A3B8] hover:text-white hover:bg-[#162032]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3 text-xs">
            <div className="md:col-span-2">
              <label className="block text-[#94A3B8] mb-1">대상 기관</label>
              <select
                value={selectedAgencyId}
                onChange={(e) => setSelectedAgencyId(e.target.value)}
                className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 text-white"
              >
                {agencies.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.protocol === 'TCP' ? `:${a.tcpPort}` : a.slug})
                  </option>
                ))}
              </select>
            </div>

            {protocol === 'TCP' ? (
              <>
                <div>
                  <label className="block text-[#94A3B8] mb-1">TCP 호스트</label>
                  <input
                    type="text"
                    value={tcpHost}
                    onChange={(e) => setTcpHost(e.target.value)}
                    className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">포트</label>
                  <input
                    type="number"
                    value={tcpPort}
                    onChange={(e) =>
                      setTcpPort(parseInt(e.target.value, 10) || 9201)
                    }
                    className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white"
                  />
                </div>
              </>
            ) : (
              <div className="md:col-span-2">
                <label className="block text-[#94A3B8] mb-1">HTTP URL</label>
                <input
                  type="text"
                  value={httpUrl}
                  onChange={(e) => setHttpUrl(e.target.value)}
                  className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white"
                />
              </div>
            )}

            <div>
              <label className="block text-[#94A3B8] mb-1">
                타임아웃 (ms)
              </label>
              <input
                type="number"
                value={timeoutMs}
                onChange={(e) =>
                  setTimeoutMs(parseInt(e.target.value, 10) || 4000)
                }
                className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-[#94A3B8] mr-1">
                  샘플 전문:
                </span>
                {quickSnippets.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    onClick={() => setPayload(s.text)}
                    className="px-2.5 py-1 rounded border border-[#293548] bg-[#162032] text-[11px] text-[#E2E8F0] hover:border-[#38BDF8]"
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <span className="text-xs font-mono tabular-nums text-[#94A3B8]">
                {payloadBytes}B ({encoding.toUpperCase()})
              </span>
            </div>

            <textarea
              rows={4}
              value={payload}
              onChange={(e) => setPayload(e.target.value)}
              className="w-full bg-[#0B1120] border border-[#293548] rounded-md p-3 font-mono text-xs text-white focus:outline-none focus:border-[#38BDF8]"
            />

            <div className="flex justify-end">
              <button
                type="button"
                disabled={sending}
                onClick={() => void handleSend()}
                className="inline-flex items-center gap-2 px-5 py-2 rounded bg-[#38BDF8] text-[#0B1120] text-xs font-semibold hover:bg-[#7DD3FC] disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{sending ? '송신 대기 중...' : '전문 송신 실행'}</span>
              </button>
            </div>
          </div>

          {result && (
            <div className="border border-[#293548] rounded-md bg-[#0B1120] overflow-hidden">
              <div className="px-4 py-2.5 bg-[#162032] border-b border-[#293548] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-mono tabular-nums">
                  <span
                    className={
                      result.ok ? 'text-[#4ADE80] font-semibold' : 'text-[#F87171] font-semibold'
                    }
                  >
                    {result.status}
                  </span>
                  <span className="text-[#475569]">·</span>
                  <span className="text-white">RTT {result.rttMs}ms</span>
                  {result.httpStatus && (
                    <>
                      <span className="text-[#475569]">·</span>
                      <span className="text-[#E2E8F0]">
                        HTTP {result.httpStatus}
                      </span>
                    </>
                  )}
                  <span className="text-[#475569]">·</span>
                  <span className="text-[#94A3B8]">
                    수신 {result.responseBytes}B ({result.chunks.length} 청크)
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { id: 'raw', label: '응답 원문' },
                      { id: 'hex', label: 'Hex' },
                      { id: 'chunks', label: `수신 청크 (${result.chunks.length})` },
                      { id: 'model', label: '모델 파싱' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setResTab(t.id)}
                      className={`px-2.5 py-1 rounded text-xs ${
                        resTab === t.id
                          ? 'bg-[#38BDF8]/20 text-[#38BDF8]'
                          : 'text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-4">
                {result.errorMessage && (
                  <div className="mb-3 p-2.5 rounded border border-[#F87171]/40 bg-[#7F1D1D]/20 text-xs text-[#FCA5A5]">
                    {result.errorMessage}
                  </div>
                )}

                {resTab === 'raw' && (
                  <pre className="font-mono text-xs text-[#38BDF8] whitespace-pre-wrap break-all">
                    {result.responseRaw || '(수신된 응답 데이터 없음)'}
                  </pre>
                )}

                {resTab === 'hex' && (
                  <pre className="font-mono text-xs text-[#CBD5E1] whitespace-pre-wrap break-all">
                    {result.responseHex || '-'}
                  </pre>
                )}

                {resTab === 'chunks' && (
                  <div className="space-y-1.5 font-mono text-xs">
                    {result.chunks.length === 0 ? (
                      <div className="text-[#94A3B8]">
                        수신된 청크 이벤트가 없습니다.
                      </div>
                    ) : (
                      result.chunks.map((c) => (
                        <div
                          key={c.index}
                          className="flex items-center gap-3 py-1 border-b border-[#1E293B] last:border-0"
                        >
                          <span className="text-[#38BDF8] w-16">
                            청크 #{c.index}
                          </span>
                          <span className="text-[#94A3B8] w-20 tabular-nums">
                            +{c.elapsedMs}ms
                          </span>
                          <span className="text-white w-16 tabular-nums">
                            {c.bytes}B
                          </span>
                          <span className="text-[#CBD5E1] truncate flex-1">
                            {c.preview}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {resTab === 'model' && (
                  <ResponseModelParserPanel
                    rawResponse={result.responseRaw}
                    encoding={encoding}
                    modelId={parseModelId}
                    allModels={models}
                    onChangeModelId={setParseModelId}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
