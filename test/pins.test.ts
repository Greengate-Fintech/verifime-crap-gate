import { describe, expect, it } from 'vitest'
import { checkPins } from '../src/pins'
import { tempRoot, writeFileIn } from './helpers/sandbox'

const pkg = (body: unknown): string => {
  const root = tempRoot('crap-pins')
  writeFileIn(root, 'package.json', JSON.stringify(body))
  return root
}

const dep = (tag: string) => ({ devDependencies: { 'verifime-crap-gate': `github:example-org/verifime-crap-gate#${tag}` } })

describe('checkPins compares "v" plus the version, exactly', () => {
  it('passes a prerelease version pinned with its prerelease tag', () => {
    expect(checkPins(pkg(dep('v1.3.0-rc.1')), 'package.json', '1.3.0-rc.1')).toEqual([])
  })

  it('fails the release tag when the action is a prerelease', () => {
    const [problem, ...rest] = checkPins(pkg(dep('v1.3.0')), 'package.json', '1.3.0-rc.1')
    expect(rest).toEqual([])
    expect(problem).toContain('"v1.3.0"')
    expect(problem).toContain('"v1.3.0-rc.1"')
  })

  it('fails a tag with no "v"', () => {
    const [problem] = checkPins(pkg(dep('1.3.0')), 'package.json', '1.3.0')
    expect(problem).toContain('"1.3.0"')
    expect(problem).toContain('"v1.3.0"')
  })

  it('fails a tag that only starts with the expected one', () => {
    expect(checkPins(pkg(dep('v1.3.01')), 'package.json', '1.3.0')).toHaveLength(1)
  })

  it('fails a stale prerelease tag, naming it exactly', () => {
    const [problem, ...rest] = checkPins(pkg(dep('v1.3.0-rc.2')), 'package.json', '1.3.0-rc.1')
    expect(rest).toEqual([])
    expect(problem).toContain('"v1.3.0-rc.2"')
  })

  const SCRIPT_FORMS = (tag: string): Record<string, string> => ({
    a: `npx --yes github:o/verifime-crap-gate#${tag}; echo ok`,
    b: `(npx github:o/verifime-crap-gate#${tag})`,
    c: `npx "github:o/verifime-crap-gate#${tag}" check`,
  })

  it('reads a tag that ends at a quote, a bracket or a command separator in a script', () => {
    expect(checkPins(pkg({ scripts: SCRIPT_FORMS('v1.3.0') }), 'package.json', '1.3.0')).toEqual([])
  })

  it('reports the exact stale tag from each of those script forms, with no trailing punctuation', () => {
    const problems = checkPins(pkg({ scripts: SCRIPT_FORMS('v1.2.9') }), 'package.json', '1.3.0')
    expect(problems).toHaveLength(3)
    problems.forEach((problem) => expect(problem).toContain('pins verifime-crap-gate to "v1.2.9" in'))
  })
})

describe('checkPins tells a pin from a link', () => {
  const script = (text: string) => pkg({ scripts: { open: text } })

  it('does not read a web link with an anchor as a pin', () => {
    expect(checkPins(script('open https://github.com/example-org/verifime-crap-gate#some-anchor'), 'package.json', '1.3.0')).toEqual([])
  })

  it('reads the github: form and the git+https form as pins, with or without .git', () => {
    expect(checkPins(script('npx github:example-org/verifime-crap-gate#v1.2.9 check'), 'package.json', '1.3.0')).toHaveLength(1)
    expect(checkPins(script('npx git+https://github.com/example-org/verifime-crap-gate.git#v1.2.9 check'), 'package.json', '1.3.0')).toHaveLength(1)
    expect(checkPins(script('npx git+https://github.com/example-org/verifime-crap-gate#v1.2.9 check'), 'package.json', '1.3.0')).toHaveLength(1)
  })

  it('reads the owner/repo shorthand as a pin in a dependency value, and not in a script', () => {
    expect(checkPins(pkg({ devDependencies: { x: 'example-org/verifime-crap-gate#v1.2.9' } }), 'package.json', '1.3.0')).toHaveLength(1)
    expect(checkPins(script('see example-org/verifime-crap-gate#v1.2.9'), 'package.json', '1.3.0')).toEqual([])
  })

  it('matches the owner and repository names without regard to case', () => {
    expect(checkPins(pkg({ devDependencies: { x: 'github:Example-Org/Verifime-Crap-Gate#v1.2.9' } }), 'package.json', '1.3.0')).toHaveLength(1)
  })
})

describe('checkPins reads these sections', () => {
  const value = 'github:example-org/verifime-crap-gate#v1.2.9'

  it.each(['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'scripts'])('%s', (section) => {
    const [problem] = checkPins(pkg({ [section]: { 'verifime-crap-gate': value } }), 'package.json', '1.3.0')
    expect(problem).toContain(`in ${section}.verifime-crap-gate`)
  })

  it.each(['overrides', 'resolutions'])('and not %s', (section) => {
    expect(checkPins(pkg({ [section]: { 'verifime-crap-gate': value } }), 'package.json', '1.3.0')).toEqual([])
  })
})

describe('checkPins and a byte order mark', () => {
  it('parses a package.json that starts with a UTF-8 BOM', () => {
    const root = tempRoot('crap-pins')
    writeFileIn(root, 'package.json', `\uFEFF${JSON.stringify(dep('v1.2.9'))}`)
    expect(checkPins(root, 'package.json', '1.3.0')).toHaveLength(1)
    writeFileIn(root, 'package.json', `\uFEFF${JSON.stringify(dep('v1.3.0'))}`)
    expect(checkPins(root, 'package.json', '1.3.0')).toEqual([])
  })
})
