# ValidYML VSCode Extension

[![CI](https://github.com/Sonichigo/validYML/actions/workflows/ci.yml/badge.svg)](https://github.com/Sonichigo/validYML/actions/workflows/ci.yml)
[![Marketplace version](https://img.shields.io/visual-studio-marketplace/v/Sonichigo.validyml)](https://marketplace.visualstudio.com/items?itemName=Sonichigo.validyml)
[![Installs](https://img.shields.io/visual-studio-marketplace/i/Sonichigo.validyml)](https://marketplace.visualstudio.com/items?itemName=Sonichigo.validyml)
[![License](https://img.shields.io/github/license/Sonichigo/validYML)](./LICENSE)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](./CONTRIBUTING.md)

![validYML flagging problems in a Kubernetes manifest, an MCP config and an sbxenv.yaml in VS Code](media/demo.gif)

*Recorded in VS Code with the extension loaded: a Kubernetes Deployment, an MCP config and an `sbxenv.yaml`.*

## Overview
ValidYML is a VS Code extension that validates Kubernetes manifests, Docker Compose files, MCP (Model Context Protocol) client configs, and Docker Sandboxes env files (`sbxenv.yaml`) as you edit them, and can clean up Kubernetes YAML in one command.

## Features

### 1. Kubernetes Validation
- Required fields: `kind`, `apiVersion`, `metadata.name`
- Containers and init containers in Pods and in templated workloads (Deployment, StatefulSet, DaemonSet, ReplicaSet, Job, CronJob)
- Multi-document files (`---`-separated)
- Checks:
  - Untagged or `:latest` images (digest-pinned `@sha256:` images are accepted)
  - Missing `resources.limits`
  - `privileged` containers (error)
  - `runAsUser: 0` and `allowPrivilegeEscalation: true` (warning)
  - Missing `readinessProbe` on Deployments and StatefulSets

### 2. Docker Compose Validation
- Detected by filename or by shape (a top-level `services:` mapping), including `compose.yaml` / `compose.yml`
- Checks:
  - Services need `image` or `build`
  - Untagged or `:latest` images
  - `privileged` services (error)
  - Hardcoded secrets in `environment` (map and list forms) and malformed variable substitution
  - Docker socket mounts and host bind mounts (named volumes are not flagged)
  - Obsolete top-level `version` field
  - External networks that also set a driver

### 3. MCP Config Validation
- Validates `.mcp.json`, `mcp.json`, `claude_desktop_config.json`, and any `*.mcp.json`
- Checks:
  - Transport shape: exactly one of `command` (stdio) or `url` (remote)
  - Deprecated `sse` transport (use Streamable HTTP) and unknown transport types
  - Hardcoded secrets in `env` (`${VAR}` references are fine)
  - Unpinned `npx` / `uvx` / `pipx` packages
  - Remote servers over plain `http://`
  - Credentials embedded in a server `url` (`https://user:pass@host`)

### 4. Kubernetes YAML Cleaning
- Removes null and empty values
- Removes common defaults: `namespace: default`, `protocol: TCP` on Service ports, `imagePullPolicy: IfNotPresent`, and default termination message settings
- Reformats consistently

### 5. Docker Sandboxes (SBX) Env File Validation

[Docker Sandboxes](https://docs.docker.com/ai/sandboxes/) runs AI coding agents in isolated environments, and `sbx env` builds a sandbox from an `sbxenv.yaml` file. That file can run commands on your machine, so validYML checks it like any other config:

- Files: `sbxenv.yaml`, `.sbxenv.yaml`, `*.sbxenv.yaml` overrides (such as `local.sbxenv.yaml`), and optionally `~/.sbxenv.yaml` user defaults. Renamed files are recognized by shape (`schemaVersion` + `agent`).
- Rules run only for `schemaVersion: "1"`, because Docker marks the format as experimental.

| Rule | Checks | Severity |
| --- | --- | --- |
| SBX001 | `schemaVersion` missing, numeric, or not `"1"` | Error |
| SBX002 | `agent` missing | Error (Info in override files) |
| SBX003 | A secret must set exactly one of `value`, `ref`, `command` | Error |
| SBX004 | MCP servers: `name`, exactly one of `url`/`command`, unpinned `npx`/`uvx` packages, plain `http://` | Error / Warning |
| SBX005 | `args`: valid names, exactly one of `default`/`required: true`, no `enum` with `pattern` | Error |
| SBX006 | Secret `snapshot` combined with `refresh` or `noVerify` | Error |
| SBX007 | `name` shorter than 2 characters, or not matching sbx's name pattern (letters, digits, `.`, `-`; no underscores; each dot-separated part starts and ends alphanumeric) | Error |
| SBX008 | `additionalWorkspaces` without a `workspace` (Info in override files and user defaults, where another layer may set it) | Error / Info |
| SBX009 | Unknown top-level field (typo such as `envv:`), with a "did you mean" suggestion | Error |
| SBX010 | Real-looking tokens in `env` or `secrets.value`; literal secret values in committed files | Error / Warning |
| SBX011 | `sandboxOptions.writableEnvFiles: true` (Error when the file also runs host commands) | Warning / Error |
| SBX012 | Blocks that run on your machine: `lifecycle`, `secrets.command`, MCP `command` servers | Info |
| SBX013 | Unknown `sandboxOptions` key, or `cpus` that is not an integer (a `${{ env.args.NAME }}` expression is allowed) | Error |
| SBX020 | Kits not pinned to a version tag or digest | Warning |
| SBX021 | Shell-style `${VAR}` (not expanded by sbx) and unsupported `${{ }}` expressions | Info / Warning |
| SBX030 | Fields Docker rejects for cloud sandboxes (see `validyml.sbx.target`) | Error / Warning |
| SBX031 | `~/.sbxenv.yaml` setting `name` or a workspace outside `${{ env.projectDir }}` | Error |

**SBX Environments view** (Explorer sidebar, shown when the workspace has env files):
- One entry per env file with its sandbox name, role, agent and findings; click a finding to jump to it.
- **Show Merged Environment**: layers the files using Docker's documented merge rules and shows where each value came from.
- **Preview with sbx env plan**: runs Docker's read-only `sbx env plan` (trusted workspaces only; asks first when the file declares host commands). Requires `sbx` on your PATH.
- **Mark as Applied**: snapshots the file after you run `sbx env run`; later edits show as "on next run" (`env`) or "need recreate" (`kits`, `ports`, workspaces, `sandboxOptions`, `secrets`, `bindings`).

validYML never runs lifecycle commands, resolves secrets, or creates or removes sandboxes.

## Installation

1. Open Visual Studio Code
2. Go to Extensions (Ctrl+Shift+X)
3. Search for "ValidYML"
4. Click Install

Or install from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=Sonichigo.validyml).

## Usage

### Commands
Access these commands through the Command Palette (Ctrl+Shift+P):
- `ValidYML: Validate Current File` - Manually trigger validation
- `ValidYML: Clean Current File` - Clean and format the current Kubernetes YAML file
- `ValidYML SBX: Show Merged Environment`, `Preview with sbx env plan`, `Mark as Applied`, `Refresh` - SBX env file tools (also on each file in the SBX Environments view)

Results appear in the Problems panel and as inline diagnostics.

### Settings
- `validyml.enableAutoValidation` (default `true`): validate files as they are opened or edited. Reload the window after changing it.
- `validyml.sbx.target` (`local` | `cloud` | `both`, default `local`): which Docker Sandboxes environment your env files are written for. `cloud` reports fields Docker rejects in cloud sandboxes as errors, `both` as warnings.
- `validyml.sbx.includeUserDefaults` (default `false`): include `~/.sbxenv.yaml` in the SBX Environments view and merged previews.

## Examples

### Validation Example
```yaml
apiVersion: v1
kind: Pod
metadata:
  name: web
spec:
  containers:
  - name: web
    image: nginx:latest
```

Validation will show:
- Warning: Container 'web' uses an untagged or ':latest' image
- Warning: Container 'web' has no resources.limits

### Cleaning Example
Before:
```yaml
apiVersion: v1
kind: Service
metadata:
  namespace: default
spec:
  ports:
  - port: 80
    protocol: TCP
  selector:
    app: null
```

After:
```yaml
apiVersion: v1
kind: Service
spec:
  ports:
  - port: 80
```

## Requirements
- Visual Studio Code 1.96.0 or higher

## Known Issues
- Cleaning is Kubernetes-oriented; don't run it on Compose or MCP files
- Some advanced Kubernetes CRDs are only checked for the basic required fields
- Docker marks `sbx env` files as experimental; SBX rules follow Docker's docs as of November 2026 and only run for `schemaVersion: "1"`

## Release Notes
See [CHANGELOG.md](CHANGELOG.md).

## Contributing
See [CONTRIBUTING.md](./CONTRIBUTING.md) for setup, project layout and beginner-friendly issues.

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/AmazingFeature`)
3. Commit your changes (`git commit -m 'Add some AmazingFeature'`)
4. Push to the branch (`git push origin feature/AmazingFeature`)
5. Open a Pull Request

## License
This project is licensed under the Apache-2.0 License - see the [LICENSE](./LICENSE) file for details.

## Support
For support, please open an issue in the GitHub repository or contact the maintainers.

## Acknowledgments
- Based on the ValidYML project
- Uses YAML parsing from yaml.js
- Inspired by Kubernetes best practices

## Authors
Animesh Pathak - [Sonichigo](https://github.com/sonichigo)

## Project Status
Active development - Contributions welcome!
