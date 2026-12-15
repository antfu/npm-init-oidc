# npm-init-oidc

[![npm version][npm-version-src]][npm-version-href]
[![npm downloads][npm-downloads-src]][npm-downloads-href]
[![bundle][bundle-src]][bundle-href]
[![JSDocs][jsdocs-src]][jsdocs-href]
[![License][license-src]][license-href]

Publish minimal dummy packages for newly added npm packages and configure GitHub Actions OIDC trusted publishing (`npm trust github`).

## Why?

[npm Trusted Publishing (OIDC)](https://docs.npmjs.com/trusted-publishers) requires a package to already exist on npm before you can link a GitHub Actions workflow as a trusted publisher.

In single-package repos or monorepos, `npm-init-oidc`:

1. Discovers public packages (supports single-package repos, `pnpm-workspace.yaml`, and `package.json` `workspaces`).
2. Checks npm and exits immediately if there are no new packages to publish or configure.
3. Interactively asks for:
   - GitHub Actions environment (optional)
   - Publish permissions: allow publish and stage publish (default), stage publish only, or publish only
   - Disable token publishing (`npm access set mfa=publish`, default: `true`)
4. Publishes a minimal `0.0.0` placeholder package from a temporary directory (no `scripts` or `dependencies`).
5. Waits for registry visibility, configures `npm trust github`, and locks out token publishing while keeping OIDC enabled.

## Usage

Requires `npm >= 11.15.0` and an authenticated npm session (`npm login`).

```bash
# Run in any single-package repo or monorepo
npx npm-init-oidc

# Preview without publishing or changing npm settings
npx npm-init-oidc --dry-run

# Target specific package(s) by name or directory
npx npm-init-oidc @scope/pkg-a pkg-b

# Non-interactive with flags
npx npm-init-oidc --yes --file release.yml --env release
```

### Options

| Option | Description | Default |
| --- | --- | --- |
| `--dry-run` | Preview actions without publishing or mutating npm | `false` |
| `--version <semver>` | Dummy package version | `0.0.0` |
| `--file <workflow>` | GitHub Actions workflow filename in `.github/workflows/` | Auto-detected (`release.yml`) |
| `--repo <owner/repo>` | GitHub repository | Inferred from `package.json` / git remote |
| `--env <name>` | Optional GitHub Actions environment name | Prompted (empty) |
| `--publish` / `--no-publish` | Allow npm publish (`--allow-publish`) | Prompted (`true`) |
| `--stage-publish` / `--no-stage-publish` | Allow staged publish (`--allow-stage-publish`) | Prompted (`true`) |
| `--disable-token-publish` / `--no-disable-token-publish` | Run `npm access set mfa=publish` after OIDC setup | Prompted (`true`) |
| `--delay <ms>` | Delay between npm requests in ms | `2000` |
| `--registry <url>` | npm registry URL | `https://registry.npmjs.org/` |
| `--oidc-only` | Skip dummy publish and only configure OIDC trust | `false` |
| `--skip-oidc` | Only publish dummy packages without configuring OIDC | `false` |
| `-y, --yes` | Skip interactive prompts and use defaults | `false` |

## Programmatic API

```ts
import { initOidc } from 'npm-init-oidc'

const result = await initOidc({
  cwd: process.cwd(),
  workflowFile: 'release.yml',
  environment: 'production',
  allowPublish: true,
  allowStagePublish: true,
  disableTokenPublish: true,
  dryRun: true,
})
```

## Sponsors

<p align="center">
  <a href="https://cdn.jsdelivr.net/gh/antfu/static/sponsors.svg">
    <img src="https://cdn.jsdelivr.net/gh/antfu/static/sponsors.svg" alt="Sponsors"/>
  </a>
</p>

## License

[MIT](./LICENSE.md) License © [Anthony Fu](https://github.com/antfu)

<!-- Badges -->

[npm-version-src]: https://img.shields.io/npm/v/npm-init-oidc?style=flat&colorA=080f12&colorB=1fa669
[npm-version-href]: https://npmx.dev/package/npm-init-oidc
[npm-downloads-src]: https://img.shields.io/npm/dm/npm-init-oidc?style=flat&colorA=080f12&colorB=1fa669
[npm-downloads-href]: https://npmx.dev/package/npm-init-oidc
[bundle-src]: https://img.shields.io/bundlephobia/minzip/npm-init-oidc?style=flat&colorA=080f12&colorB=1fa669&label=minzip
[bundle-href]: https://bundlephobia.com/result?p=npm-init-oidc
[license-src]: https://img.shields.io/github/license/antfu/npm-init-oidc.svg?style=flat&colorA=080f12&colorB=1fa669
[license-href]: https://github.com/antfu/npm-init-oidc/blob/main/LICENSE.md
[jsdocs-src]: https://img.shields.io/badge/jsdocs-reference-080f12?style=flat&colorA=080f12&colorB=1fa669
[jsdocs-href]: https://www.jsdocs.io/package/npm-init-oidc
