<div align="center">

# Claude Code — Leaked Source, Repaired & Runnable

**A buildable, runnable restoration of Anthropic's leaked Claude Code CLI**

[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](#tech-stack)
[![Bun](https://img.shields.io/badge/Build-Bun_1.3-f472b6?logo=bun&logoColor=white)](#prerequisites)
[![Runtime](https://img.shields.io/badge/Runs_on-Node_20%2B-339933?logo=node.js&logoColor=white)](#prerequisites)
[![Status](https://img.shields.io/badge/status-builds_%26_runs-brightgreen)](#verification)

</div>

---

> **What this fork is.** The original leak (2026‑03‑31) is the **sourcemap of the
> published npm package** — so it is missing every file and dependency that was
> dead‑code‑eliminated out of the external build (Anthropic‑internal tools,
> private packages, disabled‑feature branches). Out of the box it does **not**
> compile. This fork adds the small set of fixes needed to **bundle it and run a
> real conversation end‑to‑end**, including tool use.
>
> It is verified working against an **Anthropic‑compatible API endpoint**. The
> `src/` tree is otherwise the original leaked source.

---

## Table of Contents

- [What Works](#what-works)
- [Prerequisites](#prerequisites)
- [Quick Start](#quick-start)
- [Configuration (.env)](#configuration-env)
- [How the Build Works](#how-the-build-works)
- [What Was Repaired](#what-was-repaired)
- [Verification](#verification)
- [Known Limitations](#known-limitations)
- [Troubleshooting](#troubleshooting)
- [Tech Stack](#tech-stack)
- [Disclaimer](#disclaimer)

---

## What Works

Verified end‑to‑end:

- ✅ **Bundle build** — `dist/cli.mjs`, zero errors
- ✅ **Non‑interactive query** — `node dist/cli.mjs -p "..."` returns a model reply
- ✅ **Tool‑use loop** — the model can call `Read` / `Edit` / `Bash` / `Grep` / `Glob` / `WebFetch` and act on the result
- ✅ **Runs under plain Node 20+** (the bundle is self‑contained)

See [Known Limitations](#known-limitations) for what is stubbed out.

---

## Prerequisites

| Tool | Version | Why |
|------|---------|-----|
| [**Bun**](https://bun.sh) | ≥ 1.1 (tested 1.3.14) | Runs the esbuild‑based build script |
| **Node.js** | ≥ 20 (tested 24) | Runs the produced `dist/cli.mjs` |
| An **API key** | — | Anthropic, or any Anthropic‑compatible endpoint |

Install Bun:

```bash
# macOS / Linux
curl -fsSL https://bun.sh/install | bash

# Windows (PowerShell)
irm bun.sh/install.ps1 | iex
```

> On Windows, Bun installs to `C:\Users\<you>\.bun\bin`. If `bun` is not found in a
> new shell, prepend it to `PATH`:
> `$env:Path = "C:\Users\<you>\.bun\bin;$env:Path"`

---

## Quick Start

```bash
# 1. Install dependencies (this fork's package.json already lists the
#    deps the leak omitted)
bun install

# 2. Configure your API key
cp .env.example .env      # then edit .env  (see next section)

# 3. Build the single-file bundle
bun scripts/build-bundle.ts            # -> dist/cli.mjs

# 4. Run it
node dist/cli.mjs                       # interactive REPL
node dist/cli.mjs -p "Say hello"        # one-shot, non-interactive
```

> **Re‑build after editing `src/`.** `dist/cli.mjs` is a snapshot; changes to the
> source are not picked up until you re‑run the build.

**Windows PowerShell** note: PowerShell's `<` redirection is reserved. For
piped/non‑interactive runs, either let it wait (~3s) or wrap with `cmd`:

```powershell
cmd /c "node dist\cli.mjs -p ""Say hello"" < NUL"
```

---

## Configuration (.env)

Bun and the bundle both auto‑load `.env` from the project root. Create one from
`.env.example`:

```env
# ─── Authentication ───
ANTHROPIC_API_KEY=sk-...            # your API key

# ─── Endpoint (optional) ───
# Point at any Anthropic-compatible endpoint. Omit to use api.anthropic.com.
# ANTHROPIC_BASE_URL=https://api.anthropic.com
# ANTHROPIC_MODEL=claude-sonnet-4-20250514
# ANTHROPIC_SMALL_FAST_MODEL=claude-haiku-...

# ─── Behavior (optional) ───
# CLAUDE_CODE_DISABLE_THINKING=1     # suppress "thinking" blocks from the model
# DEBUG=false
```

> **Never commit your real `.env`.** It is git‑ignored. Use `.env.example` for
> sharing the shape of the config.

---

## How the Build Works

The leak shipped no build config. This fork's `scripts/build-bundle.ts` is an
**esbuild** bundler that turns the `src/` tree into one runnable `dist/cli.mjs`:

1. **`USER_TYPE = "external"`** is inlined via `define`, so esbuild
   dead‑code‑eliminates every `process.env.USER_TYPE === 'ant' ? require(...) : null`
   branch — exactly the Anthropic‑internal files the leak doesn't contain.
2. **`bun:bundle`** (a Bun‑bundler‑only feature) is aliased to a runtime shim at
   `src/shims/bun-bundle.ts` that reads feature flags from env vars.
3. **A stub plugin** replaces any still‑unresolvable local import and the private
   packages (`@anthropic-ai/sandbox-runtime`, `@anthropic-ai/claude-agent-sdk`,
   `@ant/*`) plus optional backends (AWS/Azure/Google SDKs, OpenTelemetry
   exporters, native `*-napi` modules) with an inert module — these sit behind
   feature flags that are off by default.
4. **A `createRequire` banner** lets CommonJS deps that do `require('stream')`
   (e.g. `node-fetch`, pulled in by the SDK shim) work inside the ESM bundle.

Diagnostic helper: `bun scripts/scan-missing.ts` lists local imports that point
at files absent from the leak.

---

## What Was Repaired

Everything below stems from the same root cause: **the leak is the external
package's sourcemap**, so DCE‑removed files, private packages, and a couple of
genuine source defects had to be addressed.

| # | Fix | File(s) |
|---|-----|---------|
| 1 | Installed deps the leak omitted (`jsonc-parser`, `lru-cache`, `env-paths`, `shell-quote`, `xss`, `asciichart`, `indent-string`, `bidi-js`, `@alcalzone/ansi-tokenize`, `vscode-jsonrpc`, `turndown`, `fflate`, `https-proxy-agent`) | `package.json` |
| 2 | Reconstructed two stripped modules used only behind off‑by‑default flags | `src/types/connectorText.ts`, `src/tools/TungstenTool/TungstenTool.ts` |
| 3 | Re‑added a stripped getter export (`isReplBridgeActive`) | `src/bootstrap/state.ts` |
| 4 | Made sandbox‑manager validation non‑fatal when the private sandbox runtime is absent (sandboxing is inactive in this build) | `src/bootstrap/sandboxValidation.ts` |
| 5 | Fixed an invalid Commander short flag in the leaked source (`-d2e`) | `src/main.tsx` |
| 6 | Bumped the version so the "needs an update" gate passes | `package.json` |
| 7 | esbuild build system: DCE define, `bun:bundle` alias, `createRequire` banner, missing‑module stub plugin | `scripts/build-bundle.ts`, `src/shims/*` |

Full narrative is in [`REPAIR_NOTES.md`](REPAIR_NOTES.md).

---

## Verification

```text
$ node dist/cli.mjs -p "Reply with exactly one word: pong"
pong

$ node dist/cli.mjs -p "Use the Read tool to read package.json, \
    then reply with ONLY the version field value." --dangerously-skip-permissions
9.99.99
```

The second run exercises the full agent loop: system‑prompt tool injection →
model emits a `tool_use` → `Read` executes → result fed back → model answers from
file contents.

---

## Known Limitations

The following are **stubbed** (inert). They no‑op, and may throw if a live code
path reaches one:

- Cloud backends: AWS Bedrock, Google Vertex, Azure Foundry
- OpenTelemetry / metrics exporters
- Voice input, native `*-napi` modules (color‑diff, modifiers, audio)
- `proactive` / KAIROS modes, the IDE **bridge**, the multi‑agent **coordinator**
- MCP skill‑search, and some compaction paths (e.g. `snipCompact`)

Core chat plus **Read / Edit / Write / Bash / Grep / Glob / WebFetch** are
confirmed working.

---

## Troubleshooting

| Symptom | Cause / Fix |
|---------|-------------|
| `Cannot find module 'X'` at build | A dep the leak omitted — `bun add X`, or it will be stubbed if it's a private/optional package |
| `Dynamic require of "stream" is not supported` | The `createRequire` banner is missing from `scripts/build-bundle.ts` |
| `Cannot read properties of undefined (...)` from a stubbed package | The stub must be the prototype‑resolving Proxy (see the build script) |
| `option creation failed due to '-d2e'` | Commander rejects multi‑char short flags — already patched in `src/main.tsx` |
| `needs an update` then exits | Version gate — set `package.json` `version` to a high value and rebuild |
| Hangs ~3s on `-p` | Waiting on stdin; redirect it (`< /dev/null`, or `cmd /c "... < NUL"` on Windows) |

---

## Tech Stack

| Category | Technology |
|---|---|
| Language | TypeScript (strict) |
| Build | [Bun](https://bun.sh) + [esbuild](https://esbuild.github.io) |
| Runtime | Node.js 20+ |
| Terminal UI | [React](https://react.dev) + Ink‑style reconciler |
| Schema | [Zod](https://zod.dev) |
| API | [Anthropic SDK](https://docs.anthropic.com) (Anthropic‑compatible endpoints) |

---

## Disclaimer

This repository archives source code leaked from Anthropic's npm registry on
**2026‑03‑31**. All original source code is the property of
[Anthropic](https://www.anthropic.com). This is **not** an official release and is
**not** licensed for redistribution. The repair work here is provided for
**educational and research purposes** — to study how the CLI is built and how its
agent loop works. Do not deploy or redistribute it. To use Claude Code for real
work, install the official package: `npm i -g @anthropic-ai/claude-code`.
