import {
  Download,
  Play,
  Plus,
  RotateCcw,
  Square,
  Upload,
} from 'lucide-react';
import { useRef } from 'react';
import type { AgencyEndpoint } from '../types/mockStudio.ts';

interface AgencySidebarProps {
  agencies: AgencyEndpoint[];
  selectedAgencyId: string;
  onSelectAgency: (id: string) => void;
  onToggleRun: (agency: AgencyEndpoint) => void;
  onCreateAgency: () => void;
  onExportWorkspace: () => void;
  onImportWorkspace: (file: File) => void;
  onResetDefaults: () => void;
}

export function AgencySidebar({
  agencies,
  selectedAgencyId,
  onSelectAgency,
  onToggleRun,
  onCreateAgency,
  onExportWorkspace,
  onImportWorkspace,
  onResetDefaults,
}: AgencySidebarProps) {
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <aside className="w-[272px] shrink-0 border-r border-[#293548] bg-[#0F172A] flex flex-col justify-between overflow-hidden">
      <div className="flex flex-col min-h-0 flex-1">
        <div className="px-4 py-3 border-b border-[#293548] flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold text-[#CBD5E1] whitespace-nowrap">
            가상 대외기관 ({agencies.length})
          </h2>
          <button
            type="button"
            onClick={onCreateAgency}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#293548] bg-[#162032] text-xs font-medium text-[#E2E8F0] hover:border-[#38BDF8] hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>기관 추가</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#1E293B]">
          {agencies.map((ag) => {
            const isSelected = ag.id === selectedAgencyId;
            return (
              <div
                key={ag.id}
                onClick={() => onSelectAgency(ag.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectAgency(ag.id);
                  }
                }}
                className={`px-4 py-3 cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-[#162032] text-white'
                    : 'hover:bg-[#162032]/60 text-[#CBD5E1]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold truncate text-white">
                      {ag.name}
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-[#94A3B8] truncate">
                      <span>{ag.protocol}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {ag.protocol === 'TCP'
                          ? `:${ag.tcpPort} (${ag.tcpFraming})`
                          : `/mock/agency/${ag.slug}`}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleRun(ag);
                    }}
                    title={ag.running ? '수신 중지' : '수신 시작'}
                    className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap ${
                      ag.running
                        ? 'border-[#16A34A]/40 bg-[#16A34A]/15 text-[#4ADE80] hover:bg-[#16A34A]/25'
                        : 'border-[#293548] bg-[#0B1120] text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    {ag.running ? (
                      <>
                        <Square className="w-2.5 h-2.5 fill-current" />
                        <span>가동 중</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-2.5 h-2.5 fill-current" />
                        <span>중지</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="mt-2 flex items-center gap-2 text-[11px] font-mono tabular-nums text-[#64748B]">
                  <span>{ag.encoding.toUpperCase()}</span>
                  <span aria-hidden="true">·</span>
                  <span>수신 {ag.handledCount}건</span>
                  {ag.errorCount > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#F87171]">
                        예외 {ag.errorCount}
                      </span>
                    </>
                  )}
                </div>

                {ag.lastError && (
                  <p className="mt-1 text-[11px] text-[#F87171] truncate">
                    {ag.lastError}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="p-3 border-t border-[#293548] bg-[#0B1120]/50 space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onExportWorkspace}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-[#293548] bg-[#162032] text-xs text-[#CBD5E1] hover:text-white hover:border-[#38BDF8] transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>내보내기</span>
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-[#293548] bg-[#162032] text-xs text-[#CBD5E1] hover:text-white hover:border-[#38BDF8] transition-colors whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>가져오기</span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportWorkspace(f);
              e.target.value = '';
            }}
          />
        </div>
        <button
          type="button"
          onClick={onResetDefaults}
          className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-[#293548] text-xs text-[#94A3B8] hover:text-white hover:bg-[#162032] transition-colors whitespace-nowrap"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>기본 프리셋 복원</span>
        </button>
      </div>
    </aside>
  );
}
