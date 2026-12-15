// @env node
import type { Buffer } from 'node:buffer'
import type { CommandResult, PackageJson } from './types'
import { spawn } from 'node:child_process'

export function runCommand(
  command: string,
  args: string[],
  options?: { cwd?: string, capture?: boolean },
): Promise<CommandResult> {
  return new Promise((resolvePromise, rejectPromise) => {
    const capture = options?.capture ?? false
    const child = spawn(command, args, {
      cwd: options?.cwd,
      stdio: capture
        ? ['ignore', 'pipe', 'pipe']
        : 'inherit',
    })

    let stdout = ''
    let stderr = ''
    if (capture) {
      child.stdout?.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf-8')
      })
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf-8')
      })
    }

    child.on('error', rejectPromise)
    child.on('close', (code, signal) => {
      resolvePromise({ code, signal, stdout, stderr })
    })
  })
}

export function compareSemver(actual: string, min: readonly [number, number, number]): boolean {
  const parts = actual.trim().split('.').map(n => Number.parseInt(n, 10))
  if (parts.length < 3 || parts.some(Number.isNaN))
    return false
  for (let i = 0; i < 3; i++) {
    if (parts[i] > min[i])
      return true
    if (parts[i] < min[i])
      return false
  }
  return true
}

export function extractGithubRepo(repository: PackageJson['repository']): string | undefined {
  const raw = typeof repository === 'string'
    ? repository
    : repository?.url
  if (!raw)
    return undefined
  const match = raw.match(/github\.com[/:]([^/]+\/[^/.]+)(?:\.git)?\/?$/i)
  return match?.[1]
}

export function normalizeRepository(repository: PackageJson['repository']): PackageJson['repository'] {
  if (!repository || typeof repository === 'string')
    return repository
  if (repository.url && /^https?:\/\/github\.com\/[^/]+\/[^/.]+$/.test(repository.url)) {
    return {
      ...repository,
      url: `git+${repository.url}.git`,
    }
  }
  return repository
}

export function buildDummyPackageJson(
  pkg: PackageJson,
  name: string,
  dummyVersion: string,
): Record<string, unknown> {
  const dummy: Record<string, unknown> = {
    name,
    version: dummyVersion,
    description: pkg.description ?? `Placeholder package for ${name}`,
  }

  const metadataKeys = [
    'author',
    'license',
    'funding',
    'homepage',
    'bugs',
  ] as const
  for (const key of metadataKeys) {
    if (pkg[key] !== undefined)
      dummy[key] = pkg[key]
  }
  if (pkg.repository !== undefined)
    dummy.repository = normalizeRepository(pkg.repository)

  return dummy
}
