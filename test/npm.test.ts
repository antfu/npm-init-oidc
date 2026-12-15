import type { PlannedPackage } from '../src/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const runCommandMock = vi.fn()

vi.mock('../src/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils')>()
  return {
    ...actual,
    runCommand: runCommandMock,
  }
})

const { configureOidcTrust } = await import('../src/npm')

const samplePkg: PlannedPackage = {
  dir: '/tmp/demo',
  dirName: 'demo',
  name: 'npm-init-oidc',
  pkg: { name: 'npm-init-oidc', version: '0.0.0' },
  action: 'publish-and-oidc',
  reason: 'not published yet',
  repo: 'antfu/npm-init-oidc',
}

describe('configureOidcTrust', () => {
  beforeEach(() => {
    runCommandMock.mockReset()
    runCommandMock.mockResolvedValue({
      code: 0,
      signal: null,
      stdout: '',
      stderr: '',
    })
  })

  it('allows both publish and stage publish by default', async () => {
    await configureOidcTrust(samplePkg, { workflowFile: 'release.yml' })

    expect(runCommandMock).toHaveBeenCalledWith('npm', [
      'trust',
      'github',
      'npm-init-oidc',
      '--file',
      'release.yml',
      '--repository',
      'antfu/npm-init-oidc',
      '--registry',
      'https://registry.npmjs.org/',
      '--yes',
      '--allow-publish',
      '--allow-stage-publish',
    ])
  })

  it('supports stage publish only', async () => {
    await configureOidcTrust(samplePkg, {
      workflowFile: 'release.yml',
      allowPublish: false,
      allowStagePublish: true,
    })

    const args = runCommandMock.mock.calls[0]?.[1] as string[]
    expect(args).not.toContain('--allow-publish')
    expect(args).toContain('--allow-stage-publish')
  })

  it('supports publish only', async () => {
    await configureOidcTrust(samplePkg, {
      workflowFile: 'release.yml',
      allowPublish: true,
      allowStagePublish: false,
    })

    const args = runCommandMock.mock.calls[0]?.[1] as string[]
    expect(args).toContain('--allow-publish')
    expect(args).not.toContain('--allow-stage-publish')
  })

  it('throws when both allowPublish and allowStagePublish are disabled', async () => {
    await expect(configureOidcTrust(samplePkg, {
      workflowFile: 'release.yml',
      allowPublish: false,
      allowStagePublish: false,
    })).rejects.toThrow('At least one of allowPublish or allowStagePublish must be enabled.')
  })
})
