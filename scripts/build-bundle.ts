// scripts/build-bundle.ts
// Usage: bun scripts/build-bundle.ts [--watch] [--minify] [--no-sourcemap]
//
// Production build: bun scripts/build-bundle.ts --minify
// Dev build:        bun scripts/build-bundle.ts
// Watch mode:       bun scripts/build-bundle.ts --watch

import * as esbuild from 'esbuild'
import { resolve, dirname } from 'path'
import { chmodSync, readFileSync, existsSync } from 'fs'
import { fileURLToPath } from 'url'

// Bun: import.meta.dir — Node 21+: import.meta.dirname — fallback
const __dir: string =
  (import.meta as any).dir ??
  (import.meta as any).dirname ??
  dirname(fileURLToPath(import.meta.url))

const ROOT = resolve(__dir, '..')
const watch = process.argv.includes('--watch')
const minify = process.argv.includes('--minify')
const noSourcemap = process.argv.includes('--no-sourcemap')

// Read version from package.json for MACRO injection
const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf-8'))
const version = pkg.version || '0.0.0-dev'

// ── Plugin: resolve bare 'src/' imports (tsconfig baseUrl: ".") ──
// The codebase uses `import ... from 'src/foo/bar.js'` which relies on
// TypeScript's baseUrl resolution. This plugin maps those to real TS files.
const srcResolverPlugin: esbuild.Plugin = {
  name: 'src-resolver',
  setup(build) {
    build.onResolve({ filter: /^src\// }, (args) => {
      const basePath = resolve(ROOT, args.path)

      // Already exists as-is
      if (existsSync(basePath)) {
        return { path: basePath }
      }

      // Strip .js/.jsx and try TypeScript extensions
      const withoutExt = basePath.replace(/\.(js|jsx)$/, '')
      for (const ext of ['.ts', '.tsx', '.js', '.jsx']) {
        const candidate = withoutExt + ext
        if (existsSync(candidate)) {
          return { path: candidate }
        }
      }

      // Try as directory with index file
      const dirPath = basePath.replace(/\.(js|jsx)$/, '')
      for (const ext of ['.ts', '.tsx', '.js', '.jsx']) {
        const candidate = resolve(dirPath, 'index' + ext)
        if (existsSync(candidate)) {
          return { path: candidate }
        }
      }

      // Let the stub-missing plugin handle it (file omitted from the leak)
      return undefined
    })
  },
}

// ── Plugin: stub modules omitted from the leak ──
// This repo is the *external* package's sourcemap, so ~hundreds of ant-only /
// disabled-feature local files plus the private packages @anthropic-ai/
// sandbox-runtime, @anthropic-ai/claude-agent-sdk and @ant/* are absent. They
// are only reached behind `feature('X')` (false in the shim) or other runtime
// guards, but esbuild can't DCE `feature()` (it's a runtime function, not a
// define), so the imports survive and fail to resolve. Replace every
// unresolvable local import + private package with an empty CJS proxy module.
// Named imports against it become `undefined` (esbuild warns, never errors).
const PRIVATE_PKG =
  /^(@anthropic-ai\/sandbox-runtime|@anthropic-ai\/claude-agent-sdk|@ant\/)/
// Optional bare packages: native (*-napi) modules, cloud-provider SDKs and
// OpenTelemetry exporters. All are reached only via dynamic import behind a
// try/catch or a backend/feature flag (Bedrock/Vertex/Foundry/Azure, voice,
// telemetry), so an empty stub is safe — the default DeepSeek/Anthropic path
// never touches them.
const OPTIONAL_PKG =
  /^(@aws-sdk\/|@smithy\/|@azure\/identity|google-auth-library|@anthropic-ai\/(bedrock|foundry|vertex)-sdk|@anthropic-ai\/mcpb|@opentelemetry\/exporter-|color-diff-napi|modifiers-napi|audio-capture-napi|image-processor-napi)/
const STUB_NS = 'leak-stub'

function localExists(spec: string, resolveDir: string): boolean {
  const base = spec.startsWith('src/')
    ? resolve(ROOT, spec)
    : resolve(resolveDir, spec)
  const noext = base.replace(/\.(js|jsx|mjs|cjs)$/, '')
  return [
    base,
    noext + '.ts',
    noext + '.tsx',
    noext + '.js',
    noext + '.jsx',
    noext + '.json',
    resolve(noext, 'index.ts'),
    resolve(noext, 'index.tsx'),
    resolve(noext, 'index.js'),
  ].some(existsSync)
}

const stubMissingPlugin: esbuild.Plugin = {
  name: 'stub-missing',
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      if (args.namespace === STUB_NS) return undefined
      const p = args.path
      if (PRIVATE_PKG.test(p) || OPTIONAL_PKG.test(p))
        return { path: p, namespace: STUB_NS }
      // Only consider local (relative / baseUrl-rooted) imports.
      if (!(p.startsWith('.') || p.startsWith('src/'))) return undefined
      if (localExists(p, args.resolveDir)) return undefined // exists → normal resolution
      return { path: p, namespace: STUB_NS }
    })
    build.onLoad({ filter: /.*/, namespace: STUB_NS }, () => ({
      // Recursive stub tolerant of BOTH namespace member access AND named
      // imports. esbuild compiles `import { X } from 'pkg'` to
      // `import_pkg.X`, where import_pkg = __toESM(require()) builds a fresh
      // namespace via __create(__getProtoOf(module.exports)) and copies only
      // OWN enumerable keys. A plain Proxy has no own keys, so `import_pkg.X`
      // would be undefined and `pkg.X.foo()` throws. Fix: expose a resolving
      // proxy as module.exports's PROTOTYPE, so the generated namespace
      // inherits a get-trap returning the (callable, newable, self-recursive)
      // stub for any name. Covers both `import_pkg.SandboxManager.getFsRead...`
      // top-level chains and `import { X } from 'pkg'` named imports.
      contents: [
        'const h = {',
        '  get: (_t, p) => (p === "__esModule" ? true : (p === Symbol.toPrimitive ? (() => "") : stub)),',
        '  apply: () => stub,',
        '  construct: () => stub,',
        '};',
        'const proto = new Proxy(function(){}, h);',
        'const stub = new Proxy(function(){}, { ...h, getPrototypeOf: () => proto });',
        'module.exports = stub;',
      ].join('\n'),
      loader: 'js',
    }))
  },
}

