import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { createOtelRuntime } from '../src/otlp.js';
import { resolveConfig } from '../src/config.js';

test('real local HTTP transport gzips protobuf and never follows redirects', async () => {
  let received = 0;
  const destination = createServer((_req, res) => { received++; res.end(); });
  destination.listen(0, '127.0.0.1');
  await once(destination, 'listening');
  const address = destination.address();
  assert.ok(address && typeof address === 'object');
  let requests = 0;
  const source = createServer((req, res) => {
    requests++;
    assert.equal(req.headers['authorization'], 'Bearer fixture-only');
    assert.equal(req.headers['content-encoding'], 'gzip');
    assert.equal(req.url, '/api/v1/public/traces');
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      assert.ok(gunzipSync(Buffer.concat(chunks)).length > 0);
      res.writeHead(307, { Location: `http://127.0.0.1:${address.port}/` });
      res.end();
    });
  });
  source.listen(0, '127.0.0.1');
  await once(source, 'listening');
  const origin = source.address();
  assert.ok(origin && typeof origin === 'object');
  const runtime = createOtelRuntime(resolveConfig({}, {
    TRACEROOT_API_KEY: 'fixture-only',
    TRACEROOT_HOST_URL: `http://127.0.0.1:${origin.port}`,
  }));
  try {
    runtime.tracer.startSpan('test').end();
    await assert.rejects(runtime.forceFlush());
    assert.equal(requests, 1);
    assert.equal(received, 0);
  } finally {
    await runtime.shutdown();
    source.closeAllConnections();
    destination.closeAllConnections();
    source.close();
    destination.close();
  }
});

test('stalled local receiver is cancelled within shutdown budget', async () => {
  const source = createServer((req, _res) => req.resume());
  source.listen(0, '127.0.0.1');
  await once(source, 'listening');
  const origin = source.address();
  assert.ok(origin && typeof origin === 'object');
  const runtime = createOtelRuntime(resolveConfig({}, {
    TRACEROOT_API_KEY: 'fixture-only',
    TRACEROOT_HOST_URL: `http://127.0.0.1:${origin.port}`,
  }));
  const start = performance.now();
  runtime.tracer.startSpan('test').end();
  await runtime.shutdown();
  assert.ok(performance.now() - start < 10250);
  source.closeAllConnections();
  source.close();
});

test('healthy local receiver drains multiple batches serially', async () => {
  let active = 0;
  let peak = 0;
  let requests = 0;
  const source = createServer((req, res) => {
    active++;
    peak = Math.max(peak, active);
    req.resume();
    req.on('end', () => {
      requests++;
      active--;
      res.end();
    });
  });
  source.listen(0, '127.0.0.1');
  await once(source, 'listening');
  const origin = source.address();
  assert.ok(origin && typeof origin === 'object');
  const runtime = createOtelRuntime(resolveConfig({}, {
    TRACEROOT_API_KEY: 'fixture-only',
    TRACEROOT_HOST_URL: `http://127.0.0.1:${origin.port}`,
  }));
  try {
    for (let i = 0; i < 65; i++) runtime.tracer.startSpan('test').end();
    await runtime.shutdown();
    assert.equal(requests, 3);
    assert.equal(peak, 1);
  } finally {
    source.closeAllConnections();
    source.close();
  }
});
