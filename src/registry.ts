// @env node
import type {
  PackageAction,
  PlannedPackage,
  PlanOptions,
  RegistryPackageStatus,
  WorkspacePackage,
} from './types'
import { setTimeout as sleep } from 'node:timers/promises'
import { DEFAULT_REGISTRY } from './constants'
import { extractGithubRepo } from './utils'

export async function fetchNpmPackageStatus(
  name: string,
  registry: string = DEFAULT_REGISTRY,
): Promise<RegistryPackageStatus> {
  const base = registry.endsWith('/')
    ? registry
    : `${registry}/`
  const url = `${base}${encodeURIComponent(name)}`
  const res = await fetch(url, {
    headers: {
      'Accept': 'application/vnd.npm.install-v1+json',
      'Cache-Control': 'no-cache',
    },
  })

  if (res.status === 404)
    return { exists: false }

  if (!res.ok)
    throw new Error(`Failed to query npm registry for ${name}: HTTP ${res.status} ${res.statusText}`)

  const data = await res.json() as { 'dist-tags'?: Record<string, string> }
  return {
    exists: true,
    latest: data['dist-tags']?.latest,
  }
}

export async function waitForPackageOnRegistry(
  name: string,
  options?: { registry?: string, timeoutMs?: number, pollIntervalMs?: number },
): Promise<boolean> {
  const registry = options?.registry ?? DEFAULT_REGISTRY
  const timeoutMs = options?.timeoutMs ?? 20_000
  const pollIntervalMs = options?.pollIntervalMs ?? 2000
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    try {
      const status = await fetchNpmPackageStatus(name, registry)
      if (status.exists)
        return true
    }
    catch {
      // Retry until timeout
    }
    await sleep(pollIntervalMs)
  }
  return false
}

export function resolvePackageAction(
  status: RegistryPackageStatus,
  options: { oidcOnly: boolean, skipOidc: boolean },
): { action: PackageAction, reason: string } {
  if (options.oidcOnly) {
    if (!status.exists) {
      return {
        action: 'skip',
        reason: 'not published on npm yet (required for --oidc-only)',
      }
    }
    return {
      action: 'oidc-only',
      reason: `already on npm (${status.latest ?? 'unknown'})`,
    }
  }

  if (!status.exists) {
    return {
      action: options.skipOidc ? 'publish-only' : 'publish-and-oidc',
      reason: 'not on npm (new package)',
    }
  }

  return {
    action: 'skip',
    reason: `already published (${status.latest ?? 'unknown'})`,
  }
}

export async function planPackages(
  packages: WorkspacePackage[],
  options: PlanOptions = {},
): Promise<PlannedPackage[]> {
  const oidcOnly = options.oidcOnly ?? false
  const skipOidc = options.skipOidc ?? false
  const registry = options.registry ?? DEFAULT_REGISTRY

  return await Promise.all(
    packages.map(async (item) => {
      const status = await fetchNpmPackageStatus(item.name, registry)
      const { action, reason } = resolvePackageAction(status, {
        oidcOnly,
        skipOidc,
      })
      const repo = options.repoOverride ?? extractGithubRepo(item.pkg.repository) ?? options.defaultRepo
      return {
        ...item,
        action,
        reason,
        repo,
      }
    }),
  )
}