const buildOptions: esbuild.BuildOptions = {
  entryPoints: [resolve(ROOT, 'src/entrypoints/cli.tsx')],
  bundle: true,
  platform: 'node',
  target: ['node20', 'es2022'],
  format: 'esm',
  outdir: resolve(ROOT, 'dist'),
  outExtension: { '.js': '.mjs' },

  // Single-file output — no code splitting for CLI tools
  splitting: false,

  plugins: [srcResolverPlugin, stubMissingPlugin],

  // Use tsconfig for baseUrl / paths resolution (complements plugin above)
  tsconfig: resolve(ROOT, 'tsconfig.json'),

  // Alias bun:bundle to our runtime shim
  alias: {
    'bun:bundle': resolve(ROOT, 'src/shims/bun-bundle.ts'),
  },

  // Don't bundle node built-ins or problematic native packages.
  // (The private @anthropic-ai/* and @ant/* packages are NOT listed here —
  // the stub-missing plugin inlines empty stubs for them so the bundle is
  // self-contained and runs under plain node.)
  external: [
    // Node built-ins (with and without node: prefix)
    'fs', 'path', 'os', 'crypto', 'child_process', 'http', 'https',
    'net', 'tls', 'url', 'util', 'stream', 'events', 'buffer',
    'querystring', 'readline', 'zlib', 'assert', 'tty', 'worker_threads',
    'perf_hooks', 'async_hooks', 'dns', 'dgram', 'cluster',
    'string_decoder', 'module', 'vm', 'constants', 'domain',
    'console', 'process', 'v8', 'inspector',
    'node:*',
    // Native addons that can't be bundled
    'fsevents',
    'sharp',
    'image-processor-napi',
  ],

  jsx: 'automatic',

  // Source maps for production debugging (external .map files)
  sourcemap: noSourcemap ? false : 'external',

  // Minification for production
  minify,

  // Tree shaking (on by default, explicit for clarity)
  treeShaking: true,

  // Define replacements — inline constants at build time
  // MACRO.* — originally inlined by Bun's bundler at compile time
  // process.env.USER_TYPE — eliminates 'ant' (Anthropic-internal) code branches
  define: {
    'MACRO.VERSION': JSON.stringify(version),
    'MACRO.PACKAGE_URL': JSON.stringify('@anthropic-ai/claude-code'),
    'MACRO.ISSUES_EXPLAINER': JSON.stringify(
      'report issues at https://github.com/anthropics/claude-code/issues'
    ),
    'process.env.USER_TYPE': '"external"',
    'process.env.NODE_ENV': minify ? '"production"' : '"development"',
  },

  // Banner: shebang for direct CLI execution.
  // Also define a real `require` / `__filename` / `__dirname` in the ESM output.
  // esbuild's __require fallback throws "Dynamic require of X is not supported"
  // for CJS deps bundled into ESM (e.g. node-fetch pulled in by the Anthropic
  // SDK shim does `require('stream')`). createRequire wires those back to Node's
  // native resolver so they work at runtime.
  banner: {
    js: [
      '#!/usr/bin/env node',
      "import { createRequire as __cc_createRequire } from 'node:module';",
      'const require = __cc_createRequire(import.meta.url);',
      '',
    ].join('\n'),
  },

  // Handle the .js → .ts resolution that the codebase uses
  resolveExtensions: ['.tsx', '.ts', '.jsx', '.js', '.json'],

  logLevel: 'error',

  // Metafile for bundle analysis
  metafile: true,
}

async function main() {
  if (watch) {
    const ctx = await esbuild.context(buildOptions)
    await ctx.watch()
    console.log('Watching for changes...')
  } else {
    const startTime = Date.now()
    const result = await esbuild.build(buildOptions)

    if (result.errors.length > 0) {
      console.error('Build failed')
      process.exit(1)
    }

    // Make the output executable
    const outPath = resolve(ROOT, 'dist/cli.mjs')
    try {
      chmodSync(outPath, 0o755)
    } catch {
      // chmod may fail on some platforms, non-fatal
    }

    const elapsed = Date.now() - startTime

    // Print bundle size info
    if (result.metafile) {
      const outFiles = Object.entries(result.metafile.outputs)
      for (const [file, info] of outFiles) {
        if (file.endsWith('.mjs')) {
          const sizeMB = ((info as { bytes: number }).bytes / 1024 / 1024).toFixed(2)
          console.log(`\n  ${file}: ${sizeMB} MB`)
        }
      }
      console.log(`\nBuild complete in ${elapsed}ms → dist/ (${result.warnings.length} warnings)`)
    }
  }
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
