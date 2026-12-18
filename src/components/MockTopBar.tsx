import { Send } from 'lucide-react';

export type MockNavTab = 'studio' | 'traffic' | 'state' | 'models';

interface MockTopBarProps {
  activeTab: MockNavTab;
  onSelectTab: (tab: MockNavTab) => void;
  onOpenProbe: () => void;
}

const NAV_ITEMS: { id: MockNavTab; label: string }[] = [
  { id: 'studio', label: '규칙 스튜디오' },
  { id: 'traffic', label: '실시간 관제' },
  { id: 'state', label: '상태 · 장애 실험' },
  { id: 'models', label: '전문 모델' },
];

export function MockTopBar({
  activeTab,
  onSelectTab,
  onOpenProbe,
}: MockTopBarProps) {
  return (
    <header className="h-14 shrink-0 border-b border-[#293548] bg-[#0F172A] px-6 flex items-center justify-between gap-8">
      <div className="shrink-0">
        <span className="text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0">
          TelegramMock
        </span>
      </div>

      <nav className="flex items-center gap-6 overflow-x-auto">
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`relative py-4 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:text-white ${
                isActive
                  ? 'text-white'
                  : 'text-[#94A3B8] hover:text-[#E2E8F0]'
              }`}
            >
              <span>{item.label}</span>
              {isActive && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#38BDF8]" />
              )}
            </button>
          );
        })}
      </nav>

      <div className="shrink-0">
        <button
          type="button"
          onClick={onOpenProbe}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#38BDF8] text-[#0B1120] text-xs font-semibold hover:bg-[#7DD3FC] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]"
        >
          <Send className="w-3.5 h-3.5" />
          <span>테스트 발송</span>
        </button>
      </div>
    </header>
  );
}
