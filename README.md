# @traceroot-ai/deepseek-harness

TraceRoot observability plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).
Groups observed live top-level turns by session ID, with model attempts and paired tool calls as child spans.

## Local installation

Initial target: Linux x86-64, dsh 0.2.3-alpha.4, Node 24.22.3, headless profile.
Build and pack locally with pnpm 12.28.0:

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm pack
dsh plugin --profile headless add ./traceroot-ai-deepseek-harness-0.1.0.tgz
```

If pnpm requires a dependency build decision, set `allowBuilds.protobufjs: false`
in the profile's pnpm-workspace.yaml before installation.

## Configure

Set `TRACEROOT_API_KEY` in the trusted launching environment. Optional
`TRACEROOT_HOST_URL` defaults to `https://app.traceroot.ai`. Use an HTTPS origin
or local loopback HTTP for testing. Credentials and destinations in profile
configuration are rejected. Redirects are rejected. Missing credentials disable tracing.
Set the plugin's `enabled: false` to disable explicitly.

By default only metadata and usage are captured. Set `TRACEROOT_CAPTURE_CONTENT=true`
in the trusted launching environment to include bounded user text, assistant text,
tool arguments and results. These fields can contain sensitive data. Reasoning,
system instructions, raw errors and images are excluded.

## Delivery and accounting

The plugin exports gzip-compressed OTLP protobuf with bounded in-memory buffering.
Export failure, overflow or abrupt process exit can lose spans. Shutdown attempts
to drain within ten seconds. There is no persistent replay or exactly-once delivery.

Usage is recorded once per settled attempt with complete reported counts, including
failed attempts. Unsettled or incomplete accounting is excluded and marked where
observable, so totals can be partial. Cached input is accounted separately from
uncached input. Historical, side and subagent sessions are outside the initial scope.

## Development

```sh
pnpm run typecheck
pnpm run build
pnpm test
```
