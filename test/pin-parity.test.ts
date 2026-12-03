import { mkdirSync, readFileSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { runAction } from '../src/action'
import { cc3Coverage, CC3_SOURCE, makeIo, tempRoot, writeFileIn } from './helpers/sandbox'

// The action reads its version from this repository's package.json (baked in at build, defined for
// Vitest), so the tests derive the expected tag from the same file.
const VERSION: string = JSON.parse(readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')).version
const TAG = `v${VERSION}`
const OTHER = 'v0.0.1'

const ONE_COVERAGE = JSON.stringify({ coverage: ['coverage/coverage-final.json'] })
const MEASURE_LINE = 'CRAP measure: functions=1 over5=1 sumOver5=12.0 unmatched=0'

const projectAt = (root: string, sub = '.'): string => {
  const dir = path.join(root, sub)
  writeFileIn(dir, 'crap/config.json', ONE_COVERAGE)
  writeFileIn(dir, 'src/busy.ts', CC3_SOURCE)
  writeFileIn(dir, 'coverage/coverage-final.json', cc3Coverage(path.join(dir, 'src/busy.ts')))
  return dir
}

const gate = (tag: string, form: 'github' | 'https' = 'github'): string =>
  form === 'github' ? `github:example-org/verifime-crap-gate#${tag}` : `git+https://github.com/example-org/verifime-crap-gate.git#${tag}`

const writePackage = (root: string, body: unknown, sub = '.'): void => writeFileIn(path.join(root, sub), 'package.json', JSON.stringify(body))

const act = async (root: string, inputs: Record<string, string> = {}, extra: Record<string, string> = {}) => {
  const out = makeIo()
  const env = {
    GITHUB_OUTPUT: path.join(root, 'gh-output'),
    GITHUB_STEP_SUMMARY: path.join(root, 'gh-summary.md'),
    INPUT_MODE: 'measure',
    ...Object.fromEntries(Object.entries(inputs).map(([k, v]) => [`INPUT_${k.toUpperCase()}`, v])),
    ...extra,
  }
  const result = await runAction(env, root, out.io)
  return { ...result, logs: out.logs, errors: out.errors }
}

const mismatch = (file: string, where: string, found: string): string =>
  `Pin mismatch: ${file} pins verifime-crap-gate to "${found}" in ${where}, but this action is "${TAG}". ` +
  `Set that pin to "${TAG}" so the workflow and package.json hold one tag.`

describe('pin parity', () => {
  it('passes when there is no package.json', async () => {
    const root = tempRoot('crap-parity')
    projectAt(root)
    expect(await act(root)).toMatchObject({ code: 0, summary: MEASURE_LINE, errors: [] })
  })

  it('passes when package.json holds no pin', async () => {
    const root = tempRoot('crap-parity')
    projectAt(root)
    writePackage(root, { name: 'consumer', devDependencies: { vitest: '^5.0.0', other: 'github:o/other#v9.9.9' }, scripts: { crap: 'crap-gate check' } })
    expect(await act(root)).toMatchObject({ code: 0, summary: MEASURE_LINE, errors: [] })
  })

  it('passes when the devDependency pin equals the action version', async () => {
    const root = tempRoot('crap-parity')
    projectAt(root)
    writePackage(root, { devDependencies: { 'verifime-crap-gate': gate(TAG) } })
    expect(await act(root)).toMatchObject({ code: 0, summary: MEASURE_LINE, errors: [] })
  })

  it('fails when the devDependency pin differs, naming the file, the found tag and the expected tag, and runs no mode', async () => {
    const root = tempRoot('crap-parity')
    projectAt(root)
    writePackage(root, { devDependencies: { 'verifime-crap-gate': gate(OTHER) } })
    const r = await act(root)
    expect(r).toMatchObject({ code: 1, logs: [], errors: [mismatch('package.json', 'devDependencies.verifime-crap-gate', OTHER)] })
    expect(r.summary).toBe(mismatch('package.json', 'devDependencies.verifime-crap-gate', OTHER))
    expect(readFileSync(path.join(root, 'gh-summary.md'), 'utf8')).toContain('Result: fail')
    expect(() => readFileSync(path.join(root, 'coverage/crap-report.json'))).toThrow()
  })

  it('fails on a dependencies pin, and on the git+https form', async () => {
    const root = tempRoot('crap-parity')
    projectAt(root)
    writePackage(root, { dependencies: { 'verifime-crap-gate': gate(OTHER, 'https') } })
    expect((await act(root)).errors).toEqual([mismatch('package.json', 'dependencies.verifime-crap-gate', OTHER)])
  })

  it('fails a stale npx script beside a correct devDependency, naming the script and not the devDependency', async () => {
    const root = tempRoot('crap-parity')
    projectAt(root)
    writePackage(root, {
      devDependencies: { 'verifime-crap-gate': gate(TAG) },
      scripts: { crap: 'crap-gate check', 'crap:baseline': `npx --yes ${gate(OTHER)} baseline` },
    })
    const r = await act(root)
    expect(r.code).toBe(1)
    expect(r.errors).toEqual([mismatch('package.json', 'scripts.crap:baseline', OTHER)])
  })

  it('reports every stale pin, and passes the ones that match', async () => {
    const root = tempRoot('crap-parity')
    projectAt(root)
    writePackage(root, {
      devDependencies: { 'verifime-crap-gate': gate(OTHER) },
      scripts: { crap: `npx --yes ${gate(OTHER, 'https')} check`, 'crap:measure': `npx --yes ${gate(TAG)} measure` },
    })
    expect((await act(root)).errors).toEqual([
      mismatch('package.json', 'devDependencies.verifime-crap-gate', OTHER),
      mismatch('package.json', 'scripts.crap', OTHER),
    ])
  })

  it('fails closed on a package.json that is not valid JSON', async () => {
    const root = tempRoot('crap-parity')
    projectAt(root)
    writeFileIn(root, 'package.json', '{ "devDependencies": ')
    const r = await act(root)
    expect(r.code).toBe(1)
    expect(r.logs).toEqual([])
    expect(r.errors).toHaveLength(1)
    expect(r.errors[0]).toMatch(/^Cannot check the verifime-crap-gate pin: package\.json is not valid JSON \(/)
  })

  it('fails closed on a package.json that is JSON but not an object', async () => {
    const root = tempRoot('crap-parity')
    projectAt(root)
    writeFileIn(root, 'package.json', '[]')
    expect((await act(root)).errors).toEqual(['Cannot check the verifime-crap-gate pin: package.json is not a JSON object'])
  })

  it('fails closed on a package.json that cannot be read', async () => {
    const root = tempRoot('crap-parity')
    projectAt(root)
    mkdirSync(path.join(root, 'package.json'))
    expect((await act(root)).errors).toEqual(['Cannot check the verifime-crap-gate pin: package.json cannot be read (EISDIR)'])
  })

  describe('with a working-directory', () => {
    it('reads that directory package.json, not the one at the repository root', async () => {
      const root = tempRoot('crap-parity')
      projectAt(root, 'pkg')
      writePackage(root, { devDependencies: { 'verifime-crap-gate': gate(OTHER) } })
      writePackage(root, { devDependencies: { 'verifime-crap-gate': gate(TAG) } }, 'pkg')
      expect(await act(root, { 'working-directory': 'pkg' })).toMatchObject({ code: 0, errors: [] })
    })

    it('fails on the stale pin in that directory, naming it from the workspace root', async () => {
      const root = tempRoot('crap-parity')
      projectAt(root, 'packages/app')
      writePackage(root, { devDependencies: { 'verifime-crap-gate': gate(TAG) } })
      writePackage(root, { devDependencies: { 'verifime-crap-gate': gate(OTHER) } }, 'packages/app')
      const r = await act(root, { 'working-directory': 'packages/app' })
      expect(r.errors).toEqual([mismatch('packages/app/package.json', 'devDependencies.verifime-crap-gate', OTHER)])
    })

    it('names the file relative to the workspace when the working-directory is an absolute path inside it', async () => {
      const root = tempRoot('crap-parity')
      projectAt(root, 'packages/app')
      writePackage(root, { devDependencies: { 'verifime-crap-gate': gate(OTHER) } }, 'packages/app')
      const r = await act(root, { 'working-directory': path.join(root, 'packages/app') })
      expect(r.errors).toEqual([mismatch('packages/app/package.json', 'devDependencies.verifime-crap-gate', OTHER)])
    })

    it('treats a workspace subdirectory whose name starts with two dots as inside the workspace', async () => {
      const root = tempRoot('crap-parity')
      projectAt(root, '..foo')
      writePackage(root, { devDependencies: { 'verifime-crap-gate': gate(OTHER) } }, '..foo')
      const r = await act(root, { 'working-directory': '..foo' }, { GITHUB_ACTIONS: 'true' })
      const text = mismatch('..foo/package.json', 'devDependencies.verifime-crap-gate', OTHER)
      expect(r.errors).toEqual([text, `::error file=..foo/package.json::${text}`])
    })

    it('names the file from the input as given when the working-directory is outside the workspace', async () => {
      const workspace = tempRoot('crap-parity')
      const outside = tempRoot('crap-parity-outside')
      projectAt(outside)
      writePackage(outside, { devDependencies: { 'verifime-crap-gate': gate(OTHER) } })
      const r = await act(workspace, { 'working-directory': outside })
      expect(r.errors).toEqual([mismatch(`${outside}/package.json`, 'devDependencies.verifime-crap-gate', OTHER)])
    })

    it('passes when only the root package.json exists and holds a stale pin', async () => {
      const root = tempRoot('crap-parity')
      projectAt(root, 'pkg')
      writePackage(root, { devDependencies: { 'verifime-crap-gate': gate(OTHER) } })
      expect(await act(root, { 'working-directory': 'pkg' })).toMatchObject({ code: 0, errors: [] })
    })
  })

  describe('annotations', () => {
    it('adds an error annotation on package.json under GitHub Actions, prefixed with the working directory', async () => {
      const root = tempRoot('crap-parity')
      projectAt(root, 'packages/app')
      writePackage(root, { devDependencies: { 'verifime-crap-gate': gate(OTHER) } }, 'packages/app')
      const r = await act(root, { 'working-directory': 'packages/app' }, { GITHUB_ACTIONS: 'true' })
      const text = mismatch('packages/app/package.json', 'devDependencies.verifime-crap-gate', OTHER)
      expect(r.errors).toEqual([text, `::error file=packages/app/package.json::${text}`])
      expect(r.summary).toBe(text)
    })

    it('adds none outside GitHub Actions', async () => {
      const root = tempRoot('crap-parity')
      projectAt(root)
      writePackage(root, { devDependencies: { 'verifime-crap-gate': gate(OTHER) } })
      expect((await act(root)).errors).toHaveLength(1)
    })
  })

  it('runs before every mode', async () => {
    const root = tempRoot('crap-parity')
    projectAt(root)
    writePackage(root, { devDependencies: { 'verifime-crap-gate': gate(OTHER) } })
    for (const mode of ['measure', 'check', 'baseline', 'diff']) {
      expect((await act(root, { mode })).errors).toEqual([mismatch('package.json', 'devDependencies.verifime-crap-gate', OTHER)])
    }
  })
})
