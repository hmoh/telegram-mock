import { useCallback, useEffect, useMemo, useState } from 'react';
import { AgencySidebar } from './components/AgencySidebar.tsx';
import { MockTopBar, type MockNavTab } from './components/MockTopBar.tsx';
import { ModelsView } from './components/ModelsView.tsx';
import { ProbeClientModal } from './components/ProbeClientModal.tsx';
import { RuleStudioView } from './components/RuleStudioView.tsx';
import { StateAndChaosView } from './components/StateAndChaosView.tsx';
import { TrafficMonitorView } from './components/TrafficMonitorView.tsx';
import { SAMPLE_AGENCIES, SAMPLE_RULES } from './data/sampleAgencies.ts';
import { SAMPLE_MODELS } from './data/sampleModels.ts';
import type {
  AgencyEndpoint,
  MockRule,
  ProbeRequest,
  ProbeResult,
  SimulatorSnapshot,
  StatefulRecord,
  TrafficLogEntry,
} from './types/mockStudio.ts';
import type { MessageModel } from './types/telegram.ts';
import {
  exportJsonDownload,
  loadStoredAgencies,
  loadStoredModels,
  loadStoredRules,
  saveStoredAgencies,
  saveStoredModels,
  saveStoredRules,
} from './utils/mockStorage.ts';

