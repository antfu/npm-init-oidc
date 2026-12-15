#!/usr/bin/env node
// @env node
import type { InitOidcResult, PlannedPackage } from './types'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import * as p from '@clack/prompts'
import ansis from 'ansis'
import {
  DEFAULT_DELAY_MS,
  DEFAULT_DUMMY_VERSION,
  DEFAULT_REGISTRY,
  DEFAULT_WORKFLOW_FILE,
} from './constants'
import {
  detectGitRepository,
  detectWorkflowFile,
  discoverWorkspacePackages,
  initOidc,
  listWorkflowFiles,
  planPackages,
} from './index'

interface CliArgs {
  dryRun: boolean
  dummyVersion: string
  workflowFile?: string
  repo?: string
  environment?: string
  allowPublish?: boolean
  allowStagePublish?: boolean
  disableTokenPublish?: boolean
  delayMs: number
  registry: string
  oidcOnly: boolean
  skipOidc: boolean
  yes: boolean
  help: boolean
  filters: string[]
}

interface ResolvedOidcPromptConfig {
  workflowFile?: string
  environment?: string
  allowPublish: boolean
  allowStagePublish: boolean
  disableTokenPublish: boolean
}

type PublishPermissionMode = 'both' | 'stage-only' | 'publish-only'

const USAGE = `Usage: npm-init-oidc [options] [package...]

Publish minimal dummy packages for newly added npm packages and configure
GitHub Actions OIDC trusted publishing.

Arguments:
  package...                   Optional package names or directory names

Options:
  --dry-run                    Preview actions without publishing or mutating npm
  --version <semver>           Dummy package version (default: ${DEFAULT_DUMMY_VERSION})
  --file <workflow>            GitHub Actions workflow filename (default: auto-detected or ${DEFAULT_WORKFLOW_FILE})
  --repo <owner/repo>          GitHub repository (default: inferred from package.json or git remote)
  --env <name>                 GitHub Actions environment name
  --publish                    Allow npm publish (--allow-publish, default: true)
  --no-publish                 Disallow npm publish (stage publish only)
  --stage-publish              Allow staged publish (--allow-stage-publish, default: true)
  --no-stage-publish           Disallow staged publish (publish only)
  --disable-token-publish      Disable token publishing via \`npm access set mfa=publish\` (default: true)
  --no-disable-token-publish   Keep token publishing enabled
  --delay <ms>                 Delay between npm requests in ms (default: ${DEFAULT_DELAY_MS})
  --registry <url>             npm registry URL (default: ${DEFAULT_REGISTRY})
  --oidc-only                  Skip dummy publish and only configure OIDC trust
  --skip-oidc                  Only publish dummy packages without configuring OIDC
  -y, --yes                    Skip interactive prompts and use defaults
  -h, --help                   Show this help message
`

function parseCliArgs(argv: string[]): CliArgs {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    allowNegative: true,
    options: {
      'dry-run': { type: 'boolean', default: false },
      'version': { type: 'string', default: DEFAULT_DUMMY_VERSION },
      'file': { type: 'string' },
      'repo': { type: 'string' },
      'env': { type: 'string' },
      'publish': { type: 'boolean' },
      'allow-publish': { type: 'boolean' },
      'stage-publish': { type: 'boolean' },
      'allow-stage-publish': { type: 'boolean' },
      'disable-token-publish': { type: 'boolean' },
      'delay': {
        type: 'string',
        default: String(DEFAULT_DELAY_MS),
      },
      'registry': { type: 'string', default: DEFAULT_REGISTRY },
      'oidc-only': { type: 'boolean', default: false },
      'skip-oidc': { type: 'boolean', default: false },
      'yes': { type: 'boolean', short: 'y', default: false },
      'help': { type: 'boolean', short: 'h', default: false },
    },
  })

  if (values['oidc-only'] && values['skip-oidc'])
    throw new Error('Cannot combine --oidc-only and --skip-oidc.')

  const allowPublish = values.publish ?? values['allow-publish']
  const allowStagePublish = values['stage-publish'] ?? values['allow-stage-publish']
  if (allowPublish === false && allowStagePublish === false)
    throw new Error('Cannot disable both --publish and --stage-publish.')

  const delayMs = Number(values.delay)
  if (!Number.isFinite(delayMs) || delayMs < 0)
    throw new Error(`Invalid --delay value: ${values.delay}`)

  return {
    dryRun: values['dry-run'],
    dummyVersion: values.version,
    workflowFile: values.file,
    repo: values.repo,
    environment: values.env,
    allowPublish,
    allowStagePublish,
    disableTokenPublish: values['disable-token-publish'],
    delayMs,
    registry: values.registry,
    oidcOnly: values['oidc-only'],
    skipOidc: values['skip-oidc'],
    yes: values.yes,
    help: values.help,
    filters: positionals,
  }
}

