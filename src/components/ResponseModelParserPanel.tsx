import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import { useMemo } from 'react';
import type { EncodingType, MessageModel } from '../types/telegram.ts';
import { parseFlatTelegram } from '../utils/telegramParser.ts';

interface ResponseModelParserPanelProps {
  rawResponse: string;
  encoding: EncodingType;
  modelId?: string;
  allModels: MessageModel[];
  onChangeModelId?: (id: string) => void;
}

export function ResponseModelParserPanel({
  rawResponse,
  encoding,
  modelId,
  allModels,
  onChangeModelId,
}: ResponseModelParserPanelProps) {
  const selectedModel = useMemo(
    () => allModels.find((m) => m.id === modelId),
    [allModels, modelId]
  );

  const summary = useMemo(() => {
    if (!selectedModel || !rawResponse) return null;
    return parseFlatTelegram(rawResponse, selectedModel, allModels, encoding, {
      stripNewlines: false,
    });
  }, [rawResponse, selectedModel, allModels, encoding]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <label className="text-xs text-[#94A3B8]">파싱 모델:</label>
          <select
            value={modelId || ''}
            onChange={(e) => onChangeModelId?.(e.target.value)}
            className="bg-[#162032] border border-[#293548] rounded px-2.5 py-1 text-xs text-white focus:outline-none focus:border-[#38BDF8]"
          >
            <option value="">모델 선택 안 함</option>
            {allModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.code})
              </option>
            ))}
          </select>
        </div>

        {summary && (
          <div className="flex items-center gap-2 text-xs font-mono tabular-nums">
            <span className="text-[#CBD5E1]">
              수신 {summary.totalActualBytes}B / 정의{' '}
              {summary.totalExpectedBytes}B
            </span>
            <span className="text-[#475569]">·</span>
            <span className="text-[#4ADE80]">정상 {summary.okCount}</span>
            {summary.errorCount + summary.warningCount > 0 && (
              <>
                <span className="text-[#475569]">·</span>
                <span className="text-[#F87171]">
                  오류 {summary.errorCount + summary.warningCount}
                </span>
              </>
            )}
          </div>
        )}
      </div>

      {!selectedModel ? (
        <div className="border border-[#293548] bg-[#162032]/50 rounded-md p-6 text-center text-xs text-[#94A3B8]">
          응답 전문 파싱에 사용할 메시지 모델을 선택하세요. (`전문 모델` 탭에서
          전문 모델 JSON 파일을 가져올 수 있습니다.)
        </div>
      ) : !rawResponse ? (
        <div className="border border-[#293548] bg-[#162032]/50 rounded-md p-6 text-center text-xs text-[#94A3B8]">
          파싱할 응답 전문 데이터가 아직 없습니다.
        </div>
      ) : summary ? (
        <div className="border border-[#293548] rounded-md overflow-x-auto bg-[#0F172A]">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-[#162032] border-b border-[#293548] text-[11px] font-semibold text-[#94A3B8]">
              <tr>
                <th className="py-2 px-3 text-right w-10">#</th>
                <th className="py-2 px-3 w-40">필드 ID</th>
                <th className="py-2 px-3 w-36">필드명</th>
                <th className="py-2 px-3 text-right w-24">오프셋</th>
                <th className="py-2 px-3 text-right w-20">길이</th>
                <th className="py-2 px-3 min-w-[160px]">Raw 값</th>
                <th className="py-2 px-3 min-w-[140px]">변환 값</th>
                <th className="py-2 px-3 w-28">상태</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E293B]">
              {summary.results.map((r) => (
                <tr key={r.uid} className="h-9 hover:bg-[#162032]/60">
                  <td className="px-3 text-right font-mono tabular-nums text-[#64748B]">
                    {r.seq}
                  </td>
                  <td className="px-3 font-mono text-white whitespace-nowrap">
                    <span style={{ paddingLeft: `${r.depth * 12}px` }}>
                      {r.depth > 0 ? '└ ' : ''}
                      {r.fieldDef.fieldId}
                    </span>
                    {r.iterationIndex !== undefined && (
                      <span className="ml-1 text-[11px] text-[#38BDF8]">
                        #{r.iterationIndex}
                      </span>
                    )}
                  </td>
                  <td className="px-3 text-[#CBD5E1] truncate max-w-[150px]">
                    {r.fieldDef.label}
                  </td>
                  <td className="px-3 text-right font-mono tabular-nums text-[#94A3B8]">
                    {r.byteStart}~{r.byteEnd}
                  </td>
                  <td className="px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                    {r.actualByteLength}/{r.expectedLength}B
                  </td>
                  <td className="px-3 font-mono text-[#E2E8F0] whitespace-pre max-w-[200px] truncate">
                    {r.rawSlice.replace(/ /g, '·')}
                  </td>
                  <td className="px-3 font-mono text-[#38BDF8] truncate max-w-[160px]">
                    {r.formattedValue}
                  </td>
                  <td className="px-3 whitespace-nowrap">
                    {r.status === 'OK' ? (
                      <span className="inline-flex items-center gap-1 text-[#4ADE80]">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>정상</span>
                      </span>
                    ) : r.status === 'TYPE_ERROR' ? (
                      <span className="inline-flex items-center gap-1 text-[#FBBF24]">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>{r.statusMessage}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[#F87171]">
                        <XCircle className="w-3.5 h-3.5" />
                        <span>{r.statusMessage}</span>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
