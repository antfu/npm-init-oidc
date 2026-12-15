export interface PackageJson {
  name?: string
  version?: string
  private?: boolean
  description?: string
  author?: string | Record<string, string>
  license?: string
  funding?: string | Record<string, string> | Array<string | Record<string, string>>
  homepage?: string
  repository?: string | { type?: string, url?: string, directory?: string }
  bugs?: string | { url?: string, email?: string }
  workspaces?: string[] | { packages?: string[] }
}

export interface WorkspacePackage {
  dir: string
  dirName: string
  name: string
  pkg: PackageJson
}

export interface RegistryPackageStatus {
  exists: boolean
  latest?: string
}

export type PackageAction = 'publish-and-oidc' | 'publish-only' | 'oidc-only' | 'skip'

export interface PlannedPackage extends WorkspacePackage {
  action: PackageAction
  reason: string
  repo?: string
}

export interface CommandResult {
  code: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
}

export interface PlanOptions {
  oidcOnly?: boolean
  skipOidc?: boolean
  repoOverride?: string
  defaultRepo?: string
  registry?: string
}

export interface InitOidcOptions {
  cwd?: string
  filters?: string[]
  plannedPackages?: PlannedPackage[]
  registry?: string
  dummyVersion?: string
  workflowFile?: string
  repo?: string
  environment?: string
  allowPublish?: boolean
  allowStagePublish?: boolean
  disableTokenPublish?: boolean
  delayMs?: number
  oidcOnly?: boolean
  skipOidc?: boolean
  dryRun?: boolean
  logger?: InitOidcLogger
}

export interface InitOidcLogger {
  info: (message: string) => void
  warn: (message: string) => void
  error: (message: string) => void
}

export interface InitOidcResult {
  packages: PlannedPackage[]
  published: string[]
  publishFailed: string[]
  oidcConfigured: string[]
  oidcFailed: string[]
  tokenPublishDisabled: string[]
  tokenPublishFailed: string[]
  skipped: string[]
}
