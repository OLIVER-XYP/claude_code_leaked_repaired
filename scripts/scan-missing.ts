// scripts/scan-missing.ts
// Scans src/ for relative / `src/`-rooted imports whose target file does not
// exist on disk (files omitted from the leak). Run: bun scripts/scan-missing.ts
import { readdirSync, statSync, existsSync, readFileSync } from 'fs'
import { resolve, dirname, join } from 'path'

const ROOT = resolve(import.meta.dir, '..')
const SRC = join(ROOT, 'src')

function walk(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) {
      if (name === 'node_modules') continue
      out.push(...walk(p))
    } else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts')) {
      out.push(p)
    }
  }
  return out
}

// candidate file paths a specifier could resolve to
function candidates(base: string): string[] {
  const c: string[] = []
  const noext = base.replace(/\.(js|jsx|mjs|cjs)$/, '')
  for (const ext of ['.ts', '.tsx', '.js', '.jsx', '.json', '.d.ts']) {
    c.push(noext + ext)
  }
  c.push(base) // as-is (e.g. .json, .css)
  for (const ext of ['.ts', '.tsx', '.js', '.jsx']) {
    c.push(join(base, 'index' + ext))
    c.push(join(noext, 'index' + ext))
  }
  return c
}

function resolves(spec: string, fromFile: string): boolean {
  let baseDir: string
  if (spec.startsWith('.')) baseDir = dirname(fromFile)
  else if (spec.startsWith('src/')) { baseDir = ROOT; }
  else return true // bare package or builtin — assume node_modules/handled
  const target = spec.startsWith('src/') ? join(ROOT, spec) : resolve(baseDir, spec)
  return candidates(target).some(existsSync)
}

const IMPORT_RE = /(?:import|export)\b[^'"]*?\bfrom\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g

const missing = new Map<string, string[]>() // spec -> importing files
for (const file of walk(SRC)) {
  const text = readFileSync(file, 'utf8')
  let m: RegExpExecArray | null
  IMPORT_RE.lastIndex = 0
  while ((m = IMPORT_RE.exec(text))) {
    const spec = m[1] || m[2] || m[3]
    if (!spec) continue
    if (!(spec.startsWith('.') || spec.startsWith('src/'))) continue
    if (!resolves(spec, file)) {
      const rel = file.slice(ROOT.length + 1).replace(/\\/g, '/')
      const arr = missing.get(spec) || []
      arr.push(rel)
      missing.set(spec, arr)
    }
  }
}

if (missing.size === 0) {
  console.log('OK: no missing local modules')
} else {
  console.log(`MISSING LOCAL MODULES: ${missing.size}\n`)
  for (const [spec, files] of [...missing.entries()].sort()) {
    console.log(`✗ ${spec}`)
    for (const f of files.slice(0, 4)) console.log(`    ← ${f}`)
    if (files.length > 4) console.log(`    … +${files.length - 4} more`)
  }
}
