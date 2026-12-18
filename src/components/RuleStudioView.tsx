import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Play,
  Plus,
  Settings2,
  Square,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type {
  AgencyEndpoint,
  ChaosMode,
  ConditionOperator,
  ConditionSourceType,
  EchoMapping,
  FieldOverride,
  MockRule,
  RuleCondition,
  TcpFramingType,
} from '../types/mockStudio.ts';
import type { EncodingType, MessageModel } from '../types/telegram.ts';
import { getByteLength } from '../utils/byteCodec.ts';
import { resolveEffectiveFields } from '../utils/telegramParser.ts';

interface RuleStudioViewProps {
  agency: AgencyEndpoint | undefined;
  rules: MockRule[];
  models: MessageModel[];
  selectedRuleId: string;
  onSelectRule: (id: string) => void;
  onSaveAgency: (updated: AgencyEndpoint) => Promise<void>;
  onDeleteAgency: (id: string) => Promise<void>;
  onToggleRun: (agency: AgencyEndpoint) => Promise<void>;
  onSaveRule: (updated: MockRule) => Promise<void>;
  onDeleteRule: (ruleId: string) => Promise<void>;
  onCreateRule: (agencyId: string) => void;
  onReorderRule: (ruleId: string, dir: 'UP' | 'DOWN') => Promise<void>;
  onOpenProbeWithAgency: (agency: AgencyEndpoint) => void;
}

type RuleEditorTab = 'conditions' | 'response' | 'stateful' | 'chaos';

const CHAOS_MODE_LABELS: { value: ChaosMode; label: string; desc: string }[] = [
  { value: 'NORMAL', label: '정상 즉시 응답', desc: '지연이나 오류 없이 조립된 전문을 즉시 회신합니다.' },
  { value: 'FIXED_DELAY', label: '고정 지연 응답', desc: '지정한 ms만큼 대기한 뒤 응답해 FEP 타임아웃 임계치를 점검합니다.' },
  { value: 'RANDOM_JITTER', label: '랜덤 지터 지연', desc: '최소~최대 ms 사이의 무작위 지연 시간을 주입합니다.' },
  { value: 'TIMEOUT_DROP', label: '무응답 타임아웃 (Drop)', desc: '요청을 수신한 뒤 응답을 보내지 않고 대기시켜 타임아웃·망취소를 유발합니다.' },
  { value: 'RESET_CONNECTION', label: 'TCP RST 강제 연결 종료', desc: '요청 수신 즉시 TCP 소켓을 RST로 끊어 소켓 예외 처리를 검증합니다.' },
  { value: 'TCP_FRAGMENT', label: 'TCP 패킷 분할 전송', desc: '응답 전문을 작은 바이트 청크로 쪼개 간격을 두고 나눠 전송합니다.' },
  { value: 'CORRUPT_HEADER', label: '길이 헤더 변조', desc: 'TCP 길이 헤더 값을 실제 바이트와 다르게 기록해 프레이밍 예외를 테스트합니다.' },
  { value: 'CORRUPT_EUCKR', label: 'EUC-KR 깨진 바이트 주입', desc: '응답 버퍼 끝부분에 잘못된 멀티바이트 시퀀스를 섞어 디코딩 방어를 점검합니다.' },
];

