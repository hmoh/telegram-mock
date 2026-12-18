import { Download, RotateCcw, Trash2, Upload } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { MessageModel } from '../types/telegram.ts';
import { resolveEffectiveFields } from '../utils/telegramParser.ts';
import { exportJsonDownload } from '../utils/mockStorage.ts';

interface ModelsViewProps {
  models: MessageModel[];
  onChangeModels: (next: MessageModel[]) => void;
  onResetModels: () => void;
}

interface FieldOffsetRow {
  seq: number;
  fieldId: string;
  label: string;
  section: string;
  type: string;
  length: number;
  byteStart: number;
  byteEnd: number;
  isGroupMarker: boolean;
}

export function ModelsView({
  models,
  onChangeModels,
  onResetModels,
}: ModelsViewProps) {
  const [selectedModelId, setSelectedModelId] = useState<string>(
    models[0]?.id || ''
  );
  const [importError, setImportError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const selectedModel = useMemo(
    () => models.find((m) => m.id === selectedModelId) || models[0],
    [models, selectedModelId]
  );

  const offsetRows = useMemo<FieldOffsetRow[]>(() => {
    if (!selectedModel) return [];
    const effective = resolveEffectiveFields(selectedModel, models);
    let cursor = 0;
    return effective.map((f, idx) => {
      const isGroupMarker = f.type === 'GROUP_START' || f.type === 'GROUP_END';
      const len = isGroupMarker ? 0 : Math.max(0, Number(f.length) || 0);
      const byteStart = cursor;
      const byteEnd = cursor + len;
      cursor = byteEnd;
      return {
        seq: idx + 1,
        fieldId: f.fieldId,
        label: f.label,
        section: f.section,
        type: f.type,
        length: len,
        byteStart,
        byteEnd,
        isGroupMarker,
      };
    });
  }, [selectedModel, models]);

  const handleImportJson = async (file: File) => {
    setImportError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed)
        ? (parsed as MessageModel[])
        : Array.isArray(parsed?.models)
          ? (parsed.models as MessageModel[])
          : [parsed as MessageModel];
      const valid = list.filter(
        (m) => m && typeof m.id === 'string' && Array.isArray(m.fields)
      );
      if (valid.length === 0) {
        setImportError('올바른 TelegramLens 전문 모델 JSON 형식이 아닙니다.');
        return;
      }
      const merged = [...models];
      for (const item of valid) {
        const idx = merged.findIndex((m) => m.id === item.id);
        if (idx >= 0) merged[idx] = item;
        else merged.push(item);
      }
      onChangeModels(merged);
      setSelectedModelId(valid[0].id);
    } catch {
      setImportError('JSON 파일을 읽는 중 구문 오류가 발생했습니다.');
    }
  };

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-[#0B1120]">
      <div className="w-72 shrink-0 border-r border-[#293548] bg-[#0F172A] flex flex-col">
        <div className="px-4 py-3 border-b border-[#293548] flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[#CBD5E1]">
            등록된 전문 모델 ({models.length})
          </h3>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#293548] bg-[#162032] text-[11px] text-[#E2E8F0] hover:border-[#38BDF8] whitespace-nowrap"
            >
              <Upload className="w-3 h-3" />
              <span>가져오기</span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportJson(f);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {importError && (
          <div className="px-4 py-2 bg-[#7F1D1D]/30 border-b border-[#F87171]/40 text-xs text-[#FCA5A5]">
            {importError}
          </div>
        )}

        <div className="flex-1 overflow-y-auto divide-y divide-[#1E293B]">
          {models.map((m) => {
            const active = selectedModel?.id === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setSelectedModelId(m.id)}
                className={`w-full text-left px-4 py-3 transition-colors ${
                  active ? 'bg-[#162032]' : 'hover:bg-[#162032]/60'
                }`}
              >
                <div className="text-sm font-medium text-white truncate">
                  {m.name}
                </div>
                <div className="mt-1 flex items-center gap-2 text-[11px] font-mono text-[#94A3B8]">
                  <span>{m.code}</span>
                  <span aria-hidden="true">·</span>
                  <span>{m.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>{m.fields.length}필드</span>
                </div>
              </button>
            );
          })}
        </div>

        <div className="p-3 border-t border-[#293548] flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              exportJsonDownload('telegram_mock_models.json', models)
            }
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-[#293548] bg-[#162032] text-xs text-[#CBD5E1] hover:text-white whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>모델 내보내기</span>
          </button>
          <button
            type="button"
            onClick={onResetModels}
            title="기본 모델 복원"
            className="px-2.5 py-1.5 rounded border border-[#293548] text-xs text-[#94A3B8] hover:text-white hover:bg-[#162032]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-5">
        {selectedModel ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#293548] pb-4">
              <div>
                <h2 className="text-lg font-semibold text-white">
                  {selectedModel.name}
                </h2>
                <div className="mt-1 flex items-center gap-2 text-xs font-mono text-[#94A3B8]">
                  <span>코드 {selectedModel.code}</span>
                  <span aria-hidden="true">·</span>
                  <span>분류 {selectedModel.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    기본 인코딩 {selectedModel.defaultEncoding.toUpperCase()}
                  </span>
                </div>
              </div>
              {models.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const remaining = models.filter(
                      (m) => m.id !== selectedModel.id
                    );
                    onChangeModels(remaining);
                    if (remaining[0]) setSelectedModelId(remaining[0].id);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#293548] text-xs text-[#F87171] hover:bg-[#7F1D1D]/20 transition-colors whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>모델 삭제</span>
                </button>
              )}
            </div>

            <p className="text-xs text-[#94A3B8]">
              규칙 스튜디오에서 조건이나 에코백 매핑을 작성할 때 아래의 계산된
              바이트 오프셋을 그대로 선택해 적용할 수 있습니다.
            </p>

            <div className="border border-[#293548] rounded-md overflow-hidden bg-[#0F172A]">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-[#162032] border-b border-[#293548] text-[11px] font-semibold text-[#94A3B8]">
                  <tr>
                    <th className="py-2.5 px-3 text-right w-12">#</th>
                    <th className="py-2.5 px-3 w-20">영역</th>
                    <th className="py-2.5 px-3 w-40">필드 ID</th>
                    <th className="py-2.5 px-3 w-40">필드명</th>
                    <th className="py-2.5 px-3 w-24">타입</th>
                    <th className="py-2.5 px-3 text-right w-24">시작 오프셋</th>
                    <th className="py-2.5 px-3 text-right w-24">끝 오프셋</th>
                    <th className="py-2.5 px-3 text-right w-20">길이</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E293B]">
                  {offsetRows.map((row) => (
                    <tr
                      key={`${row.seq}_${row.fieldId}`}
                      className={`h-9 ${
                        row.isGroupMarker
                          ? 'bg-[#162032]/50 text-[#94A3B8]'
                          : 'hover:bg-[#162032]/40'
                      }`}
                    >
                      <td className="px-3 text-right font-mono tabular-nums text-[#64748B]">
                        {row.seq}
                      </td>
                      <td className="px-3 font-mono text-[#94A3B8]">
                        {row.section}
                      </td>
                      <td className="px-3 font-mono text-white">
                        {row.fieldId}
                      </td>
                      <td className="px-3 text-[#CBD5E1]">{row.label}</td>
                      <td className="px-3 font-mono text-[#94A3B8]">
                        {row.type}
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums text-[#38BDF8]">
                        {row.isGroupMarker ? '-' : row.byteStart}
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums text-[#94A3B8]">
                        {row.isGroupMarker ? '-' : row.byteEnd}
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums text-[#E2E8F0]">
                        {row.isGroupMarker ? '-' : `${row.length}B`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="text-sm text-[#94A3B8]">
            등록된 전문 모델이 없습니다. TelegramLens JSON 모델을 가져오세요.
          </div>
        )}
      </div>
    </div>
  );
}
