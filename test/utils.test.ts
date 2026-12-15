import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildDummyPackageJson,
  compareSemver,
  detectWorkflowFile,
  discoverWorkspacePackages,
  extractGithubRepo,
  normalizeRepository,
  resolvePackageAction,
} from '../src/index'

describe('compareSemver', () => {
  it('compares major, minor, and patch versions', () => {
    expect(compareSemver('11.15.0', [11, 15, 0])).toBe(true)
    expect(compareSemver('12.2.3', [11, 15, 0])).toBe(true)
    expect(compareSemver('11.14.9', [11, 15, 0])).toBe(false)
    expect(compareSemver('10.99.99', [11, 15, 0])).toBe(false)
    expect(compareSemver('invalid', [11, 15, 0])).toBe(false)
  })
})

describe('extractGithubRepo', () => {
  it('extracts owner/repo from https, git+https, and ssh URLs', () => {
    expect(extractGithubRepo('https://github.com/antfu/npm-init-oidc')).toBe('antfu/npm-init-oidc')
    expect(extractGithubRepo({ type: 'git', url: 'git+https://github.com/slidevjs/slidev.git' })).toBe('slidevjs/slidev')
    expect(extractGithubRepo('git@github.com:antfu/starter-ts.git')).toBe('antfu/starter-ts')
    expect(extractGithubRepo(undefined)).toBeUndefined()
  })
})

describe('normalizeRepository', () => {
  it('normalizes bare https github URLs to git+https://...git', () => {
    expect(normalizeRepository({ type: 'git', url: 'https://github.com/slidevjs/slidev' })).toEqual({
      type: 'git',
      url: 'git+https://github.com/slidevjs/slidev.git',
    })
    expect(normalizeRepository({ type: 'git', url: 'git+https://github.com/slidevjs/slidev.git' })).toEqual({
      type: 'git',
      url: 'git+https://github.com/slidevjs/slidev.git',
    })
  })
})

describe('buildDummyPackageJson', () => {
  it('copies safe metadata and omits scripts and dependencies', () => {
    const dummy = buildDummyPackageJson(
      {
        name: '@scope/pkg',
        version: '1.2.3',
        description: 'My package',
        license: 'MIT',
        repository: { type: 'git', url: 'https://github.com/antfu/example' },
      },
      '@scope/pkg',
      '0.0.0',
    )

    expect(dummy).toEqual({
      name: '@scope/pkg',
      version: '0.0.0',
      description: 'My package',
      license: 'MIT',
      repository: { type: 'git', url: 'git+https://github.com/antfu/example.git' },
    })
  })
})

describe('resolvePackageAction', () => {
  it('plans publish-and-oidc for new packages', () => {
    expect(resolvePackageAction(
      { exists: false },
      { oidcOnly: false, skipOidc: false },
    ).action).toBe('publish-and-oidc')
  })

  it('skips already published packages including dummy versions by default', () => {
    expect(resolvePackageAction(
      { exists: true, latest: '0.0.0' },
      { oidcOnly: false, skipOidc: false },
    ).action).toBe('skip')

    expect(resolvePackageAction(
      { exists: true, latest: '1.0.0' },
      { oidcOnly: false, skipOidc: false },
    ).action).toBe('skip')
  })

  it('handles oidcOnly and skipOidc modes', () => {
    expect(resolvePackageAction(
      { exists: false },
      { oidcOnly: false, skipOidc: true },
    ).action).toBe('publish-only')

    expect(resolvePackageAction(
      { exists: true, latest: '1.0.0' },
      { oidcOnly: true, skipOidc: false },
    ).action).toBe('oidc-only')

    expect(resolvePackageAction(
      { exists: false },
      { oidcOnly: true, skipOidc: false },
    ).action).toBe('skip')
  })
})

describe('discoverWorkspacePackages & detectWorkflowFile', () => {
  const tempDirs: string[] = []

  afterEach(async () => {
    for (const dir of tempDirs.splice(0))
      await rm(dir, { recursive: true, force: true })
  })

  it('discovers public packages from pnpm-workspace.yaml and ignores private ones', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'npm-init-oidc-test-'))
    tempDirs.push(dir)

    await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'monorepo', private: true }))
    await writeFile(join(dir, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n')
    await mkdir(join(dir, 'packages/a'), { recursive: true })
    await mkdir(join(dir, 'packages/b'), { recursive: true })
    await writeFile(join(dir, 'packages/a/package.json'), JSON.stringify({ name: '@demo/a', version: '1.0.0' }))
    await writeFile(join(dir, 'packages/b/package.json'), JSON.stringify({ name: '@demo/b', private: true }))

    const found = await discoverWorkspacePackages(dir)
    expect(found.map(p => p.name)).toEqual(['@demo/a'])
  })

  it('discovers a single public root package', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'npm-init-oidc-test-'))
    tempDirs.push(dir)

    await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'single-pkg', version: '0.1.0' }))

    const found = await discoverWorkspacePackages(dir)
    expect(found.map(p => p.name)).toEqual(['single-pkg'])
  })

  it('detects release.yml workflow when present', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'npm-init-oidc-test-'))
    tempDirs.push(dir)

    await mkdir(join(dir, '.github/workflows'), { recursive: true })
    await writeFile(join(dir, '.github/workflows/ci.yml'), 'name: CI\n')
    await writeFile(join(dir, '.github/workflows/release.yml'), 'name: Release\n')

    expect(await detectWorkflowFile(dir)).toBe('release.yml')
  })
})