export function RuleStudioView({
  agency,
  rules,
  models,
  selectedRuleId,
  onSelectRule,
  onSaveAgency,
  onDeleteAgency,
  onToggleRun,
  onSaveRule,
  onDeleteRule,
  onCreateRule,
  onReorderRule,
  onOpenProbeWithAgency,
}: RuleStudioViewProps) {
  const [showAgencySettings, setShowAgencySettings] = useState(false);
  const [editorTab, setEditorTab] = useState<RuleEditorTab>('conditions');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const [agencyDraft, setAgencyDraft] = useState<AgencyEndpoint | undefined>(
    agency
  );
  const [ruleDraft, setRuleDraft] = useState<MockRule | undefined>(undefined);

  useEffect(() => {
    setAgencyDraft(agency);
  }, [agency]);

  const agencyRules = useMemo(
    () =>
      rules
        .filter((r) => r.agencyId === agency?.id)
        .sort((a, b) => a.priority - b.priority),
    [rules, agency?.id]
  );

  const activeRule = useMemo(
    () =>
      agencyRules.find((r) => r.id === selectedRuleId) || agencyRules[0],
    [agencyRules, selectedRuleId]
  );

  useEffect(() => {
    setRuleDraft(activeRule ? structuredClone(activeRule) : undefined);
  }, [activeRule]);

  const modelFieldOffsets = useMemo(() => {
    if (!agency?.linkedRequestModelId) return [];
    const mdl = models.find((m) => m.id === agency.linkedRequestModelId);
    if (!mdl) return [];
    const fields = resolveEffectiveFields(mdl, models);
    let cursor = 0;
    const out: { fieldId: string; label: string; offset: number; length: number }[] = [];
    for (const f of fields) {
      if (f.type === 'GROUP_START' || f.type === 'GROUP_END') continue;
      const len = Math.max(0, Number(f.length) || 0);
      out.push({ fieldId: f.fieldId, label: f.label, offset: cursor, length: len });
      cursor += len;
    }
    return out;
  }, [agency?.linkedRequestModelId, models]);

  const templateByteLength = useMemo(() => {
    if (!ruleDraft || !agency) return 0;
    return getByteLength(ruleDraft.responseTemplate, agency.encoding);
  }, [ruleDraft, agency]);

  if (!agency || !agencyDraft) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#0B1120] text-sm text-[#94A3B8]">
        좌측 목록에서 가상 대외기관을 선택하거나 새로 추가하세요.
      </div>
    );
  }

  const triggerSaveAgency = async () => {
    await onSaveAgency(agencyDraft);
    setShowAgencySettings(false);
    setSaveNotice('기관 설정이 서버에 반영되었습니다.');
    setTimeout(() => setSaveNotice(null), 2200);
  };

  const triggerSaveRule = async (nextRule?: MockRule) => {
    const target = nextRule || ruleDraft;
    if (!target) return;
    await onSaveRule(target);
    setSaveNotice('응답 규칙이 저장되어 즉시 적용됩니다.');
    setTimeout(() => setSaveNotice(null), 2200);
  };

  const httpEndpointUrl = `${window.location.origin}/mock/agency/${agency.slug}`;

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#0B1120]">
      {/* Agency Header Strip */}
      <div className="shrink-0 px-6 py-4 border-b border-[#293548] bg-[#0F172A] flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <h1 className="text-lg font-semibold text-white truncate">
              {agency.name}
            </h1>
            <span className="text-xs font-mono text-[#38BDF8]">
              {agency.code}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-[#94A3B8]">
            <span>
              {agency.protocol === 'TCP'
                ? `TCP 0.0.0.0:${agency.tcpPort} · 헤더 ${agency.tcpFraming}${agency.includeFramingInLength ? ' (헤더포함)' : ' (헤더미포함)'}`
                : `HTTP ${httpEndpointUrl}`}
            </span>
            <span aria-hidden="true">·</span>
            <span>{agency.encoding.toUpperCase()}</span>
            <span aria-hidden="true">·</span>
            <span>
              상태:{' '}
              <strong
                className={
                  agency.running ? 'text-[#4ADE80]' : 'text-[#94A3B8]'
                }
              >
                {agency.running ? '수신 가동 중' : '중지'}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>누적 처리 {agency.handledCount}건</span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {saveNotice && (
            <span className="text-xs text-[#4ADE80] mr-2 whitespace-nowrap">
              {saveNotice}
            </span>
          )}

          {agency.protocol === 'HTTP' && (
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(httpEndpointUrl);
                setCopiedUrl(true);
                setTimeout(() => setCopiedUrl(false), 1800);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#293548] bg-[#162032] text-xs text-[#E2E8F0] hover:border-[#38BDF8] whitespace-nowrap shrink-0"
            >
              {copiedUrl ? (
                <Check className="w-3.5 h-3.5 text-[#4ADE80]" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedUrl ? 'URL 복사됨' : '엔드포인트 URL 복사'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onOpenProbeWithAgency(agency)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#293548] bg-[#162032] text-xs text-[#E2E8F0] hover:border-[#38BDF8] whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5 text-[#38BDF8]" />
            <span>이 기관에 테스트 송신</span>
          </button>

          <button
            type="button"
            onClick={() => void onToggleRun(agency)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
              agency.running
                ? 'border-[#F87171]/40 bg-[#7F1D1D]/20 text-[#FCA5A5] hover:bg-[#7F1D1D]/40'
                : 'border-[#16A34A]/40 bg-[#16A34A]/20 text-[#4ADE80] hover:bg-[#16A34A]/30'
            }`}
          >
            {agency.running ? (
              <>
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>수신 중지</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>수신 시작</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowAgencySettings((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded border text-xs transition-colors whitespace-nowrap shrink-0 ${
              showAgencySettings
                ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-white'
                : 'border-[#293548] bg-[#162032] text-[#CBD5E1] hover:text-white'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>기관 연결 설정</span>
          </button>
        </div>
      </div>

      {/* Collapsible Agency Settings Panel */}
      {showAgencySettings && (
        <div className="shrink-0 border-b border-[#293548] bg-[#162032]/70 px-6 py-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block text-[#94A3B8] mb-1">기관명</label>
              <input
                type="text"
                value={agencyDraft.name}
                onChange={(e) =>
                  setAgencyDraft({ ...agencyDraft, name: e.target.value })
                }
                className="w-full bg-[#0F172A] border border-[#293548] rounded px-2.5 py-1.5 text-white focus:outline-none focus:border-[#38BDF8]"
              />
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">기관 코드</label>
              <input
                type="text"
                value={agencyDraft.code}
                onChange={(e) =>
                  setAgencyDraft({ ...agencyDraft, code: e.target.value })
                }
                className="w-full bg-[#0F172A] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white focus:outline-none focus:border-[#38BDF8]"
              />
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">프로토콜</label>
              <select
                value={agencyDraft.protocol}
                onChange={(e) =>
                  setAgencyDraft({
                    ...agencyDraft,
                    protocol: e.target.value as 'TCP' | 'HTTP',
                  })
                }
                className="w-full bg-[#0F172A] border border-[#293548] rounded px-2.5 py-1.5 text-white focus:outline-none focus:border-[#38BDF8]"
              >
                <option value="TCP">TCP 소켓 서버</option>
                <option value="HTTP">HTTP 엔드포인트</option>
              </select>
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">인코딩</label>
              <select
                value={agencyDraft.encoding}
                onChange={(e) =>
                  setAgencyDraft({
                    ...agencyDraft,
                    encoding: e.target.value as EncodingType,
                  })
                }
                className="w-full bg-[#0F172A] border border-[#293548] rounded px-2.5 py-1.5 text-white focus:outline-none focus:border-[#38BDF8]"
              >
                <option value="euc-kr">EUC-KR (CP949)</option>
                <option value="utf-8">UTF-8</option>
              </select>
            </div>

            {agencyDraft.protocol === 'TCP' ? (
              <>
                <div>
                  <label className="block text-[#94A3B8] mb-1">
                    TCP 수신 포트 (4000~65000)
                  </label>
                  <input
                    type="number"
                    value={agencyDraft.tcpPort}
                    onChange={(e) =>
                      setAgencyDraft({
                        ...agencyDraft,
                        tcpPort: parseInt(e.target.value, 10) || 9201,
                      })
                    }
                    className="w-full bg-[#0F172A] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white focus:outline-none focus:border-[#38BDF8]"
                  />
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">
                    TCP 길이 헤더 프레이밍
                  </label>
                  <select
                    value={agencyDraft.tcpFraming}
                    onChange={(e) =>
                      setAgencyDraft({
                        ...agencyDraft,
                        tcpFraming: e.target.value as TcpFramingType,
                      })
                    }
                    className="w-full bg-[#0F172A] border border-[#293548] rounded px-2.5 py-1.5 text-white focus:outline-none focus:border-[#38BDF8]"
                  >
                    <option value="LEN_4">4바이트 ASCII 길이 헤더</option>
                    <option value="LEN_6">6바이트 ASCII 길이 헤더</option>
                    <option value="NONE">헤더 없음 (Raw Stream)</option>
                  </select>
                </div>
                <div className="flex items-end pb-1.5">
                  <label className="inline-flex items-center gap-2 text-xs text-[#E2E8F0] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={agencyDraft.includeFramingInLength}
                      onChange={(e) =>
                        setAgencyDraft({
                          ...agencyDraft,
                          includeFramingInLength: e.target.checked,
                        })
                      }
                      className="rounded border-[#293548]"
                    />
                    <span>길이 헤더에 자기 자신 길이 포함</span>
                  </label>
                </div>
              </>
            ) : (
              <div>
                <label className="block text-[#94A3B8] mb-1">
                  HTTP 경로 슬러그 (/mock/agency/...)
                </label>
                <input
                  type="text"
                  value={agencyDraft.slug}
                  onChange={(e) =>
                    setAgencyDraft({ ...agencyDraft, slug: e.target.value })
                  }
                  className="w-full bg-[#0F172A] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white focus:outline-none focus:border-[#38BDF8]"
                />
              </div>
            )}

            <div>
              <label className="block text-[#94A3B8] mb-1">
                연결 요청 전문 모델 (오프셋 자동완성)
              </label>
              <select
                value={agencyDraft.linkedRequestModelId || ''}
                onChange={(e) =>
                  setAgencyDraft({
                    ...agencyDraft,
                    linkedRequestModelId: e.target.value || undefined,
                  })
                }
                className="w-full bg-[#0F172A] border border-[#293548] rounded px-2.5 py-1.5 text-white focus:outline-none focus:border-[#38BDF8]"
              >
                <option value="">연결 안 함</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.code})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-[#293548]">
            <button
              type="button"
              onClick={() => void onDeleteAgency(agency.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#293548] text-xs text-[#F87171] hover:bg-[#7F1D1D]/20"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>이 기관 삭제</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAgencySettings(false)}
                className="px-3 py-1.5 rounded border border-[#293548] text-xs text-[#CBD5E1] hover:text-white"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => void triggerSaveAgency()}
                className="px-4 py-1.5 rounded bg-[#38BDF8] text-[#0B1120] text-xs font-semibold hover:bg-[#7DD3FC]"
              >
                기관 설정 적용
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Split Content: Priority Rule List (Left) + Rule Detail Editor (Right) */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Rule List Column */}
        <div className="w-80 shrink-0 border-r border-[#293548] bg-[#0F172A]/60 flex flex-col">
          <div className="px-4 py-3 border-b border-[#293548] flex items-center justify-between">
            <span className="text-xs font-semibold text-[#CBD5E1]">
              우선순위 응답 룰 ({agencyRules.length})
            </span>
            <button
              type="button"
              onClick={() => onCreateRule(agency.id)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#293548] bg-[#162032] text-xs text-[#E2E8F0] hover:border-[#38BDF8] whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>새 규칙</span>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#1E293B]">
            {agencyRules.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#94A3B8] space-y-3">
                <p>등록된 응답 룰이 없습니다.</p>
                <button
                  type="button"
                  onClick={() => onCreateRule(agency.id)}
                  className="px-3 py-1.5 rounded bg-[#38BDF8] text-[#0B1120] font-semibold"
                >
                  첫 응답 룰 추가
                </button>
              </div>
            ) : (
              agencyRules.map((rule, idx) => {
                const isSel = activeRule?.id === rule.id;
                return (
                  <div
                    key={rule.id}
                    onClick={() => onSelectRule(rule.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectRule(rule.id);
                      }
                    }}
                    className={`px-4 py-3 cursor-pointer transition-colors ${
                      isSel
                        ? 'bg-[#162032]'
                        : 'hover:bg-[#162032]/50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div
                          className={`text-xs font-semibold truncate ${
                            rule.enabled ? 'text-white' : 'text-[#64748B] line-through'
                          }`}
                        >
                          {rule.name}
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-[#94A3B8]">
                          <span>순위 {idx + 1}</span>
                          <span aria-hidden="true">·</span>
                          <span>조건 {rule.conditions.length}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              rule.chaos.mode !== 'NORMAL'
                                ? 'text-[#FBBF24]'
                                : undefined
                            }
                          >
                            {rule.chaos.mode}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={(e) => {
                            e.stopPropagation();
                            void onReorderRule(rule.id, 'UP');
                          }}
                          className="p-1 rounded text-[#94A3B8] hover:text-white disabled:opacity-25"
                          title="우선순위 올리기"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === agencyRules.length - 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            void onReorderRule(rule.id, 'DOWN');
                          }}
                          className="p-1 rounded text-[#94A3B8] hover:text-white disabled:opacity-25"
                          title="우선순위 내리기"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="mt-2 flex items-center justify-between text-[11px] font-mono tabular-nums text-[#64748B]">
                      <span>적중 {rule.hitCount}회</span>
                      <label
                        className="inline-flex items-center gap-1.5 cursor-pointer text-[#94A3B8]"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={(e) =>
                            void onSaveRule({
                              ...rule,
                              enabled: e.target.checked,
                            })
                          }
                        />
                        <span>{rule.enabled ? '활성' : '비활성'}</span>
                      </label>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Rule Detail Editor */}
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {ruleDraft ? (
            <>
              {/* Rule Editor Header */}
              <div className="shrink-0 px-6 py-4 border-b border-[#293548] bg-[#0B1120] flex flex-wrap items-center justify-between gap-4">
                <div className="flex-1 min-w-[260px] space-y-1.5">
                  <input
                    type="text"
                    value={ruleDraft.name}
                    onChange={(e) =>
                      setRuleDraft({ ...ruleDraft, name: e.target.value })
                    }
                    className="w-full bg-transparent text-base font-semibold text-white border-b border-transparent focus:border-[#38BDF8] focus:outline-none pb-0.5"
                    placeholder="규칙 이름"
                  />
                  <input
                    type="text"
                    value={ruleDraft.description}
                    onChange={(e) =>
                      setRuleDraft({
                        ...ruleDraft,
                        description: e.target.value,
                      })
                    }
                    className="w-full bg-transparent text-xs text-[#94A3B8] border-b border-transparent focus:border-[#38BDF8] focus:outline-none"
                    placeholder="이 규칙이 언제 동작하고 어떤 응답을 주는지 설명을 입력하세요."
                  />
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void onDeleteRule(ruleDraft.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#293548] text-xs text-[#F87171] hover:bg-[#7F1D1D]/20 whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>규칙 삭제</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void triggerSaveRule()}
                    className="px-4 py-1.5 rounded bg-[#38BDF8] text-[#0B1120] text-xs font-semibold hover:bg-[#7DD3FC] whitespace-nowrap"
                  >
                    규칙 저장 및 반영
                  </button>
                </div>
              </div>

              {/* Editor Section Sub-tabs */}
              <div className="shrink-0 px-6 border-b border-[#293548] bg-[#0F172A]/40 flex items-center gap-1">
                {(
                  [
                    { id: 'conditions', label: '01. 조건 매칭' },
                    { id: 'response', label: '02. 응답 조립 · 에코백' },
                    { id: 'stateful', label: '03. 상태 연계 (승인/취소)' },
                    { id: 'chaos', label: '04. 장애 · 지연 주입' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setEditorTab(t.id)}
                    className={`px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                      editorTab === t.id
                        ? 'border-[#38BDF8] text-white'
                        : 'border-transparent text-[#94A3B8] hover:text-[#E2E8F0]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* Editor Body */}
              <div className="flex-1 overflow-y-auto p-6 space-y-6">
                {editorTab === 'conditions' && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span className="text-xs font-semibold text-white">
                          요청 판별 조건
                        </span>
                        <select
                          value={ruleDraft.matchLogic}
                          onChange={(e) =>
                            setRuleDraft({
                              ...ruleDraft,
                              matchLogic: e.target.value as 'ALL' | 'ANY',
                            })
                          }
                          className="bg-[#162032] border border-[#293548] rounded px-2.5 py-1 text-xs text-white focus:outline-none focus:border-[#38BDF8]"
                        >
                          <option value="ALL">모든 조건 일치 (AND)</option>
                          <option value="ANY">하나 이상 일치 (OR)</option>
                        </select>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          const nextCond: RuleCondition = {
                            id: `cond_${Date.now()}`,
                            sourceType:
                              agency.protocol === 'HTTP'
                                ? 'JSON_PATH'
                                : 'OFFSET',
                            byteOffset: 0,
                            byteLength: 4,
                            jsonPath: '',
                            regexPattern: '',
                            operator: 'EQUALS',
                            expectedValue: '',
                          };
                          setRuleDraft({
                            ...ruleDraft,
                            conditions: [...ruleDraft.conditions, nextCond],
                          });
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#293548] bg-[#162032] text-xs text-[#E2E8F0] hover:border-[#38BDF8] whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>조건 추가</span>
                      </button>
                    </div>

                    {ruleDraft.conditions.length === 0 ? (
                      <div className="p-6 border border-[#293548] rounded-md bg-[#0F172A] text-xs text-[#94A3B8]">
                        조건이 없으면 이 순위에 도달한 모든 요청에 즉시
                        매칭됩니다.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {ruleDraft.conditions.map((cond, idx) => (
                          <div
                            key={cond.id}
                            className="p-4 border border-[#293548] rounded-md bg-[#0F172A] space-y-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-mono text-[#94A3B8]">
                                조건 #{idx + 1}
                              </span>

                              <div className="flex items-center gap-2">
                                {modelFieldOffsets.length > 0 &&
                                  cond.sourceType === 'OFFSET' && (
                                    <select
                                      defaultValue=""
                                      onChange={(e) => {
                                        const found = modelFieldOffsets.find(
                                          (f) => f.fieldId === e.target.value
                                        );
                                        if (!found) return;
                                        const next = [...ruleDraft.conditions];
                                        next[idx] = {
                                          ...cond,
                                          byteOffset: found.offset,
                                          byteLength: found.length,
                                        };
                                        setRuleDraft({
                                          ...ruleDraft,
                                          conditions: next,
                                        });
                                      }}
                                      className="bg-[#162032] border border-[#293548] rounded px-2 py-1 text-[11px] text-[#38BDF8]"
                                    >
                                      <option value="">
                                        모델 필드에서 오프셋 가져오기...
                                      </option>
                                      {modelFieldOffsets.map((f) => (
                                        <option
                                          key={`${f.fieldId}_${f.offset}`}
                                          value={f.fieldId}
                                        >
                                          {f.fieldId} ({f.label}: {f.offset}B,{' '}
                                          {f.length}B)
                                        </option>
                                      ))}
                                    </select>
                                  )}

                                <button
                                  type="button"
                                  onClick={() =>
                                    setRuleDraft({
                                      ...ruleDraft,
                                      conditions: ruleDraft.conditions.filter(
                                        (c) => c.id !== cond.id
                                      ),
                                    })
                                  }
                                  className="p-1 text-[#94A3B8] hover:text-[#F87171]"
                                  title="조건 삭제"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
                              <div>
                                <label className="block text-[#94A3B8] mb-1">
                                  추출 방식
                                </label>
                                <select
                                  value={cond.sourceType}
                                  onChange={(e) => {
                                    const next = [...ruleDraft.conditions];
                                    next[idx] = {
                                      ...cond,
                                      sourceType: e.target
                                        .value as ConditionSourceType,
                                    };
                                    setRuleDraft({
                                      ...ruleDraft,
                                      conditions: next,
                                    });
                                  }}
                                  className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 text-white"
                                >
                                  <option value="OFFSET">
                                    바이트 오프셋 (Flat)
                                  </option>
                                  <option value="JSON_PATH">
                                    JSON 경로 (a.b.c)
                                  </option>
                                  <option value="REGEX">정규표현식 추출</option>
                                  <option value="CONTAINS">전체 문자열</option>
                                </select>
                              </div>

                              {cond.sourceType === 'OFFSET' ? (
                                <div className="grid grid-cols-2 gap-2">
                                  <div>
                                    <label className="block text-[#94A3B8] mb-1">
                                      시작 (Byte)
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      value={cond.byteOffset}
                                      onChange={(e) => {
                                        const next = [...ruleDraft.conditions];
                                        next[idx] = {
                                          ...cond,
                                          byteOffset:
                                            parseInt(e.target.value, 10) || 0,
                                        };
                                        setRuleDraft({
                                          ...ruleDraft,
                                          conditions: next,
                                        });
                                      }}
                                      className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[#94A3B8] mb-1">
                                      길이 (Byte)
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      value={cond.byteLength}
                                      onChange={(e) => {
                                        const next = [...ruleDraft.conditions];
                                        next[idx] = {
                                          ...cond,
                                          byteLength:
                                            parseInt(e.target.value, 10) || 0,
                                        };
                                        setRuleDraft({
                                          ...ruleDraft,
                                          conditions: next,
                                        });
                                      }}
                                      className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white"
                                    />
                                  </div>
                                </div>
                              ) : cond.sourceType === 'JSON_PATH' ? (
                                <div>
                                  <label className="block text-[#94A3B8] mb-1">
                                    JSON Path
                                  </label>
                                  <input
                                    type="text"
                                    value={cond.jsonPath}
                                    onChange={(e) => {
                                      const next = [...ruleDraft.conditions];
                                      next[idx] = {
                                        ...cond,
                                        jsonPath: e.target.value,
                                      };
                                      setRuleDraft({
                                        ...ruleDraft,
                                        conditions: next,
                                      });
                                    }}
                                    placeholder="header.msgType"
                                    className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white"
                                  />
                                </div>
                              ) : cond.sourceType === 'REGEX' ? (
                                <div>
                                  <label className="block text-[#94A3B8] mb-1">
                                    정규식 (캡처그룹 1)
                                  </label>
                                  <input
                                    type="text"
                                    value={cond.regexPattern}
                                    onChange={(e) => {
                                      const next = [...ruleDraft.conditions];
                                      next[idx] = {
                                        ...cond,
                                        regexPattern: e.target.value,
                                      };
                                      setRuleDraft({
                                        ...ruleDraft,
                                        conditions: next,
                                      });
                                    }}
                                    placeholder="TR_CD=([A-Z0-9]+)"
                                    className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white"
                                  />
                                </div>
                              ) : (
                                <div className="flex items-end pb-1.5 text-[#94A3B8]">
                                  전문 전체 텍스트 검사
                                </div>
                              )}

                              <div>
                                <label className="block text-[#94A3B8] mb-1">
                                  비교 연산자
                                </label>
                                <select
                                  value={cond.operator}
                                  onChange={(e) => {
                                    const next = [...ruleDraft.conditions];
                                    next[idx] = {
                                      ...cond,
                                      operator: e.target
                                        .value as ConditionOperator,
                                    };
                                    setRuleDraft({
                                      ...ruleDraft,
                                      conditions: next,
                                    });
                                  }}
                                  className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 text-white"
                                >
                                  <option value="EQUALS">일치 (==)</option>
                                  <option value="NOT_EQUALS">불일치 (!=)</option>
                                  <option value="STARTS_WITH">
                                    접두사 일치
                                  </option>
                                  <option value="CONTAINS">포함</option>
                                  <option value="REGEX">정규식 일치</option>
                                  <option value="GTE_NUM">숫자 이상 (&gt;=)</option>
                                  <option value="LTE_NUM">숫자 이하 (&lt;=)</option>
                                  <option value="ALWAYS">항상 참 (Fallback)</option>
                                </select>
                              </div>

                              <div>
                                <label className="block text-[#94A3B8] mb-1">
                                  기대 비교 값
                                </label>
                                <input
                                  type="text"
                                  disabled={cond.operator === 'ALWAYS'}
                                  value={cond.expectedValue}
                                  onChange={(e) => {
                                    const next = [...ruleDraft.conditions];
                                    next[idx] = {
                                      ...cond,
                                      expectedValue: e.target.value,
                                    };
                                    setRuleDraft({
                                      ...ruleDraft,
                                      conditions: next,
                                    });
                                  }}
                                  className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white disabled:opacity-40"
                                />
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {editorTab === 'response' && (
                  <div className="space-y-6">
                    {/* Response Template */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="text-xs font-semibold text-white">
                          응답 전문 템플릿
                        </label>
                        <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-[#94A3B8]">
                          <span>
                            템플릿 길이 {templateByteLength}B ({agency.encoding.toUpperCase()})
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#38BDF8]">
                            지원 토큰: {'{{GUID}}'}, {'{{SEQ:6}}'}, {'{{RAND_NUM:8}}'},{' '}
                            {'{{DATE}}'}, {'{{ECHO:시작:길이}}'}
                          </span>
                        </div>
                      </div>
                      <textarea
                        rows={5}
                        value={ruleDraft.responseTemplate}
                        onChange={(e) =>
                          setRuleDraft({
                            ...ruleDraft,
                            responseTemplate: e.target.value,
                          })
                        }
                        className="w-full bg-[#0F172A] border border-[#293548] rounded-md p-3 font-mono text-xs text-white focus:outline-none focus:border-[#38BDF8]"
                      />
                    </div>

                    {/* Echo Mappings */}
                    <div className="space-y-3 pt-4 border-t border-[#293548]">
                      <div className="flex items-center justify-between">
                        <div>
                          <h4 className="text-xs font-semibold text-white">
                            요청 값 에코백 복사 (Echo Mappings)
                          </h4>
                          <p className="text-[11px] text-[#94A3B8]">
                            요청 전문의 GUID·추적번호·성명을 응답의 특정 오프셋이나{' '}
                            {'{{TOKEN}}'}으로 자동 복사합니다.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const next: EchoMapping = {
                              id: `em_${Date.now()}`,
                              label: '추적키 복사',
                              reqSourceType:
                                agency.protocol === 'HTTP'
                                  ? 'JSON_PATH'
                                  : 'OFFSET',
                              reqByteOffset: 0,
                              reqByteLength: 12,
                              reqJsonPath: 'header.guid',
                              resTargetMode:
                                agency.protocol === 'HTTP' ? 'TOKEN' : 'OFFSET',
                              resByteOffset: 0,
                              resByteLength: 12,
                              resTokenName: 'REQ_GUID',
                              padChar: ' ',
                            };
                            setRuleDraft({
                              ...ruleDraft,
                              echoMappings: [...ruleDraft.echoMappings, next],
                            });
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#293548] bg-[#162032] text-xs text-[#E2E8F0] hover:border-[#38BDF8] whitespace-nowrap"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>에코 매핑 추가</span>
                        </button>
                      </div>

                      {ruleDraft.echoMappings.map((em, idx) => (
                        <div
                          key={em.id}
                          className="p-3 border border-[#293548] rounded-md bg-[#0F172A] grid grid-cols-1 md:grid-cols-6 gap-2.5 text-xs items-end"
                        >
                          <div>
                            <label className="block text-[#94A3B8] mb-1">
                              설명
                            </label>
                            <input
                              type="text"
                              value={em.label}
                              onChange={(e) => {
                                const next = [...ruleDraft.echoMappings];
                                next[idx] = { ...em, label: e.target.value };
                                setRuleDraft({
                                  ...ruleDraft,
                                  echoMappings: next,
                                });
                              }}
                              className="w-full bg-[#162032] border border-[#293548] rounded px-2 py-1 text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[#94A3B8] mb-1">
                              요청 추출
                            </label>
                            <select
                              value={em.reqSourceType}
                              onChange={(e) => {
                                const next = [...ruleDraft.echoMappings];
                                next[idx] = {
                                  ...em,
                                  reqSourceType: e.target.value as
                                    | 'OFFSET'
                                    | 'JSON_PATH',
                                };
                                setRuleDraft({
                                  ...ruleDraft,
                                  echoMappings: next,
                                });
                              }}
                              className="w-full bg-[#162032] border border-[#293548] rounded px-2 py-1 text-white"
                            >
                              <option value="OFFSET">바이트 오프셋</option>
                              <option value="JSON_PATH">JSON Path</option>
                            </select>
                          </div>

                          {em.reqSourceType === 'OFFSET' ? (
                            <div className="grid grid-cols-2 gap-1.5">
                              <div>
                                <label className="block text-[#94A3B8] mb-1">
                                  요청 시작
                                </label>
                                <input
                                  type="number"
                                  value={em.reqByteOffset}
                                  onChange={(e) => {
                                    const next = [...ruleDraft.echoMappings];
                                    next[idx] = {
                                      ...em,
                                      reqByteOffset:
                                        parseInt(e.target.value, 10) || 0,
                                    };
                                    setRuleDraft({
                                      ...ruleDraft,
                                      echoMappings: next,
                                    });
                                  }}
                                  className="w-full bg-[#162032] border border-[#293548] rounded px-2 py-1 font-mono text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[#94A3B8] mb-1">
                                  요청 길이
                                </label>
                                <input
                                  type="number"
                                  value={em.reqByteLength}
                                  onChange={(e) => {
                                    const next = [...ruleDraft.echoMappings];
                                    next[idx] = {
                                      ...em,
                                      reqByteLength:
                                        parseInt(e.target.value, 10) || 0,
                                    };
                                    setRuleDraft({
                                      ...ruleDraft,
                                      echoMappings: next,
                                    });
                                  }}
                                  className="w-full bg-[#162032] border border-[#293548] rounded px-2 py-1 font-mono text-white"
                                />
                              </div>
                            </div>
                          ) : (
                            <div>
                              <label className="block text-[#94A3B8] mb-1">
                                요청 JSON Path
                              </label>
                              <input
                                type="text"
                                value={em.reqJsonPath}
                                onChange={(e) => {
                                  const next = [...ruleDraft.echoMappings];
                                  next[idx] = {
                                    ...em,
                                    reqJsonPath: e.target.value,
                                  };
                                  setRuleDraft({
                                    ...ruleDraft,
                                    echoMappings: next,
                                  });
                                }}
                                className="w-full bg-[#162032] border border-[#293548] rounded px-2 py-1 font-mono text-white"
                              />
                            </div>
                          )}

                          <div>
                            <label className="block text-[#94A3B8] mb-1">
                              응답 삽입 방식
                            </label>
                            <select
                              value={em.resTargetMode}
                              onChange={(e) => {
                                const next = [...ruleDraft.echoMappings];
                                next[idx] = {
                                  ...em,
                                  resTargetMode: e.target.value as
                                    | 'OFFSET'
                                    | 'TOKEN',
                                };
                                setRuleDraft({
                                  ...ruleDraft,
                                  echoMappings: next,
                                });
                              }}
                              className="w-full bg-[#162032] border border-[#293548] rounded px-2 py-1 text-white"
                            >
                              <option value="OFFSET">응답 바이트 오프셋</option>
                              <option value="TOKEN">템플릿 토큰 치환</option>
                            </select>
                          </div>

                          {em.resTargetMode === 'OFFSET' ? (
                            <div className="grid grid-cols-2 gap-1.5">
                              <div>
                                <label className="block text-[#94A3B8] mb-1">
                                  응답 시작
                                </label>
                                <input
                                  type="number"
                                  value={em.resByteOffset}
                                  onChange={(e) => {
                                    const next = [...ruleDraft.echoMappings];
                                    next[idx] = {
                                      ...em,
                                      resByteOffset:
                                        parseInt(e.target.value, 10) || 0,
                                    };
                                    setRuleDraft({
                                      ...ruleDraft,
                                      echoMappings: next,
                                    });
                                  }}
                                  className="w-full bg-[#162032] border border-[#293548] rounded px-2 py-1 font-mono text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[#94A3B8] mb-1">
                                  응답 길이
                                </label>
                                <input
                                  type="number"
                                  value={em.resByteLength}
                                  onChange={(e) => {
                                    const next = [...ruleDraft.echoMappings];
                                    next[idx] = {
                                      ...em,
                                      resByteLength:
                                        parseInt(e.target.value, 10) || 0,
                                    };
                                    setRuleDraft({
                                      ...ruleDraft,
                                      echoMappings: next,
                                    });
                                  }}
                                  className="w-full bg-[#162032] border border-[#293548] rounded px-2 py-1 font-mono text-white"
                                />
                              </div>
                            </div>
                          ) : (
                            <div>
                              <label className="block text-[#94A3B8] mb-1">
                                치환 토큰명
                              </label>
                              <input
                                type="text"
                                value={em.resTokenName}
                                onChange={(e) => {
                                  const next = [...ruleDraft.echoMappings];
                                  next[idx] = {
                                    ...em,
                                    resTokenName: e.target.value,
                                  };
                                  setRuleDraft({
                                    ...ruleDraft,
                                    echoMappings: next,
                                  });
                                }}
                                placeholder="REQ_GUID"
                                className="w-full bg-[#162032] border border-[#293548] rounded px-2 py-1 font-mono text-white"
                              />
                            </div>
                          )}

                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() =>
                                setRuleDraft({
                                  ...ruleDraft,
                                  echoMappings: ruleDraft.echoMappings.filter(
                                    (x) => x.id !== em.id
                                  ),
                                })
                              }
                              className="p-1.5 text-[#94A3B8] hover:text-[#F87171]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Field Overrides + TOT_LEN */}
                    <div className="space-y-3 pt-4 border-t border-[#293548]">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-semibold text-white">
                          고정 필드 오프셋 덮어쓰기 &amp; TOT_LEN 자동 계산
                        </h4>
                        <button
                          type="button"
                          onClick={() => {
                            const next: FieldOverride = {
                              id: `ov_${Date.now()}`,
                              label: '응답코드',
                              byteOffset: 24,
                              byteLength: 2,
                              valuePattern: '00',
                              padChar: ' ',
                            };
                            setRuleDraft({
                              ...ruleDraft,
                              fieldOverrides: [...ruleDraft.fieldOverrides, next],
                            });
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#293548] bg-[#162032] text-xs text-[#E2E8F0] hover:border-[#38BDF8]"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>오프셋 덮어쓰기 추가</span>
                        </button>
                      </div>

                      {ruleDraft.fieldOverrides.map((ov, idx) => (
                        <div
                          key={ov.id}
                          className="p-3 border border-[#293548] rounded-md bg-[#0F172A] grid grid-cols-1 md:grid-cols-6 gap-2.5 text-xs items-end"
                        >
                          <div>
                            <label className="block text-[#94A3B8] mb-1">
                              필드명
                            </label>
                            <input
                              type="text"
                              value={ov.label}
                              onChange={(e) => {
                                const next = [...ruleDraft.fieldOverrides];
                                next[idx] = { ...ov, label: e.target.value };
                                setRuleDraft({
                                  ...ruleDraft,
                                  fieldOverrides: next,
                                });
                              }}
                              className="w-full bg-[#162032] border border-[#293548] rounded px-2 py-1 text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[#94A3B8] mb-1">
                              시작 Byte
                            </label>
                            <input
                              type="number"
                              value={ov.byteOffset}
                              onChange={(e) => {
                                const next = [...ruleDraft.fieldOverrides];
                                next[idx] = {
                                  ...ov,
                                  byteOffset: parseInt(e.target.value, 10) || 0,
                                };
                                setRuleDraft({
                                  ...ruleDraft,
                                  fieldOverrides: next,
                                });
                              }}
                              className="w-full bg-[#162032] border border-[#293548] rounded px-2 py-1 font-mono text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[#94A3B8] mb-1">
                              길이 Byte
                            </label>
                            <input
                              type="number"
                              value={ov.byteLength}
                              onChange={(e) => {
                                const next = [...ruleDraft.fieldOverrides];
                                next[idx] = {
                                  ...ov,
                                  byteLength: parseInt(e.target.value, 10) || 0,
                                };
                                setRuleDraft({
                                  ...ruleDraft,
                                  fieldOverrides: next,
                                });
                              }}
                              className="w-full bg-[#162032] border border-[#293548] rounded px-2 py-1 font-mono text-white"
                            />
                          </div>
                          <div className="md:col-span-2">
                            <label className="block text-[#94A3B8] mb-1">
                              값 패턴 (토큰 가능)
                            </label>
                            <input
                              type="text"
                              value={ov.valuePattern}
                              onChange={(e) => {
                                const next = [...ruleDraft.fieldOverrides];
                                next[idx] = {
                                  ...ov,
                                  valuePattern: e.target.value,
                                };
                                setRuleDraft({
                                  ...ruleDraft,
                                  fieldOverrides: next,
                                });
                              }}
                              className="w-full bg-[#162032] border border-[#293548] rounded px-2 py-1 font-mono text-white"
                            />
                          </div>
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() =>
                                setRuleDraft({
                                  ...ruleDraft,
                                  fieldOverrides:
                                    ruleDraft.fieldOverrides.filter(
                                      (x) => x.id !== ov.id
                                    ),
                                })
                              }
                              className="p-1.5 text-[#94A3B8] hover:text-[#F87171]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}

                      <div className="p-3 border border-[#293548] rounded-md bg-[#0F172A] flex flex-wrap items-center gap-4 text-xs">
                        <label className="inline-flex items-center gap-2 text-white cursor-pointer">
                          <input
                            type="checkbox"
                            checked={ruleDraft.totLenConfig.enabled}
                            onChange={(e) =>
                              setRuleDraft({
                                ...ruleDraft,
                                totLenConfig: {
                                  ...ruleDraft.totLenConfig,
                                  enabled: e.target.checked,
                                },
                              })
                            }
                          />
                          <span>응답 본문 TOT_LEN 자동 계산</span>
                        </label>
                        {ruleDraft.totLenConfig.enabled && (
                          <>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[#94A3B8]">오프셋</span>
                              <input
                                type="number"
                                value={ruleDraft.totLenConfig.byteOffset}
                                onChange={(e) =>
                                  setRuleDraft({
                                    ...ruleDraft,
                                    totLenConfig: {
                                      ...ruleDraft.totLenConfig,
                                      byteOffset:
                                        parseInt(e.target.value, 10) || 0,
                                    },
                                  })
                                }
                                className="w-16 bg-[#162032] border border-[#293548] rounded px-2 py-1 font-mono text-white"
                              />
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[#94A3B8]">길이</span>
                              <input
                                type="number"
                                value={ruleDraft.totLenConfig.byteLength}
                                onChange={(e) =>
                                  setRuleDraft({
                                    ...ruleDraft,
                                    totLenConfig: {
                                      ...ruleDraft.totLenConfig,
                                      byteLength:
                                        parseInt(e.target.value, 10) || 4,
                                    },
                                  })
                                }
                                className="w-16 bg-[#162032] border border-[#293548] rounded px-2 py-1 font-mono text-white"
                              />
                            </div>
                            <label className="inline-flex items-center gap-1.5 text-[#CBD5E1] cursor-pointer">
                              <input
                                type="checkbox"
                                checked={
                                  ruleDraft.totLenConfig.includeFramingHeader
                                }
                                onChange={(e) =>
                                  setRuleDraft({
                                    ...ruleDraft,
                                    totLenConfig: {
                                      ...ruleDraft.totLenConfig,
                                      includeFramingHeader: e.target.checked,
                                    },
                                  })
                                }
                              />
                              <span>TCP 헤더 길이 포함</span>
                            </label>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {editorTab === 'stateful' && (
                  <div className="space-y-5 max-w-3xl">
                    <div className="p-4 border border-[#293548] rounded-md bg-[#0F172A] space-y-4 text-xs">
                      <h4 className="font-semibold text-white">
                        1. 호출 횟수 기반 분기 (재시도 · N회차 장애 시뮬레이션)
                      </h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-[#94A3B8] mb-1">
                            호출 회차 트리거
                          </label>
                          <select
                            value={ruleDraft.stateful.callTriggerMode}
                            onChange={(e) =>
                              setRuleDraft({
                                ...ruleDraft,
                                stateful: {
                                  ...ruleDraft.stateful,
                                  callTriggerMode: e.target.value as
                                    | 'ANY'
                                    | 'ONLY_NTH'
                                    | 'EVERY_N',
                                },
                              })
                            }
                            className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 text-white"
                          >
                            <option value="ANY">모든 호출에 매칭</option>
                            <option value="ONLY_NTH">
                              N번째 호출에서만 매칭 (1회 타임아웃 등)
                            </option>
                            <option value="EVERY_N">
                              N회마다 주기적 매칭 (3회마다 오류 등)
                            </option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[#94A3B8] mb-1">
                            기준 회차 (N)
                          </label>
                          <input
                            type="number"
                            min={1}
                            disabled={
                              ruleDraft.stateful.callTriggerMode === 'ANY'
                            }
                            value={ruleDraft.stateful.nthCall}
                            onChange={(e) =>
                              setRuleDraft({
                                ...ruleDraft,
                                stateful: {
                                  ...ruleDraft.stateful,
                                  nthCall: Math.max(
                                    1,
                                    parseInt(e.target.value, 10) || 1
                                  ),
                                },
                              })
                            }
                            className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white disabled:opacity-40"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="p-4 border border-[#293548] rounded-md bg-[#0F172A] space-y-4 text-xs">
                      <h4 className="font-semibold text-white">
                        2. 메모리 상태 저장소 연계 (승인 → 망취소 · 중복거래 검증)
                      </h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-[#94A3B8] mb-1">
                            사전 상태 검증 조건
                          </label>
                          <select
                            value={ruleDraft.stateful.stateRequirement}
                            onChange={(e) =>
                              setRuleDraft({
                                ...ruleDraft,
                                stateful: {
                                  ...ruleDraft.stateful,
                                  stateRequirement: e.target.value as
                                    | 'NONE'
                                    | 'REQUIRE_ACTIVE_KEY'
                                    | 'REJECT_IF_DUPLICATE',
                                },
                              })
                            }
                            className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 text-white"
                          >
                            <option value="NONE">상태 검증 안 함</option>
                            <option value="REQUIRE_ACTIVE_KEY">
                              원거래(ACTIVE)가 메모리에 존재할 때만 매칭
                            </option>
                            <option value="REJECT_IF_DUPLICATE">
                              TTL 내 동일 키 중복 유입 시 매칭 (중복 차단)
                            </option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-[#94A3B8] mb-1">
                            응답 후 상태 저장소 변경
                          </label>
                          <select
                            value={ruleDraft.stateful.stateAction}
                            onChange={(e) =>
                              setRuleDraft({
                                ...ruleDraft,
                                stateful: {
                                  ...ruleDraft.stateful,
                                  stateAction: e.target.value as
                                    | 'NONE'
                                    | 'SAVE_KEY'
                                    | 'MARK_CANCELLED',
                                },
                              })
                            }
                            className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 text-white"
                          >
                            <option value="NONE">변경 안 함</option>
                            <option value="SAVE_KEY">
                              거래 키를 ACTIVE 상태로 저장
                            </option>
                            <option value="MARK_CANCELLED">
                              기존 원거래를 CANCELLED로 전환
                            </option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-[#94A3B8] mb-1">
                            거래 추적 키 추출 방식
                          </label>
                          <select
                            value={ruleDraft.stateful.keySourceType}
                            onChange={(e) =>
                              setRuleDraft({
                                ...ruleDraft,
                                stateful: {
                                  ...ruleDraft.stateful,
                                  keySourceType: e.target.value as
                                    | 'OFFSET'
                                    | 'JSON_PATH',
                                },
                              })
                            }
                            className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 text-white"
                          >
                            <option value="OFFSET">바이트 오프셋</option>
                            <option value="JSON_PATH">JSON Path</option>
                          </select>
                        </div>

                        {ruleDraft.stateful.keySourceType === 'OFFSET' ? (
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[#94A3B8] mb-1">
                                키 시작 (Byte)
                              </label>
                              <input
                                type="number"
                                value={ruleDraft.stateful.keyByteOffset}
                                onChange={(e) =>
                                  setRuleDraft({
                                    ...ruleDraft,
                                    stateful: {
                                      ...ruleDraft.stateful,
                                      keyByteOffset:
                                        parseInt(e.target.value, 10) || 0,
                                    },
                                  })
                                }
                                className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[#94A3B8] mb-1">
                                키 길이 (Byte)
                              </label>
                              <input
                                type="number"
                                value={ruleDraft.stateful.keyByteLength}
                                onChange={(e) =>
                                  setRuleDraft({
                                    ...ruleDraft,
                                    stateful: {
                                      ...ruleDraft.stateful,
                                      keyByteLength:
                                        parseInt(e.target.value, 10) || 0,
                                    },
                                  })
                                }
                                className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white"
                              />
                            </div>
                          </div>
                        ) : (
                          <div>
                            <label className="block text-[#94A3B8] mb-1">
                              키 JSON Path
                            </label>
                            <input
                              type="text"
                              value={ruleDraft.stateful.keyJsonPath}
                              onChange={(e) =>
                                setRuleDraft({
                                  ...ruleDraft,
                                  stateful: {
                                    ...ruleDraft.stateful,
                                    keyJsonPath: e.target.value,
                                  },
                                })
                              }
                              className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white"
                            />
                          </div>
                        )}

                        {ruleDraft.stateful.stateRequirement ===
                          'REJECT_IF_DUPLICATE' && (
                          <div>
                            <label className="block text-[#94A3B8] mb-1">
                              중복 판정 유지 시간 (초)
                            </label>
                            <input
                              type="number"
                              min={1}
                              value={ruleDraft.stateful.duplicateTtlSec}
                              onChange={(e) =>
                                setRuleDraft({
                                  ...ruleDraft,
                                  stateful: {
                                    ...ruleDraft.stateful,
                                    duplicateTtlSec:
                                      parseInt(e.target.value, 10) || 60,
                                  },
                                })
                              }
                              className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {editorTab === 'chaos' && (
                  <div className="space-y-5 max-w-3xl">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {CHAOS_MODE_LABELS.map((item) => {
                        const selected = ruleDraft.chaos.mode === item.value;
                        return (
                          <button
                            key={item.value}
                            type="button"
                            onClick={() =>
                              setRuleDraft({
                                ...ruleDraft,
                                chaos: { ...ruleDraft.chaos, mode: item.value },
                              })
                            }
                            className={`text-left p-3.5 rounded-md border transition-colors ${
                              selected
                                ? 'border-[#38BDF8] bg-[#162032]'
                                : 'border-[#293548] bg-[#0F172A] hover:border-[#3B4D6B]'
                            }`}
                          >
                            <div className="text-xs font-semibold text-white">
                              {item.label}
                            </div>
                            <p className="mt-1 text-[11px] text-[#94A3B8]">
                              {item.desc}
                            </p>
                          </button>
                        );
                      })}
                    </div>

                    <div className="p-4 border border-[#293548] rounded-md bg-[#0F172A] grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                      {(ruleDraft.chaos.mode === 'FIXED_DELAY' ||
                        ruleDraft.chaos.mode === 'RANDOM_JITTER') && (
                        <div>
                          <label className="block text-[#94A3B8] mb-1">
                            {ruleDraft.chaos.mode === 'RANDOM_JITTER'
                              ? '최소 지연 (ms)'
                              : '고정 지연 (ms)'}
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={30000}
                            value={ruleDraft.chaos.delayMs}
                            onChange={(e) =>
                              setRuleDraft({
                                ...ruleDraft,
                                chaos: {
                                  ...ruleDraft.chaos,
                                  delayMs: parseInt(e.target.value, 10) || 0,
                                },
                              })
                            }
                            className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white"
                          />
                        </div>
                      )}

                      {ruleDraft.chaos.mode === 'RANDOM_JITTER' && (
                        <div>
                          <label className="block text-[#94A3B8] mb-1">
                            최대 지연 (ms)
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={30000}
                            value={ruleDraft.chaos.jitterMaxMs}
                            onChange={(e) =>
                              setRuleDraft({
                                ...ruleDraft,
                                chaos: {
                                  ...ruleDraft.chaos,
                                  jitterMaxMs:
                                    parseInt(e.target.value, 10) || 0,
                                },
                              })
                            }
                            className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white"
                          />
                        </div>
                      )}

                      {ruleDraft.chaos.mode === 'TCP_FRAGMENT' && (
                        <>
                          <div>
                            <label className="block text-[#94A3B8] mb-1">
                              청크 분할 크기 (Byte)
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={4096}
                              value={ruleDraft.chaos.fragmentChunkBytes}
                              onChange={(e) =>
                                setRuleDraft({
                                  ...ruleDraft,
                                  chaos: {
                                    ...ruleDraft.chaos,
                                    fragmentChunkBytes:
                                      parseInt(e.target.value, 10) || 16,
                                  },
                                })
                              }
                              className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[#94A3B8] mb-1">
                              청크 간격 (ms)
                            </label>
                            <input
                              type="number"
                              min={5}
                              max={400}
                              value={ruleDraft.chaos.fragmentIntervalMs}
                              onChange={(e) =>
                                setRuleDraft({
                                  ...ruleDraft,
                                  chaos: {
                                    ...ruleDraft.chaos,
                                    fragmentIntervalMs:
                                      parseInt(e.target.value, 10) || 30,
                                  },
                                })
                              }
                              className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white"
                            />
                          </div>
                        </>
                      )}

                      {ruleDraft.chaos.mode === 'CORRUPT_HEADER' && (
                        <div>
                          <label className="block text-[#94A3B8] mb-1">
                            헤더 길이 오차 (Byte Delta)
                          </label>
                          <input
                            type="number"
                            value={ruleDraft.chaos.corruptLengthDelta}
                            onChange={(e) =>
                              setRuleDraft({
                                ...ruleDraft,
                                chaos: {
                                  ...ruleDraft.chaos,
                                  corruptLengthDelta:
                                    parseInt(e.target.value, 10) || 0,
                                },
                              })
                            }
                            className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white"
                          />
                        </div>
                      )}

                      {agency.protocol === 'HTTP' && (
                        <div>
                          <label className="block text-[#94A3B8] mb-1">
                            HTTP 상태 코드
                          </label>
                          <input
                            type="number"
                            min={100}
                            max={599}
                            value={ruleDraft.chaos.httpStatus}
                            onChange={(e) =>
                              setRuleDraft({
                                ...ruleDraft,
                                chaos: {
                                  ...ruleDraft.chaos,
                                  httpStatus:
                                    parseInt(e.target.value, 10) || 200,
                                },
                              })
                            }
                            className="w-full bg-[#162032] border border-[#293548] rounded px-2.5 py-1.5 font-mono text-white"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-xs text-[#94A3B8]">
              좌측에서 편집할 응답 규칙을 선택하세요.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
