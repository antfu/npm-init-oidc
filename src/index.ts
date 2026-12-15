// @env node
import type {
  InitOidcLogger,
  InitOidcOptions,
  InitOidcResult,
  PlannedPackage,
} from './types'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  DEFAULT_DELAY_MS,
  DEFAULT_DUMMY_VERSION,
  DEFAULT_REGISTRY,
} from './constants'
import {
  checkPrerequisites,
  configureOidcTrust,
  disableTokenPublish,
  publishDummyPackage,
} from './npm'
import { planPackages, waitForPackageOnRegistry } from './registry'
import { detectGitRepository, detectWorkflowFile, discoverWorkspacePackages } from './workspace'

export * from './constants'
export {
  checkPrerequisites,
  configureOidcTrust,
  disableTokenPublish,
  publishDummyPackage,
} from './npm'
export {
  fetchNpmPackageStatus,
  planPackages,
  resolvePackageAction,
  waitForPackageOnRegistry,
} from './registry'
export type * from './types'
export {
  buildDummyPackageJson,
  compareSemver,
  extractGithubRepo,
  normalizeRepository,
  runCommand,
} from './utils'
export {
  detectGitRepository,
  detectWorkflowFile,
  discoverWorkspacePackages,
  listWorkflowFiles,
  workflowFileExists,
} from './workspace'

const defaultLogger: InitOidcLogger = {
  info: (message: string) => {
    process.stdout.write(`${message}\n`)
  },
  warn: (message: string) => console.warn(message),
  error: (message: string) => console.error(message),
}

interface PhaseContext {
  registry: string
  dummyVersion: string
  workflowFile: string
  environment?: string
  allowPublish: boolean
  allowStagePublish: boolean
  delayMs: number
  dryRun: boolean
  logger: InitOidcLogger
}

async function delayBetweenCalls(dryRun: boolean, delayMs: number, hasMore: boolean): Promise<void> {
  if (!dryRun && delayMs > 0 && hasMore)
    await sleep(delayMs)
}

async function runPublishPhase(
  targets: PlannedPackage[],
  ctx: PhaseContext,
): Promise<{ ok: Set<string>, failed: Set<string> }> {
  const ok = new Set<string>()
  const failed = new Set<string>()

  for (let i = 0; i < targets.length; i++) {
    const item = targets[i]
    ctx.logger.info(`\n==> [${i + 1}/${targets.length}] Publishing dummy ${item.name}@${ctx.dummyVersion}...`)
    const res = await publishDummyPackage(item, {
      dummyVersion: ctx.dummyVersion,
      registry: ctx.registry,
      dryRun: ctx.dryRun,
    })
    if (res.signal)
      throw new Error(`Interrupted by ${res.signal} while publishing ${item.name}.`)

    if (res.code === 0) {
      ok.add(item.name)
    }
    else {
      ctx.logger.error(`Failed to publish dummy package ${item.name} (exit code ${res.code}).`)
      failed.add(item.name)
    }

    await delayBetweenCalls(ctx.dryRun, ctx.delayMs, i < targets.length - 1)
  }

  return { ok, failed }
}

async function runOidcPhase(
  targets: PlannedPackage[],
  publishedOk: Set<string>,
  ctx: PhaseContext,
): Promise<{ ok: Set<string>, failed: Set<string> }> {
  const ok = new Set<string>()
  const failed = new Set<string>()
  if (targets.length === 0)
    return { ok, failed }

  await delayBetweenCalls(ctx.dryRun, ctx.delayMs, publishedOk.size > 0)

  for (let i = 0; i < targets.length; i++) {
    const item = targets[i]
    if (!ctx.dryRun && publishedOk.has(item.name)) {
      const visible = await waitForPackageOnRegistry(item.name, { registry: ctx.registry })
      if (!visible)
        ctx.logger.warn(`Warning: ${item.name} is not visible on registry yet; attempting \`npm trust\` anyway...`)
    }

    ctx.logger.info(`\n==> [${i + 1}/${targets.length}] Configuring GitHub OIDC trust for ${item.name} (${item.repo ?? 'unknown'} / ${ctx.workflowFile})...`)
    const res = await configureOidcTrust(item, {
      workflowFile: ctx.workflowFile,
      environment: ctx.environment,
      allowPublish: ctx.allowPublish,
      allowStagePublish: ctx.allowStagePublish,
      registry: ctx.registry,
      dryRun: ctx.dryRun,
    })
    if (res.signal)
      throw new Error(`Interrupted by ${res.signal} while configuring OIDC for ${item.name}.`)

    if (res.code === 0) {
      ok.add(item.name)
    }
    else {
      ctx.logger.error(`Failed to configure OIDC for ${item.name} (exit code ${res.code}).`)
      failed.add(item.name)
    }

    await delayBetweenCalls(ctx.dryRun, ctx.delayMs, i < targets.length - 1)
  }

  return { ok, failed }
}

