// scripts/bun-plugin-shims.ts
// Bun preload plugin for the unbundled dev runner. Two jobs:
//   1. Resolve `bun:bundle` imports → our runtime feature() shim.
//   2. Stub local modules / private packages that were omitted from the leak.
//
// Job 2 mirrors the esbuild `ant-stub` plugin in scripts/build-bundle.ts. The
// production *bundle* build replaces any unresolvable local import with an empty
// module (ant-only / disabled-feature code that never shipped in the public
// source). The dev runner doesn't bundle, so without this it dies on the first
// missing file. Here we reproduce the same behaviour at module-resolution time.
import { plugin } from 'bun'
import { existsSync } from 'fs'
import { resolve, dirname, join } from 'path'

const ROOT = resolve(import.meta.dir, '..')
const STUB_NS = 'missing-module-stub'

// Bare packages omitted from the leak (private Anthropic deps not on npm).
const MISSING_PACKAGES = new Set<string>(['@anthropic-ai/sandbox-runtime'])

// Does a relative / `src/`-rooted specifier resolve to a real file on disk?
function localTargetExists(spec: string, importer: string): boolean {
  let base: string
  if (spec.startsWith('.')) base = resolve(dirname(importer), spec)
  else if (spec.startsWith('src/')) base = join(ROOT, spec)
  else return true // bare package / builtin — not our concern here
  const noext = base.replace(/\.(js|jsx|mjs|cjs)$/, '')
  const candidates = [
    base,
    noext + '.ts',
    noext + '.tsx',
    noext + '.js',
    noext + '.jsx',
    noext + '.json',
    noext + '.d.ts',
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
    join(base, 'index.js'),
    join(noext, 'index.ts'),
    join(noext, 'index.tsx'),
    join(noext, 'index.js'),
  ]
  return candidates.some(existsSync)
}

plugin({
  name: 'cc-dev-shims',
  setup(build) {
    // 1. bun:bundle → feature() shim
    const shimPath = resolve(import.meta.dir, '../src/shims/bun-bundle.ts')
    build.onResolve({ filter: /^bun:bundle$/ }, () => ({ path: shimPath }))

    // 2. route omitted modules to the stub namespace
    build.onResolve({ filter: /.*/ }, args => {
      const spec = args.path
      if (MISSING_PACKAGES.has(spec)) {
        return { path: spec, namespace: STUB_NS }
      }
      if (
        (spec.startsWith('.') || spec.startsWith('src/')) &&
        args.importer &&
        !localTargetExists(spec, args.importer)
      ) {
        return { path: spec, namespace: STUB_NS }
      }
      return undefined
    })

    // Empty stub: a Proxy that tolerates default import, named imports,
    // calls and `new`, so dead-path references never crash at module eval.
    build.onLoad({ filter: /.*/, namespace: STUB_NS }, () => ({
      contents: [
        'const stub = new Proxy(function () {}, {',
        '  get: (_t, p) => (p === "__esModule" ? true : stub),',
        '  apply: () => stub,',
        '  construct: () => ({}),',
        '});',
        'module.exports = stub;',
      ].join('\n'),
      loader: 'js',
    }))
  },
})
