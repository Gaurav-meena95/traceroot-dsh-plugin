import { request as httpRequest, Agent as HttpAgent } from 'node:http';
import { request as httpsRequest, Agent as HttpsAgent } from 'node:https';
import { gzipSync } from 'node:zlib';
import { ExportResultCode, type ExportResult } from '@opentelemetry/core';
import { ProtobufTraceSerializer } from '@opentelemetry/otlp-transformer';
import type { ReadableSpan, SpanExporter } from '@opentelemetry/sdk-trace-base';
import type { ResolvedConfig } from './config.js';

const MAX_BYTES = 256 * 1024;

export class BoundedExporter implements SpanExporter {
  private stopped = false;
  private tail = Promise.resolve();
  private queued = 0;
  private reserved = 0;
  private activeCancel?: () => void;
  private lastWarning = 0;
  private readonly httpAgent = new HttpAgent({ keepAlive: false, maxSockets: 1 });
  private readonly httpsAgent = new HttpsAgent({ keepAlive: false, maxSockets: 1 });

  constructor(private readonly config: ResolvedConfig) {}

  reserve(): boolean {
    if (this.stopped || this.reserved >= 1024) {
      this.warn();
      return false;
    }
    this.reserved++;
    return true;
  }

  export(spans: ReadableSpan[], callback: (result: ExportResult) => void): void {
    if (this.stopped || this.queued + spans.length > 1024) {
      this.reserved = Math.max(0, this.reserved - spans.length);
      this.fail(callback);
      return;
    }
    this.queued += spans.length;
    const deadline = Date.now() + 4000;
    this.tail = this.tail.then(async () => {
      try {
        if (this.stopped || Date.now() >= deadline) throw new Error('export_expired');
        await this.sendBatch(spans, deadline);
        callback({ code: ExportResultCode.SUCCESS });
      } catch {
        this.fail(callback);
      } finally {
        this.queued -= spans.length;
        this.reserved = Math.max(0, this.reserved - spans.length);
      }
    });
  }

  private warn(): void {
    if (Date.now() - this.lastWarning >= 60000) {
      this.lastWarning = Date.now();
      console.warn('[traceroot] export_failed');
    }
  }

  private fail(callback: (result: ExportResult) => void): void {
    this.warn();
    callback({ code: ExportResultCode.FAILED, error: new Error('export_failed') });
  }

  private async sendBatch(spans: ReadableSpan[], deadline: number): Promise<void> {
    if (this.stopped || Date.now() >= deadline) throw new Error('export_expired');
    const encoded = ProtobufTraceSerializer.serializeRequest(spans);
    if (!encoded) throw new Error('encode_failed');
    if (encoded.byteLength > MAX_BYTES) {
      if (spans.length === 1) throw new Error('span_too_large');
      const middle = Math.floor(spans.length / 2);
      await this.sendBatch(spans.slice(0, middle), deadline);
      await this.sendBatch(spans.slice(middle), deadline);
      return;
    }
    const body = gzipSync(encoded);
    const url = new URL(this.config.otlpEndpoint);
    await new Promise<void>((resolve, reject) => {
      const secure = url.protocol === 'https:';
      const req = (secure ? httpsRequest : httpRequest)(url, {
        method: 'POST',
        agent: secure ? this.httpsAgent : this.httpAgent,
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          'Content-Type': 'application/x-protobuf',
          'Content-Encoding': 'gzip',
          'Content-Length': body.length,
        },
      }, response => {
        response.resume();
        response.once('error', reject);
        response.once('end', () => {
          if (response.statusCode && response.statusCode >= 200 && response.statusCode < 300) resolve();
          else reject(new Error('export_rejected'));
        });
      });
      const timer = setTimeout(() => req.destroy(new Error('export_timeout')), Math.max(1, deadline - Date.now()));
      const cancel = () => req.destroy(new Error('export_stopped'));
      this.activeCancel = cancel;
      req.once('error', reject);
      req.once('close', () => { clearTimeout(timer); if (this.activeCancel === cancel) this.activeCancel = undefined; });
      req.end(body);
    });
  }

  async shutdown(): Promise<void> {
    this.stopped = true;
    this.activeCancel?.();
    this.httpAgent.destroy();
    this.httpsAgent.destroy();
    await this.tail;
  }
}
