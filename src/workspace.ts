// @env node
import type { PackageJson, WorkspacePackage } from './types'
import { access, readdir, readFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { glob } from 'tinyglobby'
import { parse as parseYaml } from 'yaml'
import { DEFAULT_WORKFLOW_FILE } from './constants'
import { extractGithubRepo, runCommand } from './utils'

async function readJsonFile<T>(filePath: string): Promise<T | undefined> {
  try {
    const content = await readFile(filePath, 'utf-8')
    return JSON.parse(content) as T
  }
  catch {
    return undefined
  }
}

async function readWorkspacePatterns(rootDir: string): Promise<string[] | undefined> {
  const pnpmWorkspacePath = join(rootDir, 'pnpm-workspace.yaml')
  try {
    const content = await readFile(pnpmWorkspacePath, 'utf-8')
    const parsed = parseYaml(content) as { packages?: unknown } | null
    if (Array.isArray(parsed?.packages)) {
      const patterns = parsed.packages.filter((p): p is string => typeof p === 'string')
      if (patterns.length > 0)
        return patterns
    }
  }
  catch {
    // Not a pnpm workspace
  }

  const rootPkg = await readJsonFile<PackageJson>(join(rootDir, 'package.json'))
  if (Array.isArray(rootPkg?.workspaces))
    return rootPkg.workspaces
  if (Array.isArray(rootPkg?.workspaces?.packages))
    return rootPkg.workspaces.packages

  return undefined
}

function toPackageJsonGlobs(patterns: string[]): string[] {
  return patterns.map((pattern) => {
    const negated = pattern.startsWith('!')
    const cleaned = (negated
      ? pattern.slice(1)
      : pattern).replace(/\/+$/, '')
    const withPkg = cleaned.endsWith('package.json')
      ? cleaned
      : `${cleaned}/package.json`
    return negated
      ? `!${withPkg}`
      : withPkg
  })
}

export async function discoverWorkspacePackages(
  rootDir: string,
  filters: string[] = [],
): Promise<WorkspacePackage[]> {
  const absRoot = resolve(rootDir)
  const seenDirs = new Set<string>()
  const packages: WorkspacePackage[] = []

  const addIfPublic = async (pkgPath: string): Promise<void> => {
    const dir = resolve(dirname(pkgPath))
    if (seenDirs.has(dir))
      return
    seenDirs.add(dir)

    const pkg = await readJsonFile<PackageJson>(pkgPath)
    if (!pkg || pkg.private || !pkg.name)
      return

    const rel = relative(absRoot, dir)
    packages.push({
      dir,
      dirName: rel
        ? basename(dir)
        : '.',
      name: pkg.name,
      pkg,
    })
  }

  // Always check root package.json (for single-package repos or root public packages)
  await addIfPublic(join(absRoot, 'package.json'))

  const patterns = await readWorkspacePatterns(absRoot)
  if (patterns && patterns.length > 0) {
    const matches = await glob(toPackageJsonGlobs(patterns), {
      cwd: absRoot,
      absolute: true,
      ignore: ['**/node_modules/**', '**/dist/**'],
    })
    for (const match of matches.sort((a, b) => a.localeCompare(b)))
      await addIfPublic(match)
  }
  else {
    // Fallback: check packages/*/package.json if present
    const matches = await glob(['packages/*/package.json'], {
      cwd: absRoot,
      absolute: true,
      ignore: ['**/node_modules/**', '**/dist/**'],
    })
    for (const match of matches.sort((a, b) => a.localeCompare(b)))
      await addIfPublic(match)
  }

  packages.sort((a, b) => a.name.localeCompare(b.name))

  if (filters.length === 0)
    return packages

  const filterSet = new Set(filters)
  const matched = packages.filter(p => filterSet.has(p.name) || filterSet.has(p.dirName))
  const unknown = filters.filter(f => !packages.some(p => p.name === f || p.dirName === f))
  if (unknown.length > 0)
    throw new Error(`Unknown or private package(s): ${unknown.join(', ')}`)

  return matched
}

export async function listWorkflowFiles(rootDir: string): Promise<string[]> {
  const workflowsDir = resolve(rootDir, '.github/workflows')
  try {
    const entries = await readdir(workflowsDir, { withFileTypes: true })
    return entries
      .filter(e => e.isFile() && /\.ya?ml$/i.test(e.name))
      .map(e => e.name)
      .sort((a, b) => a.localeCompare(b))
  }
  catch {
    return []
  }
}

export async function detectWorkflowFile(rootDir: string): Promise<string> {
  const files = await listWorkflowFiles(rootDir)
  if (files.includes(DEFAULT_WORKFLOW_FILE))
    return DEFAULT_WORKFLOW_FILE
  if (files.includes('release.yaml'))
    return 'release.yaml'

  const publishMatch = files.find(f => /release|publish/i.test(f))
  if (publishMatch)
    return publishMatch

  return files[0] ?? DEFAULT_WORKFLOW_FILE
}

export async function workflowFileExists(rootDir: string, workflowFile: string): Promise<boolean> {
  try {
    await access(resolve(rootDir, '.github/workflows', workflowFile))
    return true
  }
  catch {
    return false
  }
}

export async function detectGitRepository(rootDir: string): Promise<string | undefined> {
  const rootPkg = await readJsonFile<PackageJson>(join(resolve(rootDir), 'package.json'))
  const fromPkg = extractGithubRepo(rootPkg?.repository)
  if (fromPkg)
    return fromPkg

  const res = await runCommand('git', ['remote', 'get-url', 'origin'], {
    cwd: rootDir,
    capture: true,
  })
  if (res.code === 0)
    return extractGithubRepo(res.stdout.trim())

  return undefined
}
