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

  it('reads a tag that ends at a quote, a bracket or a command separator in a script', () => {
    const scripts = { a: 'npx --yes github:o/verifime-crap-gate#v1.3.0; echo ok', b: '(npx github:o/verifime-crap-gate#v1.3.0)', c: 'npx "github:o/verifime-crap-gate#v1.3.0" check' }
    expect(checkPins(pkg({ scripts }), 'package.json', '1.3.0')).toEqual([])
  })
})
