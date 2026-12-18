/**
 * Validates outbound probe host/URL targets and local agency listening ports
 * for TelegramMock, allowing loopback/internal test targets while blocking
 * cloud metadata endpoints and privileged/reserved ports.
 */

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata',
]);

export function validateTcpTarget(
  host: string,
  port: number
): { ok: true } | { ok: false; error: string } {
  const cleanHost = (host || '').trim().toLowerCase();
  if (!cleanHost) {
    return { ok: false, error: 'TCP 대상 호스트를 입력하세요.' };
  }
  if (BLOCKED_METADATA_HOSTS.has(cleanHost) || cleanHost.startsWith('169.254.')) {
    return { ok: false, error: '허용되지 않는 메타데이터 대역 호스트입니다.' };
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: '포트 번호는 1~65535 범위여야 합니다.' };
  }
  return { ok: true };
}

export function validateHttpTarget(
  rawUrl: string
): { ok: true; url: URL } | { ok: false; error: string } {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'HTTP/HTTPS 프로토콜만 지원합니다.' };
    }
    const hostname = parsed.hostname.toLowerCase();
    if (
      BLOCKED_METADATA_HOSTS.has(hostname) ||
      hostname.startsWith('169.254.')
    ) {
      return { ok: false, error: '허용되지 않는 메타데이터 호스트입니다.' };
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, error: '올바른 HTTP URL 형식이 아닙니다.' };
  }
}

export function validateListenPort(
  port: number
): { ok: true } | { ok: false; error: string } {
  if (!Number.isInteger(port) || port < 4000 || port > 65000) {
    return {
      ok: false,
      error: '수신 포트는 4000~65000 사이의 비특권 포트를 사용하세요.',
    };
  }
  if (port === 3000) {
    return {
      ok: false,
      error: '3000번 포트는 웹 서버 전용이므로 다른 포트를 선택하세요.',
    };
  }
  return { ok: true };
}