export function App() {
  const [activeTab, setActiveTab] = useState<MockNavTab>('studio');
  const [agencies, setAgencies] = useState<AgencyEndpoint[]>(() =>
    loadStoredAgencies()
  );
  const [rules, setRules] = useState<MockRule[]>(() => loadStoredRules());
  const [states, setStates] = useState<StatefulRecord[]>([]);
  const [trafficLogs, setTrafficLogs] = useState<TrafficLogEntry[]>([]);
  const [models, setModels] = useState<MessageModel[]>(() =>
    loadStoredModels()
  );

  const [selectedAgencyId, setSelectedAgencyId] = useState<string>(
    () => loadStoredAgencies()[0]?.id || ''
  );
  const [selectedRuleId, setSelectedRuleId] = useState<string>('');

  const [probeOpen, setProbeOpen] = useState(false);
  const [probeInitAgencyId, setProbeInitAgencyId] = useState<
    string | undefined
  >(undefined);
  const [probeInitPayload, setProbeInitPayload] = useState<string | undefined>(
    undefined
  );

  // Sync localStorage workspace config to backend simulator engine on mount, then subscribe to SSE
  useEffect(() => {
    let active = true;
    const initSync = async () => {
      try {
        const res = await fetch('/api/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            agencies: loadStoredAgencies(),
            rules: loadStoredRules(),
          }),
        });
        if (res.ok && active) {
          const snap = (await res.json()) as SimulatorSnapshot;
          setAgencies(snap.agencies);
          setRules(snap.rules);
          setStates(snap.states);
          setTrafficLogs(snap.trafficLogs);
        }
      } catch {
        // ignore initial sync failure
      }
    };
    void initSync();

    const es = new EventSource('/api/events');

    es.addEventListener('sim:snapshot', (e) => {
      if (!active) return;
      const snap = JSON.parse((e as MessageEvent).data) as SimulatorSnapshot;
      setAgencies(snap.agencies);
      setRules(snap.rules);
      setStates(snap.states);
      setTrafficLogs(snap.trafficLogs);
    });

    es.addEventListener('agencies:updated', (e) => {
      if (!active) return;
      const next = JSON.parse((e as MessageEvent).data) as AgencyEndpoint[];
      setAgencies(next);
      saveStoredAgencies(next);
    });

    es.addEventListener('rules:updated', (e) => {
      if (!active) return;
      const next = JSON.parse((e as MessageEvent).data) as MockRule[];
      setRules(next);
      saveStoredRules(next);
    });

    es.addEventListener('state:updated', (e) => {
      if (!active) return;
      const next = JSON.parse((e as MessageEvent).data) as StatefulRecord[];
      setStates(next);
    });

    es.addEventListener('traffic:logged', (e) => {
      if (!active) return;
      const entry = JSON.parse((e as MessageEvent).data) as TrafficLogEntry;
      setTrafficLogs((prev) => [entry, ...prev].slice(0, 250));
    });

    es.addEventListener('traffic:cleared', () => {
      if (!active) return;
      setTrafficLogs([]);
    });

    return () => {
      active = false;
      es.close();
    };
  }, []);

  const selectedAgency = useMemo(
    () => agencies.find((a) => a.id === selectedAgencyId) || agencies[0],
    [agencies, selectedAgencyId]
  );

  const handleToggleRun = useCallback(async (agency: AgencyEndpoint) => {
    const endpoint = agency.running
      ? `/api/agencies/${agency.id}/stop`
      : `/api/agencies/${agency.id}/start`;
    const res = await fetch(endpoint, { method: 'POST' });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setAgencies((prev) =>
        prev.map((a) =>
          a.id === agency.id
            ? { ...a, lastError: err.error || '상태 변경 실패' }
            : a
        )
      );
    }
  }, []);

  const handleSaveAgency = useCallback(async (updated: AgencyEndpoint) => {
    const res = await fetch('/api/agencies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updated),
    });
    if (res.ok) {
      const saved = (await res.json()) as AgencyEndpoint;
      setAgencies((prev) => {
        const exists = prev.some((a) => a.id === saved.id);
        const next = exists
          ? prev.map((a) => (a.id === saved.id ? saved : a))
          : [...prev, saved];
        saveStoredAgencies(next);
        return next;
      });
    }
  }, []);

  const handleCreateAgency = useCallback(async () => {
    const usedPorts = new Set(agencies.map((a) => a.tcpPort));
    let nextPort = 9205;
    while (usedPorts.has(nextPort)) nextPort++;
    const id = `ag_${Date.now()}`;
    const newAgency: AgencyEndpoint = {
      id,
      name: `신규 대외기관 (${nextPort})`,
      code: `AGENCY_${nextPort}`,
      slug: `agency-${nextPort}`,
      description: '사용자 정의 가상 대외기관 엔드포인트',
      protocol: 'TCP',
      tcpPort: nextPort,
      tcpFraming: 'LEN_4',
      includeFramingInLength: false,
      encoding: 'euc-kr',
      defaultCorrelationOffset: 8,
      defaultCorrelationLength: 12,
      defaultCorrelationJsonPath: 'header.guid',
      running: false,
      activeConnections: 0,
      handledCount: 0,
      errorCount: 0,
      sampleRequestPayload: '0036NEW 0200TR202612180100테스트요청  ',
      updatedAt: new Date().toISOString(),
    };
    await handleSaveAgency(newAgency);
    setSelectedAgencyId(id);
    setActiveTab('studio');
  }, [agencies, handleSaveAgency]);

  const handleDeleteAgency = useCallback(
    async (id: string) => {
      await fetch(`/api/agencies/${id}`, { method: 'DELETE' });
      const remaining = agencies.filter((a) => a.id !== id);
      setAgencies(remaining);
      saveStoredAgencies(remaining);
      const nextRules = rules.filter((r) => r.agencyId !== id);
      setRules(nextRules);
      saveStoredRules(nextRules);
      if (selectedAgencyId === id) {
        setSelectedAgencyId(remaining[0]?.id || '');
      }
    },
    [agencies, rules, selectedAgencyId]
  );

  const handleSaveRule = useCallback(async (updated: MockRule) => {
    const res = await fetch('/api/rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updated),
    });
    if (res.ok) {
      const saved = (await res.json()) as MockRule;
      setRules((prev) => {
        const exists = prev.some((r) => r.id === saved.id);
        const next = exists
          ? prev.map((r) => (r.id === saved.id ? saved : r))
          : [...prev, saved];
        saveStoredRules(next);
        return next;
      });
    }
  }, []);

  const handleCreateRule = useCallback(
    async (agencyId: string) => {
      const ag = agencies.find((a) => a.id === agencyId);
      const agRules = rules.filter((r) => r.agencyId === agencyId);
      const maxPrio = agRules.reduce(
        (max, r) => Math.max(max, r.priority),
        0
      );
      const newRule: MockRule = {
        id: `rule_${Date.now()}`,
        agencyId,
        name: `신규 응답 규칙 #${agRules.length + 1}`,
        description: '',
        enabled: true,
        priority: maxPrio + 1,
        matchLogic: 'ALL',
        conditions: [
          {
            id: `cond_${Date.now()}`,
            sourceType: ag?.protocol === 'HTTP' ? 'JSON_PATH' : 'OFFSET',
            byteOffset: 0,
            byteLength: 4,
            jsonPath: 'header.msgType',
            regexPattern: '',
            operator: 'ALWAYS',
            expectedValue: '',
          },
        ],
        stateful: {
          callTriggerMode: 'ANY',
          nthCall: 1,
          stateRequirement: 'NONE',
          stateAction: 'NONE',
          keySourceType: ag?.protocol === 'HTTP' ? 'JSON_PATH' : 'OFFSET',
          keyByteOffset: ag?.defaultCorrelationOffset ?? 0,
          keyByteLength: ag?.defaultCorrelationLength ?? 12,
          keyJsonPath: ag?.defaultCorrelationJsonPath ?? 'header.guid',
          duplicateTtlSec: 60,
        },
        responseTemplate:
          ag?.protocol === 'HTTP'
            ? JSON.stringify({ rspCode: '0000', guid: '{{GUID}}' }, null, 2)
            : '0032OK  0000정상처리완료        ',
        echoMappings: [],
        fieldOverrides: [],
        totLenConfig: {
          enabled: false,
          byteOffset: 0,
          byteLength: 4,
          includeFramingHeader: false,
        },
        chaos: {
          mode: 'NORMAL',
          delayMs: 0,
          jitterMaxMs: 0,
          fragmentChunkBytes: 16,
          fragmentIntervalMs: 30,
          corruptLengthDelta: 0,
          httpStatus: 200,
        },
        hitCount: 0,
      };
      await handleSaveRule(newRule);
      setSelectedRuleId(newRule.id);
    },
    [agencies, rules, handleSaveRule]
  );

  const handleDeleteRule = useCallback(async (ruleId: string) => {
    await fetch(`/api/rules/${ruleId}`, { method: 'DELETE' });
    setRules((prev) => {
      const next = prev.filter((r) => r.id !== ruleId);
      saveStoredRules(next);
      return next;
    });
  }, []);

  const handleReorderRule = useCallback(
    async (ruleId: string, dir: 'UP' | 'DOWN') => {
      const target = rules.find((r) => r.id === ruleId);
      if (!target) return;
      const list = rules
        .filter((r) => r.agencyId === target.agencyId)
        .sort((a, b) => a.priority - b.priority);
      const idx = list.findIndex((r) => r.id === ruleId);
      const swapIdx = dir === 'UP' ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= list.length) return;

      const updated = list.map((r, i) => {
        if (i === idx) return { ...list[swapIdx], priority: idx + 1 };
        if (i === swapIdx) return { ...list[idx], priority: swapIdx + 1 };
        return { ...r, priority: i + 1 };
      });

      const merged = rules.map(
        (r) => updated.find((u) => u.id === r.id) || r
      );
      setRules(merged);
      saveStoredRules(merged);
      await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rules: merged }),
      });
    },
    [rules]
  );

  const handleCreateRuleFromTraffic = useCallback(
    async (entry: TrafficLogEntry) => {
      const ag = agencies.find((a) => a.id === entry.agencyId);
      const agRules = rules.filter((r) => r.agencyId === entry.agencyId);
      const minPrio = agRules.reduce(
        (min, r) => Math.min(min, r.priority),
        10
      );

      const newRule: MockRule = {
        id: `rule_${Date.now()}`,
        agencyId: entry.agencyId,
        name: `실시간 캡처 규칙 (${entry.correlationKey || entry.agencyCode})`,
        description: `${entry.timestamp.slice(11, 19)} 수신 전문 기반 자동 생성`,
        enabled: true,
        priority: Math.max(0, minPrio - 1),
        matchLogic: 'ALL',
        conditions: [
          entry.correlationKey
            ? {
                id: `cond_${Date.now()}`,
                sourceType: 'CONTAINS',
                byteOffset: 0,
                byteLength: 0,
                jsonPath: '',
                regexPattern: '',
                operator: 'CONTAINS',
                expectedValue: entry.correlationKey,
              }
            : {
                id: `cond_${Date.now()}`,
                sourceType: 'OFFSET',
                byteOffset: 0,
                byteLength: 4,
                jsonPath: '',
                regexPattern: '',
                operator: 'ALWAYS',
                expectedValue: '',
              },
        ],
        stateful: {
          callTriggerMode: 'ANY',
          nthCall: 1,
          stateRequirement: 'NONE',
          stateAction: 'NONE',
          keySourceType: ag?.protocol === 'HTTP' ? 'JSON_PATH' : 'OFFSET',
          keyByteOffset: ag?.defaultCorrelationOffset ?? 0,
          keyByteLength: ag?.defaultCorrelationLength ?? 12,
          keyJsonPath: ag?.defaultCorrelationJsonPath ?? 'header.guid',
          duplicateTtlSec: 60,
        },
        responseTemplate: entry.responseRaw || entry.requestRaw,
        echoMappings: [],
        fieldOverrides: [],
        totLenConfig: {
          enabled: false,
          byteOffset: 0,
          byteLength: 4,
          includeFramingHeader: false,
        },
        chaos: {
          mode: 'NORMAL',
          delayMs: 0,
          jitterMaxMs: 0,
          fragmentChunkBytes: 16,
          fragmentIntervalMs: 30,
          corruptLengthDelta: 0,
          httpStatus: entry.httpStatus || 200,
        },
        hitCount: 0,
      };

      await handleSaveRule(newRule);
      setSelectedAgencyId(entry.agencyId);
      setSelectedRuleId(newRule.id);
      setActiveTab('studio');
    },
    [agencies, rules, handleSaveRule]
  );

  const handleImportWorkspace = useCallback(async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        agencies?: AgencyEndpoint[];
        rules?: MockRule[];
      };
      if (!Array.isArray(parsed.agencies) || !Array.isArray(parsed.rules)) {
        return;
      }
      saveStoredAgencies(parsed.agencies);
      saveStoredRules(parsed.rules);
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agencies: parsed.agencies,
          rules: parsed.rules,
        }),
      });
      if (res.ok) {
        const snap = (await res.json()) as SimulatorSnapshot;
        setAgencies(snap.agencies);
        setRules(snap.rules);
        if (snap.agencies[0]) setSelectedAgencyId(snap.agencies[0].id);
      }
    } catch {
      // ignore invalid import file
    }
  }, []);

  const handleResetDefaults = useCallback(async () => {
    const defAgencies = structuredClone(SAMPLE_AGENCIES);
    const defRules = structuredClone(SAMPLE_RULES);
    saveStoredAgencies(defAgencies);
    saveStoredRules(defRules);
    const res = await fetch('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agencies: defAgencies, rules: defRules }),
    });
    if (res.ok) {
      const snap = (await res.json()) as SimulatorSnapshot;
      setAgencies(snap.agencies);
      setRules(snap.rules);
      if (snap.agencies[0]) setSelectedAgencyId(snap.agencies[0].id);
    }
  }, []);

  const handleExecuteProbe = useCallback(
    async (req: ProbeRequest): Promise<ProbeResult> => {
      const res = await fetch('/api/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
      });
      return (await res.json()) as ProbeResult;
    },
    []
  );

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#0B1120] text-[#E2E8F0]">
      <MockTopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenProbe={() => {
          setProbeInitAgencyId(selectedAgency?.id);
          setProbeInitPayload(undefined);
          setProbeOpen(true);
        }}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {activeTab === 'studio' && (
          <AgencySidebar
            agencies={agencies}
            selectedAgencyId={selectedAgency?.id || ''}
            onSelectAgency={(id) => {
              setSelectedAgencyId(id);
              setSelectedRuleId('');
            }}
            onToggleRun={(ag) => void handleToggleRun(ag)}
            onCreateAgency={() => void handleCreateAgency()}
            onExportWorkspace={() =>
              exportJsonDownload('telegram_mock_workspace.json', {
                agencies,
                rules,
              })
            }
            onImportWorkspace={(f) => void handleImportWorkspace(f)}
            onResetDefaults={() => void handleResetDefaults()}
          />
        )}

        {activeTab === 'studio' && (
          <RuleStudioView
            agency={selectedAgency}
            rules={rules}
            models={models}
            selectedRuleId={selectedRuleId}
            onSelectRule={setSelectedRuleId}
            onSaveAgency={handleSaveAgency}
            onDeleteAgency={handleDeleteAgency}
            onToggleRun={handleToggleRun}
            onSaveRule={handleSaveRule}
            onDeleteRule={handleDeleteRule}
            onCreateRule={(agId) => void handleCreateRule(agId)}
            onReorderRule={handleReorderRule}
            onOpenProbeWithAgency={(ag) => {
              setProbeInitAgencyId(ag.id);
              setProbeInitPayload(undefined);
              setProbeOpen(true);
            }}
          />
        )}

        {activeTab === 'traffic' && (
          <TrafficMonitorView
            logs={trafficLogs}
            agencies={agencies}
            models={models}
            onClearLogs={async () => {
              await fetch('/api/traffic/clear', { method: 'POST' });
            }}
            onCreateRuleFromTraffic={(entry) =>
              void handleCreateRuleFromTraffic(entry)
            }
            onReplayTraffic={(entry) => {
              setProbeInitAgencyId(entry.agencyId);
              setProbeInitPayload(entry.requestRaw);
              setProbeOpen(true);
            }}
          />
        )}

        {activeTab === 'state' && (
          <StateAndChaosView
            agencies={agencies}
            states={states}
            onUpsertManualState={async (input) => {
              const res = await fetch('/api/states/upsert', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(input),
              });
              if (res.ok) {
                setStates((await res.json()) as StatefulRecord[]);
              }
            }}
            onDeleteState={async (id) => {
              const res = await fetch(`/api/states/${id}`, {
                method: 'DELETE',
              });
              if (res.ok) {
                setStates((await res.json()) as StatefulRecord[]);
              }
            }}
            onClearStates={async () => {
              const res = await fetch('/api/states/clear', { method: 'POST' });
              if (res.ok) setStates([]);
            }}
            onResetCounters={async () => {
              await fetch('/api/counters/reset', { method: 'POST' });
            }}
            onRunProbe={handleExecuteProbe}
          />
        )}

        {activeTab === 'models' && (
          <ModelsView
            models={models}
            onChangeModels={(next) => {
              setModels(next);
              saveStoredModels(next);
            }}
            onResetModels={() => {
              const def = structuredClone(SAMPLE_MODELS);
              setModels(def);
              saveStoredModels(def);
            }}
          />
        )}
      </div>

      <ProbeClientModal
        open={probeOpen}
        agencies={agencies}
        models={models}
        initialAgencyId={probeInitAgencyId}
        initialPayload={probeInitPayload}
        onClose={() => setProbeOpen(false)}
        onExecuteProbe={handleExecuteProbe}
      />
    </div>
  );
}

export default App;