function formatActionLabel(item: PlannedPackage): string {
  switch (item.action) {
    case 'publish-and-oidc':
      return ansis.green('publish+oidc')
    case 'publish-only':
      return ansis.green('publish     ')
    case 'oidc-only':
      return ansis.cyan('oidc        ')
    case 'skip':
      return ansis.dim('skip        ')
  }
}

function exitIfCancelled<T>(value: T): Exclude<T, symbol> {
  if (p.isCancel(value)) {
    p.cancel('Cancelled.')
    process.exit(0)
  }
  return value as Exclude<T, symbol>
}

async function resolveWorkflowFile(cwd: string, explicitFile: string | undefined, interactive: boolean): Promise<string> {
  if (explicitFile)
    return explicitFile
  const workflows = await listWorkflowFiles(cwd)
  const detected = await detectWorkflowFile(cwd)
  if (interactive && workflows.length > 1 && !workflows.includes(DEFAULT_WORKFLOW_FILE)) {
    return exitIfCancelled(
      await p.select({
        message: 'GitHub Actions workflow file:',
        initialValue: detected,
        options: workflows.map(file => ({ value: file, label: file })),
      }),
    )
  }
  return detected
}

async function resolveMissingRepos(toTrust: PlannedPackage[], interactive: boolean): Promise<void> {
  const missingRepo = toTrust.filter(item => !item.repo)
  if (missingRepo.length === 0)
    return

  if (!interactive)
    throw new Error(`Cannot infer GitHub repository for: ${missingRepo.map(i => i.name).join(', ')}. Pass --repo <owner/repo>.`)

  const repoInput = exitIfCancelled(
    await p.text({
      message: 'GitHub repository (owner/repo):',
      placeholder: 'owner/repo',
      validate: (value) => {
        if (!value || !/^[^/\s]+\/[^/\s]+$/.test(value.trim()))
          return 'Enter repository in owner/repo format.'
      },
    }),
  ).trim()

  for (const item of missingRepo)
    item.repo = repoInput
}

async function resolvePublishPermissions(
  args: CliArgs,
  interactive: boolean,
): Promise<{ allowPublish: boolean, allowStagePublish: boolean }> {
  if (args.allowPublish !== undefined || args.allowStagePublish !== undefined) {
    return {
      allowPublish: args.allowPublish ?? true,
      allowStagePublish: args.allowStagePublish ?? true,
    }
  }

  if (!interactive) {
    return {
      allowPublish: true,
      allowStagePublish: true,
    }
  }

  const mode = exitIfCancelled(
    await p.select<PublishPermissionMode>({
      message: 'Publish permissions:',
      initialValue: 'both',
      options: [
        {
          value: 'both',
          label: 'Allow publish and stage publish',
          hint: '--allow-publish --allow-stage-publish',
        },
        {
          value: 'stage-only',
          label: 'Stage publish only',
          hint: '--allow-stage-publish',
        },
        {
          value: 'publish-only',
          label: 'Publish only',
          hint: '--allow-publish',
        },
      ],
    }),
  )

  return {
    allowPublish: mode !== 'stage-only',
    allowStagePublish: mode !== 'publish-only',
  }
}

function formatPublishPermissions(allowPublish: boolean, allowStagePublish: boolean): string {
  if (allowPublish && allowStagePublish)
    return 'publish & stage publish'
  if (allowStagePublish)
    return 'stage publish only'
  return 'publish only'
}