async function runDisableTokenPhase(
  targets: PlannedPackage[],
  ctx: PhaseContext,
): Promise<{ ok: string[], failed: string[] }> {
  const ok: string[] = []
  const failed: string[] = []
  if (targets.length === 0)
    return { ok, failed }

  await delayBetweenCalls(ctx.dryRun, ctx.delayMs, true)

  for (let i = 0; i < targets.length; i++) {
    const item = targets[i]
    ctx.logger.info(`\n==> [${i + 1}/${targets.length}] Disabling token publishing for ${item.name} (mfa=publish)...`)
    const res = await disableTokenPublish(item.name, {
      registry: ctx.registry,
      dryRun: ctx.dryRun,
      onDryRun: command => ctx.logger.info(`[dry-run] Would run: ${command}`),
    })
    if (res.signal)
      throw new Error(`Interrupted by ${res.signal} while disabling token publishing for ${item.name}.`)

    if (res.code === 0) {
      ok.push(item.name)
    }
    else {
      ctx.logger.error(`Failed to disable token publishing for ${item.name} (exit code ${res.code}).`)
      failed.push(item.name)
    }

    await delayBetweenCalls(ctx.dryRun, ctx.delayMs, i < targets.length - 1)
  }

  return { ok, failed }
}

async function resolvePlannedPackages(
  cwd: string,
  options: InitOidcOptions,
  defaults: { oidcOnly: boolean, skipOidc: boolean, registry: string },
): Promise<PlannedPackage[]> {
  if (options.plannedPackages)
    return options.plannedPackages

  const packages = await discoverWorkspacePackages(cwd, options.filters)
  const defaultRepo = options.repo ?? await detectGitRepository(cwd)
  return await planPackages(packages, {
    oidcOnly: defaults.oidcOnly,
    skipOidc: defaults.skipOidc,
    repoOverride: options.repo,
    defaultRepo,
    registry: defaults.registry,
  })
}

export async function initOidc(options: InitOidcOptions = {}): Promise<InitOidcResult> {
  const cwd = options.cwd ?? process.cwd()
  const registry = options.registry ?? DEFAULT_REGISTRY
  const dummyVersion = options.dummyVersion ?? DEFAULT_DUMMY_VERSION
  const delayMs = options.delayMs ?? DEFAULT_DELAY_MS
  const oidcOnly = options.oidcOnly ?? false
  const skipOidc = options.skipOidc ?? false
  const allowPublish = options.allowPublish ?? true
  const allowStagePublish = options.allowStagePublish ?? true
  const disableTokens = options.disableTokenPublish ?? true
  const dryRun = options.dryRun ?? false
  const logger = options.logger ?? defaultLogger

  if (oidcOnly && skipOidc)
    throw new Error('Cannot combine oidcOnly and skipOidc.')
  if (!skipOidc && !allowPublish && !allowStagePublish)
    throw new Error('At least one of allowPublish or allowStagePublish must be enabled.')

  const planned = await resolvePlannedPackages(cwd, options, {
    oidcOnly,
    skipOidc,
    registry,
  })
  const toPublish = planned.filter(item => item.action === 'publish-and-oidc' || item.action === 'publish-only')
  const toTrust = skipOidc
    ? []
    : planned.filter(item => item.action === 'publish-and-oidc' || item.action === 'oidc-only')
  const skipped = planned.filter(item => item.action === 'skip').map(item => item.name)

  if (toPublish.length === 0 && toTrust.length === 0) {
    return {
      packages: planned,
      published: [],
      publishFailed: [],
      oidcConfigured: [],
      oidcFailed: [],
      tokenPublishDisabled: [],
      tokenPublishFailed: [],
      skipped,
    }
  }

  const workflowFile = options.workflowFile ?? await detectWorkflowFile(cwd)
  const prereq = await checkPrerequisites(cwd, {
    workflowFile,
    skipOidc,
    dryRun,
    registry,
  })
  if (prereq.npmUser)
    logger.info(`Authenticated on npm as: ${prereq.npmUser}`)

  const ctx: PhaseContext = {
    registry,
    dummyVersion,
    workflowFile,
    environment: options.environment,
    allowPublish,
    allowStagePublish,
    delayMs,
    dryRun,
    logger,
  }

  const publishPhase = await runPublishPhase(toPublish, ctx)
  const oidcTargets = toTrust.filter(item => !publishPhase.failed.has(item.name))
  const oidcPhase = await runOidcPhase(oidcTargets, publishPhase.ok, ctx)

  const lockTargets = disableTokens && !skipOidc
    ? oidcTargets.filter(item => oidcPhase.ok.has(item.name))
    : []
  const lockPhase = await runDisableTokenPhase(lockTargets, ctx)

  return {
    packages: planned,
    published: [...publishPhase.ok],
    publishFailed: [...publishPhase.failed],
    oidcConfigured: [...oidcPhase.ok],
    oidcFailed: [...oidcPhase.failed],
    tokenPublishDisabled: lockPhase.ok,
    tokenPublishFailed: lockPhase.failed,
    skipped,
  }
}
