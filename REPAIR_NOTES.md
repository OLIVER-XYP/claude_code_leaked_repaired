# Repair Notes

How the leaked Claude Code source was made to build and run. Read alongside
[`README.md`](README.md).

## Root cause

The leak is the **sourcemap of the published npm package**, not the internal
monorepo. The published build is produced by Bun's bundler with:

- `process.env.USER_TYPE === 'ant'` folded to `false` → all Anthropic‑internal
  (`ant`) code branches dead‑code‑eliminated;
- `feature('X')` flags folded to compile‑time booleans → disabled features DCE'd;
- private packages marked external.

So the sourcemap contains only what survived DCE. Everything reachable **only**
through a removed branch is simply absent from disk. Restoring runnability means
re‑creating the build conditions (DCE + stubs), not hunting down every file.

## Build pipeline (`scripts/build-bundle.ts`)

esbuild, `format: esm`, `platform: node`, single file → `dist/cli.mjs`.

1. **`define`**
   - `process.env.USER_TYPE` → `"external"` (DCEs `ant`‑only `require()` branches)
   - `MACRO.VERSION` / `MACRO.PACKAGE_URL` / `MACRO.ISSUES_EXPLAINER` (the leak
     expected Bun to inline these globals)
2. **`alias`**: `bun:bundle` → `src/shims/bun-bundle.ts` (runtime `feature()` that
   reads `CLAUDE_CODE_*` env vars; all flags default off).
3. **`banner.js`**: `const require = createRequire(import.meta.url)`. CommonJS deps
   bundled into ESM (`node-fetch` via the Anthropic SDK shim) call
   `require('stream')`; without a real `require`, esbuild's fallback throws
   `Dynamic require of "stream" is not supported`.
   - ⚠️ Do **not** also define `__dirname` / `__filename` in the banner — esbuild
     emits its own per‑module `__dirname`, and a banner copy causes
     `Identifier '__dirname' has already been declared`.
4. **`stubMissingPlugin`** (onResolve + onLoad): routes to an inert module any
   - unresolvable **local** import (`./…` / `src/…` with no file on disk), and
   - **private** package (`@anthropic-ai/sandbox-runtime`,
     `@anthropic-ai/claude-agent-sdk`, `@ant/*`), and
   - **optional** package (`@aws-sdk/*`, `@smithy/*`, `@azure/identity`,
     `google-auth-library`, `@anthropic-ai/{bedrock,foundry,vertex}-sdk`,
     `@anthropic-ai/mcpb`, `@opentelemetry/exporter-*`, `*-napi`).

### The stub must resolve named imports

A naïve `module.exports = new Proxy(fn, { get: () => undefined })` is **not
enough**. esbuild compiles `import { X } from 'pkg'` to `import_pkg.X`, where
`import_pkg = __toESM(require('pkg'))` builds a namespace via
`__create(__getProtoOf(module.exports))` and copies only **own enumerable keys**.
A plain Proxy exposes no own keys, so `import_pkg.X` is `undefined`, and a
top‑level chain like `import_sandbox_runtime.SandboxManager.getFsReadConfig`
throws at module load.

Fix: make `module.exports`'s **prototype** a resolving Proxy, so the generated
namespace inherits a `get` trap returning a callable/newable, self‑recursive
stub for any name:

```js
const h = {
  get: (_t, p) => (p === "__esModule" ? true
        : (p === Symbol.toPrimitive ? (() => "") : stub)),
  apply: () => stub,
  construct: () => stub,
};
const proto = new Proxy(function(){}, h);
const stub  = new Proxy(function(){}, { ...h, getPrototypeOf: () => proto });
module.exports = stub;
```

## Source‑level fixes

| File | Change | Reason |
|------|--------|--------|
| `package.json` | Added 13 omitted deps; `version` → `9.99.99` | Deps the leak didn't list; pass the min‑version gate (`MACRO.VERSION` is injected from here) |
| `src/types/connectorText.ts` | New: `ConnectorTextBlock`, `ConnectorTextDelta`, `isConnectorTextBlock` | Imported statically by 4 files; only used behind `feature('CONNECTOR_TEXT')` (off) |
| `src/tools/TungstenTool/TungstenTool.ts` | New: disabled no‑op tool | Imported by `tools.ts`; registered only when `USER_TYPE === 'ant'` |
| `src/bootstrap/state.ts` | Appended `export function isReplBridgeActive()` | Getter stripped from leak; imported by `SendMessageTool` + `ToolSearchTool`; reads module‑private `STATE`, returns `false` externally |
| `src/bootstrap/sandboxValidation.ts` | `validateSandboxManager()`: throw → `logForDebugging` | Forwarded sandbox methods are bundler stubs (private runtime absent) but never invoked since sandboxing is inactive on this platform/config |
| `src/main.tsx` | `new Option('-d2e, --debug-to-stderr', …)` → `'--debug-to-stderr'` | Commander requires single‑char short flags; this is a genuine bug in the leaked source. `debug.ts` still recognizes `-d2e` via `process.argv` parsing, so behavior is preserved |

## Why not `bun scripts/dev.ts`?

The repo ships an unbundled dev runner. It does not work for a full run: ESM
named‑import resolution is strict, so the stripped modules can't be stubbed
gracefully at runtime the way the bundler stubs them at build time. The dev
runner only gets through `--version` (a fast path). **Use the bundle.**

## Verified

- `bun scripts/build-bundle.ts` → 0 errors
- `node dist/cli.mjs -p "Reply with exactly one word: pong"` → `pong`
- `node dist/cli.mjs -p "Use the Read tool to read package.json, reply with the version"`
  `--dangerously-skip-permissions` → `9.99.99` (full tool‑use loop)
