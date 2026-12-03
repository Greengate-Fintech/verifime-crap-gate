import { readFileSync } from 'fs'
import path from 'path'

// The action's pin-parity check. A consumer pins the gate twice: in its workflow (`uses: ...@vX.Y.Z`)
// and in its package.json (a devDependency, or an `npx` script). The two must hold one tag, the tag
// of the action that is running. This module reads the package.json and compares.

const PACKAGE_FILE = 'package.json'

/** `verifime-crap-gate#<tag>` in the `github:` and `git+https` forms. The tag ends at white space, a quote or shell punctuation. */
const PIN = /verifime-crap-gate(?:\.git)?#([^\s'"`;|&()<>]+)/g

/** The package.json sections searched: the dependency maps and the scripts. */
const SECTIONS = ['dependencies', 'devDependencies', 'scripts'] as const

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The file's text, `missing` when it does not exist, or a problem when it cannot be read. */
const readPackage = (file: string, shown: string): { text: string } | { missing: true } | { problem: string } => {
  try {
    return { text: readFileSync(file, 'utf8') }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? 'unknown error'
    return code === 'ENOENT' ? { missing: true } : { problem: `${shown} cannot be read (${code})` }
  }
}

type Parsed = { manifest: Record<string, unknown> } | { problem: string }

const parseManifest = (text: string, shown: string): Parsed => {
  try {
    const manifest: unknown = JSON.parse(text)
    return isObject(manifest) ? { manifest } : { problem: `${shown} is not a JSON object` }
  } catch (e) {
    return { problem: `${shown} is not valid JSON (${e instanceof Error ? e.message : String(e)})` }
  }
}

/** Every tag pinned in a string value, in order. */
const tagsIn = (value: string): string[] => [...value.matchAll(PIN)].map((m) => m[1])

const mismatchText = (shown: string, where: string, found: string, expected: string): string =>
  `Pin mismatch: ${shown} pins verifime-crap-gate to "${found}" in ${where}, but this action is "${expected}". ` +
  `Set that pin to "${expected}" so the workflow and package.json hold one tag.`

/** One message per pin that is not `expected`, naming where it sits. */
const mismatches = (manifest: Record<string, unknown>, shown: string, expected: string): string[] =>
  SECTIONS.flatMap((section) => {
    const entries = manifest[section]
    if (!isObject(entries)) return []
    return Object.entries(entries).flatMap(([key, value]) =>
      typeof value !== 'string' ? [] : tagsIn(value).filter((tag) => tag !== expected).map((tag) => mismatchText(shown, `${section}.${key}`, tag, expected)),
    )
  })

/**
 * The messages for the package.json in `dir`, or none when it passes. A missing package.json, and
 * one with no pin, pass. A package.json that cannot be read or parsed fails closed. `shown` is the
 * file's path as the messages name it, and `version` is the running action's version without the `v`.
 */
export const checkPins = (dir: string, shown: string, version: string): string[] => {
  const read = readPackage(path.join(dir, PACKAGE_FILE), shown)
  if ('missing' in read) return []
  const failClosed = (problem: string): string[] => [`Cannot check the verifime-crap-gate pin: ${problem}`]
  if ('problem' in read) return failClosed(read.problem)
  const parsed = parseManifest(read.text, shown)
  return 'problem' in parsed ? failClosed(parsed.problem) : mismatches(parsed.manifest, shown, `v${version}`)
}
