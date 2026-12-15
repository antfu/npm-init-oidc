import type { PlannedPackage } from '../src/types'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const selectMock = vi.fn()
const textMock = vi.fn()
const confirmMock = vi.fn()
const initOidcMock = vi.fn()
const discoverWorkspacePackagesMock = vi.fn()
const planPackagesMock = vi.fn()
const detectGitRepositoryMock = vi.fn()
const detectWorkflowFileMock = vi.fn()
const listWorkflowFilesMock = vi.fn()

vi.mock('@clack/prompts', () => ({
  intro: vi.fn(),
  outro: vi.fn(),
  cancel: vi.fn(),
  isCancel: () => false,
  select: selectMock,
  text: textMock,
  confirm: confirmMock,
  spinner: () => ({
    start: vi.fn(),
    stop: vi.fn(),
  }),
  log: {
    info: vi.fn(),
    message: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('../src/index', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/index')>()
  return {
    ...actual,
    initOidc: initOidcMock,
    discoverWorkspacePackages: discoverWorkspacePackagesMock,
    planPackages: planPackagesMock,
    detectGitRepository: detectGitRepositoryMock,
    detectWorkflowFile: detectWorkflowFileMock,
    listWorkflowFiles: listWorkflowFilesMock,
  }
})

const { runCli } = await import('../src/cli')

const samplePlanned: PlannedPackage[] = [
  {
    dir: '/tmp/demo',
    dirName: 'demo',
    name: 'npm-init-oidc',
    pkg: { name: 'npm-init-oidc', version: '0.0.0' },
    action: 'publish-and-oidc',
    reason: 'not published yet',
    repo: 'antfu/npm-init-oidc',
  },
]

describe('runCli', () => {
  let stdoutChunks: string[]
  let writeSpy: ReturnType<typeof vi.spyOn>
  const originalIsTTY = process.stdin.isTTY

  beforeEach(() => {
    stdoutChunks = []
    writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      stdoutChunks.push(String(chunk))
      return true
    })

    selectMock.mockReset()
    textMock.mockReset()
    confirmMock.mockReset()
    initOidcMock.mockReset()
    discoverWorkspacePackagesMock.mockReset()
    planPackagesMock.mockReset()
    detectGitRepositoryMock.mockReset()
    detectWorkflowFileMock.mockReset()
    listWorkflowFilesMock.mockReset()

    discoverWorkspacePackagesMock.mockResolvedValue(samplePlanned)
    planPackagesMock.mockResolvedValue(samplePlanned)
    detectGitRepositoryMock.mockResolvedValue('antfu/npm-init-oidc')
    detectWorkflowFileMock.mockResolvedValue('release.yml')
    listWorkflowFilesMock.mockResolvedValue(['release.yml'])
    initOidcMock.mockResolvedValue({
      packages: samplePlanned,
      published: ['npm-init-oidc'],
      publishFailed: [],
      oidcConfigured: ['npm-init-oidc'],
      oidcFailed: [],
      tokenPublishDisabled: ['npm-init-oidc'],
      tokenPublishFailed: [],
      skipped: [],
    })
  })

  afterEach(() => {
    writeSpy.mockRestore()
    Object.defineProperty(process.stdin, 'isTTY', {
      value: originalIsTTY,
      configurable: true,
    })
  })

  it('defaults to allowing publish and stage publish and prints access links and OIDC tip', async () => {
    await runCli(['--yes'])

    expect(initOidcMock).toHaveBeenCalledWith(expect.objectContaining({
      allowPublish: true,
      allowStagePublish: true,
    }))

    const output = stdoutChunks.join('')
    expect(output).toContain('https://www.npmjs.com/package/npm-init-oidc/access')
    expect(output).toContain('publish a new version with OIDC to validate the setup')
  })

  it('prompts publish permissions as a 3-option select list with default both', async () => {
    Object.defineProperty(process.stdin, 'isTTY', {
      value: true,
      configurable: true,
    })
    textMock.mockResolvedValue('')
    selectMock.mockResolvedValue('stage-only')
    confirmMock.mockResolvedValue(true)

    await runCli([])

    expect(selectMock).toHaveBeenCalledWith(expect.objectContaining({
      initialValue: 'both',
      options: [
        expect.objectContaining({ value: 'both', label: 'Allow publish and stage publish' }),
        expect.objectContaining({ value: 'stage-only', label: 'Stage publish only' }),
        expect.objectContaining({ value: 'publish-only', label: 'Publish only' }),
      ],
    }))
    expect(initOidcMock).toHaveBeenCalledWith(expect.objectContaining({
      allowPublish: false,
      allowStagePublish: true,
    }))
  })

  it('supports publish-only selection from interactive list', async () => {
    Object.defineProperty(process.stdin, 'isTTY', {
      value: true,
      configurable: true,
    })
    textMock.mockResolvedValue('')
    selectMock.mockResolvedValue('publish-only')
    confirmMock.mockResolvedValue(true)

    await runCli([])

    expect(initOidcMock).toHaveBeenCalledWith(expect.objectContaining({
      allowPublish: true,
      allowStagePublish: false,
    }))
  })

  it('rejects disabling both --publish and --stage-publish', async () => {
    await expect(runCli(['--yes', '--no-publish', '--no-stage-publish']))
      .rejects
      .toThrow('Cannot disable both --publish and --stage-publish.')
  })
})
