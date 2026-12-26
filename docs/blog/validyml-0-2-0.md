# validYML 0.2.0: lint your Docker Sandboxes environment files

*December 25, 2026*

![validYML flagging problems in VS Code](../../media/demo.gif)

`sbxenv.yaml` is the file `sbx env` reads to build a sandbox for an AI coding agent. It can run commands on your machine, hold credentials and install unpinned tools. It is also easy to get subtly wrong, and `sbx` only tells you when you run it. validYML 0.2.0 checks that file in the editor, the same way it already checks Kubernetes manifests, Docker Compose files and MCP configs.

## What's new

**Checks for `sbxenv.yaml`.** Each finding has a rule ID, from SBX001 to SBX031.

- **Structure (SBX001–008):** `schemaVersion`, `agent`, secret sources (exactly one of `value`, `ref`, `command`), MCP server shape, `args`, `snapshot` conflicts, the sandbox `name` format and `additionalWorkspaces` without a `workspace`.
- **Security (SBX010–012):** tokens in `env` and `secrets.value`, `writableEnvFiles`, and every block that runs on your host, such as `lifecycle`, `secrets.command` and MCP `command` servers.
- **Reproducibility (SBX020–021):** kits that aren't pinned to a tag or digest, and `${VAR}` or `${{ }}` expressions that `sbx` won't expand.
- **Targets (SBX030–031):** fields that cloud sandboxes reject, switchable with `validyml.sbx.target`, and the restrictions on `~/.sbxenv.yaml`.

The file is recognized by name (`sbxenv.yaml`, `.sbxenv.yaml`, `*.sbxenv.yaml`) or by shape.

**An SBX Environments view** in the Explorer lists each env file with its sandbox name, role, agent and findings. Click a finding to jump to it.

**Three commands:**

- *Show Merged Environment* layers files with Docker's documented merge rules and shows where each value came from.
- *Preview with sbx env plan* runs Docker's read-only plan. It only works in trusted workspaces and asks first if the file declares host commands.
- *Mark as Applied* snapshots a file, so later edits are labelled "on next run" or "need recreate".

validYML never runs lifecycle commands, resolves secrets, or creates or removes sandboxes.

## Checked against the real CLI

We installed `sbx` v0.57.0 and compared the rules with what `sbx env plan` and `sbx --cloud env plan` actually reject. The structure rules agreed on every case we tried, including a valid file that both accepted. The comparison also fixed two cloud-target gaps (`mounts` and `sandboxOptions.fuse`) and stopped us flagging values `sbx` accepts, such as `gpu: false` and `ports: []`.

`sbx env` is experimental, so the rules only run for `schemaVersion: "1"` and follow Docker's docs as of November 2026.

## Also in this release

- GitHub Actions CI, which lints, builds and runs the Node tests on Node 20 and 22, and packages the extension.
- Tests for the Kubernetes, Compose and MCP validators.
- `CONTRIBUTING.md` and a set of `good first issue` tickets, if you'd like to add a check.

## Try it

Install validYML from the VS Code Marketplace, open an `sbxenv.yaml`, and look at the Problems panel. The full list of rules is in the [README](../../README.md), and the changes are in the [changelog](../../CHANGELOG.md). Bugs and ideas are welcome on [GitHub](https://github.com/Sonichigo/validYML/issues).
