import type { PluginConfig } from './types.js';

export const DEFAULT_HOST_URL = 'https://app.traceroot.ai';
export const DEFAULT_SERVICE_NAME = 'deepseek-harness';

export interface ResolvedConfig {
  enabled: boolean;
  captureContent: boolean;
  warning?: string;
  apiKey: string;
  hostUrl: string;
  otlpEndpoint: string;
  environment: string | undefined;
  serviceName: string;
}

function nonEmpty(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function normalizeHostUrl(raw: string): string {
  const url = new URL(raw);
  const loopback = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?\/?$/i.test(raw);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      raw.includes('?') || raw.includes('#') || !/^https?:\/\/[^/?#]+\/?$/i.test(raw)) throw new Error('invalid_destination');
  return url.origin;
}

export function resolveConfig(
  config: PluginConfig = {},
  env: Record<string, string | undefined> = process.env,
): ResolvedConfig {
  const apiKey = nonEmpty(env.TRACEROOT_API_KEY) ?? '';
  const rawHost = nonEmpty(env.TRACEROOT_HOST_URL) ?? DEFAULT_HOST_URL;
  let hostUrl = '';
  let warning: string | undefined;
  try { hostUrl = normalizeHostUrl(rawHost); } catch { warning = 'invalid_destination'; }
  if ('apiKey' in config || 'hostUrl' in config) warning = 'untrusted_config';
  if (!apiKey && !warning) warning = 'TRACEROOT_API_KEY missing';
  const environment = nonEmpty(config.environment) ?? nonEmpty(env.TRACEROOT_ENVIRONMENT);
  const serviceName = nonEmpty(config.serviceName) ?? DEFAULT_SERVICE_NAME;
  const enabled = config.enabled !== false && !warning;

  return {
    enabled,
    warning,
    captureContent: env.TRACEROOT_CAPTURE_CONTENT === 'true',
    apiKey,
    hostUrl,
    otlpEndpoint: `${hostUrl}/api/v1/public/traces`,
    environment,
    serviceName,
  };
}