async function promptOidcConfig(
  cwd: string,
  args: CliArgs,
  toTrust: PlannedPackage[],
  interactive: boolean,
): Promise<ResolvedOidcPromptConfig> {
  if (args.skipOidc) {
    return {
      allowPublish: false,
      allowStagePublish: false,
      disableTokenPublish: false,
    }
  }

  const workflowFile = await resolveWorkflowFile(cwd, args.workflowFile, interactive)

  let environment = args.environment
  if (environment === undefined && interactive) {
    const envInput = exitIfCancelled(
      await p.text({
        message: 'GitHub Actions environment (leave empty for none):',
        placeholder: 'e.g. production, release',
      }),
    )
    environment = envInput.trim() || undefined
  }

  const { allowPublish, allowStagePublish } = await resolvePublishPermissions(args, interactive)

  const disableTokenPublish = args.disableTokenPublish ?? (
    interactive
      ? exitIfCancelled(
          await p.confirm({
            message: 'Disable token publishing (`npm access set mfa=publish`)?',
            initialValue: true,
          }),
        )
      : true
  )

  await resolveMissingRepos(toTrust, interactive)

  return {
    workflowFile,
    environment,
    allowPublish,
    allowStagePublish,
    disableTokenPublish,
  }
}

async function confirmExecution(
  publishCount: number,
  trustCount: number,
  lockCount: number,
): Promise<boolean> {
  const parts: string[] = []
  if (publishCount > 0)
    parts.push(`${publishCount} dummy publish(es)`)
  if (trustCount > 0)
    parts.push(`${trustCount} OIDC setup(s)`)
  if (lockCount > 0)
    parts.push(`${lockCount} token-publish lock(s)`)

  return exitIfCancelled(
    await p.confirm({
      message: `Proceed with ${parts.join(', ')}?`,
      initialValue: true,
    }),
  )
}

function printSummary(
  result: InitOidcResult,
  counts: { toPublish: number, toTrust: number, skipOidc: boolean, disableTokenPublish: boolean },
): void {
  const lines = ['\n=== Summary ===']
  if (counts.toPublish > 0)
    lines.push(`Dummy published:        ${result.published.length}/${counts.toPublish}`)
  if (!counts.skipOidc)
    lines.push(`OIDC configured:        ${result.oidcConfigured.length}/${counts.toTrust - result.publishFailed.length}`)
  if (!counts.skipOidc && counts.disableTokenPublish)
    lines.push(`Token publish disabled: ${result.tokenPublishDisabled.length}/${result.oidcConfigured.length}`)
  if (result.skipped.length > 0)
    lines.push(`Skipped:                ${result.skipped.length}`)
  process.stdout.write(`${lines.join('\n')}\n`)

  const accessPackages = [
    ...new Set([
      ...result.oidcConfigured,
      ...result.published,
    ]),
  ]
  if (accessPackages.length > 0) {
    process.stdout.write('\nAccess pages:\n')
    for (const name of accessPackages)
      process.stdout.write(`  - https://www.npmjs.com/package/${name}/access\n`)
  }

  if (result.oidcConfigured.length > 0) {
    process.stdout.write(
      `\n${ansis.yellow('Tip: You will need to publish a new version with OIDC to validate the setup.')}\n`,
    )
  }

  const hasFailures = result.publishFailed.length > 0
    || result.oidcFailed.length > 0
    || result.tokenPublishFailed.length > 0

  if (!hasFailures) {
    p.outro(ansis.green('Done!'))
    return
  }

  if (result.publishFailed.length > 0)
    console.error(`\nPublish failed:       ${result.publishFailed.join(', ')}`)
  if (result.oidcFailed.length > 0)
    console.error(`OIDC failed:          ${result.oidcFailed.join(', ')}`)
  if (result.tokenPublishFailed.length > 0)
    console.error(`Token lock failed:    ${result.tokenPublishFailed.join(', ')}`)
  process.exitCode = 1
  p.outro(ansis.red('Finished with errors.'))
}

