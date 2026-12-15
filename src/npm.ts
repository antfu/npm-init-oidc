// @env node
import type { CommandResult, PlannedPackage } from './types'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_REGISTRY, MIN_NPM_VERSION } from './constants'
import { buildDummyPackageJson, compareSemver, runCommand } from './utils'
import { workflowFileExists } from './workspace'

export async function checkPrerequisites(
  rootDir: string,
  options: {
    workflowFile: string
    skipOidc: boolean
    dryRun: boolean
    registry?: string
  },
): Promise<{ npmUser?: string }> {
  const registry = options.registry ?? DEFAULT_REGISTRY

  if (!options.skipOidc) {
    const npmVersionRes = await runCommand('npm', ['--version'], { capture: true })
    if (npmVersionRes.code !== 0)
      throw new Error('Failed to run `npm --version`. Make sure npm is installed.')

    const npmVersion = npmVersionRes.stdout.trim()
    if (!compareSemver(npmVersion, MIN_NPM_VERSION))
      throw new Error(`npm >= ${MIN_NPM_VERSION.join('.')} is required for \`npm trust\` (found ${npmVersion}). Run \`npm i -g npm@latest\`.`)

    if (!(await workflowFileExists(rootDir, options.workflowFile)))
      throw new Error(`Workflow file not found: .github/workflows/${options.workflowFile}`)
  }

  if (!options.dryRun) {
    const whoamiRes = await runCommand('npm', ['whoami', '--registry', registry], { capture: true })
    if (whoamiRes.code !== 0)
      throw new Error('Not logged in to npm. Run `npm login` first.')
    return {
      npmUser: whoamiRes.stdout.trim(),
    }
  }

  return {}
}

export async function publishDummyPackage(
  item: PlannedPackage,
  options: {
    dummyVersion: string
    registry?: string
    dryRun?: boolean
  },
): Promise<CommandResult> {
  const registry = options.registry ?? DEFAULT_REGISTRY
  const tempDir = await mkdtemp(join(tmpdir(), 'npm-init-oidc-'))
  try {
    const dummyPkg = buildDummyPackageJson(item.pkg, item.name, options.dummyVersion)
    await writeFile(join(tempDir, 'package.json'), `${JSON.stringify(dummyPkg, null, 2)}\n`, 'utf-8')
    await writeFile(
      join(tempDir, 'README.md'),
      `# ${item.name}\n\nPlaceholder package published to initialize npm Trusted Publishing (OIDC).\n`,
      'utf-8',
    )

    const args = [
      'publish',
      '--access',
      'public',
      '--registry',
      registry,
    ]
    if (options.dryRun)
      args.push('--dry-run')

    return await runCommand('npm', args, { cwd: tempDir })
  }
  finally {
    await rm(tempDir, { recursive: true, force: true })
  }
}

export async function configureOidcTrust(
  item: PlannedPackage,
  options: {
    workflowFile: string
    environment?: string
    allowPublish?: boolean
    allowStagePublish?: boolean
    registry?: string
    dryRun?: boolean
  },
): Promise<CommandResult> {
  if (!item.repo)
    throw new Error(`Cannot determine GitHub repository for ${item.name}. Pass --repo <owner/repo> or add "repository" to package.json.`)

  const allowPublish = options.allowPublish ?? true
  const allowStagePublish = options.allowStagePublish ?? true
  if (!allowPublish && !allowStagePublish)
    throw new Error('At least one of allowPublish or allowStagePublish must be enabled.')

  const registry = options.registry ?? DEFAULT_REGISTRY
  const args = [
    'trust',
    'github',
    item.name,
    '--file',
    options.workflowFile,
    '--repository',
    item.repo,
    '--registry',
    registry,
    '--yes',
  ]

  if (allowPublish)
    args.push('--allow-publish')
  if (allowStagePublish)
    args.push('--allow-stage-publish')
  if (options.environment)
    args.push('--environment', options.environment)
  if (options.dryRun)
    args.push('--dry-run')

  return await runCommand('npm', args)
}

export async function disableTokenPublish(
  packageName: string,
  options: {
    registry?: string
    dryRun?: boolean
    onDryRun?: (command: string) => void
  } = {},
): Promise<CommandResult> {
  const registry = options.registry ?? DEFAULT_REGISTRY
  const args = [
    'access',
    'set',
    'mfa=publish',
    packageName,
    '--registry',
    registry,
  ]

  // `npm access` does not honor `--dry-run`, so never invoke it during dry runs.
  if (options.dryRun) {
    options.onDryRun?.(`npm ${args.join(' ')}`)
    return {
      code: 0,
      signal: null,
      stdout: '',
      stderr: '',
    }
  }

  return await runCommand('npm', args)
}
