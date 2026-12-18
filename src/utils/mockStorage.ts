import { SAMPLE_AGENCIES, SAMPLE_RULES } from '../data/sampleAgencies.ts';
import { SAMPLE_MODELS } from '../data/sampleModels.ts';
import type { AgencyEndpoint, MockRule } from '../types/mockStudio.ts';
import type { MessageModel } from '../types/telegram.ts';

const AGENCIES_KEY = 'telegram_mock_agencies_v1';
const RULES_KEY = 'telegram_mock_rules_v1';
const MODELS_KEY = 'telegram_mock_models_v1';

export function loadStoredAgencies(): AgencyEndpoint[] {
  try {
    const raw = localStorage.getItem(AGENCIES_KEY);
    if (!raw) return structuredClone(SAMPLE_AGENCIES);
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as AgencyEndpoint[];
    }
  } catch {
    // ignore corrupted storage
  }
  return structuredClone(SAMPLE_AGENCIES);
}

export function saveStoredAgencies(agencies: AgencyEndpoint[]): void {
  try {
    localStorage.setItem(AGENCIES_KEY, JSON.stringify(agencies));
  } catch {
    // ignore storage quota errors
  }
}

export function loadStoredRules(): MockRule[] {
  try {
    const raw = localStorage.getItem(RULES_KEY);
    if (!raw) return structuredClone(SAMPLE_RULES);
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed as MockRule[];
    }
  } catch {
    // ignore corrupted storage
  }
  return structuredClone(SAMPLE_RULES);
}

export function saveStoredRules(rules: MockRule[]): void {
  try {
    localStorage.setItem(RULES_KEY, JSON.stringify(rules));
  } catch {
    // ignore storage quota errors
  }
}

export function loadStoredModels(): MessageModel[] {
  try {
    const raw = localStorage.getItem(MODELS_KEY);
    if (!raw) return structuredClone(SAMPLE_MODELS);
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as MessageModel[];
    }
  } catch {
    // ignore corrupted storage
  }
  return structuredClone(SAMPLE_MODELS);
}

export function saveStoredModels(models: MessageModel[]): void {
  try {
    localStorage.setItem(MODELS_KEY, JSON.stringify(models));
  } catch {
    // ignore storage quota errors
  }
}

export function exportJsonDownload(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