async function discoverAndPlan(cwd: string, args: CliArgs): Promise<PlannedPackage[] | undefined> {
  const packages = await discoverWorkspacePackages(cwd, args.filters)
  if (packages.length === 0) {
    process.stdout.write(`${ansis.dim('No public packages found. Nothing to do.')}\n`)
    return undefined
  }

  const spinner = p.spinner()
  spinner.start(`Checking npm registry status for ${packages.length} package(s)...`)
  try {
    const defaultRepo = args.repo ?? await detectGitRepository(cwd)
    const planned = await planPackages(packages, {
      oidcOnly: args.oidcOnly,
      skipOidc: args.skipOidc,
      repoOverride: args.repo,
      defaultRepo,
      registry: args.registry,
    })
    spinner.stop(`Checked ${packages.length} package(s) on npm.`)
    return planned
  }
  catch (error) {
    spinner.stop('Registry check failed.')
    throw error
  }
}

function logResolvedConfig(
  args: CliArgs,
  config: ResolvedOidcPromptConfig,
): void {
  const summaryLines = [`Dummy version:         ${args.dummyVersion}`]
  if (!args.skipOidc) {
    summaryLines.push(
      `Workflow:              .github/workflows/${config.workflowFile}`,
      `Environment:           ${config.environment ?? '(none)'}`,
      `Publish permissions:   ${formatPublishPermissions(config.allowPublish, config.allowStagePublish)}`,
      `Disable token publish: ${config.disableTokenPublish ? 'yes' : 'no'}`,
    )
  }
  p.log.info(summaryLines.join('\n'))

  if (!args.dryRun) {
    p.log.message(
      ansis.dim('Tip: On the first npm 2FA browser prompt, enable "Skip 2FA for 5 minutes"\nso the remaining publish / trust / access commands run without repeating 2FA.'),
    )
  }
}

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const args = parseCliArgs(argv)
  if (args.help) {
    process.stdout.write(USAGE)
    return
  }

  const cwd = process.cwd()
  const planned = await discoverAndPlan(cwd, args)
  if (!planned)
    return

  const toPublish = planned.filter(item => item.action === 'publish-and-oidc' || item.action === 'publish-only')
  const toTrust = args.skipOidc
    ? []
    : planned.filter(item => item.action === 'publish-and-oidc' || item.action === 'oidc-only')

  // Exit immediately when there are no packages to publish or configure
  if (toPublish.length === 0 && toTrust.length === 0) {
    process.stdout.write(`${ansis.dim(`All ${planned.length} package(s) are already published on npm. Nothing to do.`)}\n`)
    return
  }

  const titleSuffix = args.dryRun
    ? ansis.yellow(' (dry-run)')
    : ''
  p.intro(`${ansis.bold('npm-init-oidc')}${titleSuffix}`)

  const planLines = planned.map(item => `  [${formatActionLabel(item)}] ${ansis.bold(item.name)} ${ansis.dim(`- ${item.reason}`)}`)
  p.log.message(planLines.join('\n'))

  const interactive = Boolean(process.stdin.isTTY) && !args.yes
  const config = await promptOidcConfig(cwd, args, toTrust, interactive)
  logResolvedConfig(args, config)

  if (interactive && !args.dryRun) {
    const lockCount = config.disableTokenPublish
      ? toTrust.length
      : 0
    const ok = await confirmExecution(toPublish.length, toTrust.length, lockCount)
    if (!ok) {
      p.cancel('Aborted.')
      return
    }
  }

  const result = await initOidc({
    cwd,
    plannedPackages: planned,
    registry: args.registry,
    dummyVersion: args.dummyVersion,
    workflowFile: config.workflowFile,
    environment: config.environment,
    allowPublish: config.allowPublish,
    allowStagePublish: config.allowStagePublish,
    disableTokenPublish: config.disableTokenPublish,
    delayMs: args.delayMs,
    oidcOnly: args.oidcOnly,
    skipOidc: args.skipOidc,
    dryRun: args.dryRun,
  })

  printSummary(result, {
    toPublish: toPublish.length,
    toTrust: toTrust.length,
    skipOidc: args.skipOidc,
    disableTokenPublish: config.disableTokenPublish,
  })
}

function isMainModule(): boolean {
  const entry = process.argv[1]
  if (!entry)
    return false
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))
  }
  catch {
    return false
  }
}

if (isMainModule()) {
  runCli().catch((error: unknown) => {
    const message = error instanceof Error
      ? error.message
      : String(error)
    p.log.error(message)
    process.exitCode = 1
  })
}
