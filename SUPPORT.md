# Support

Start with the README for installation, commands, and settings. Check `CHANGELOG.md` if a problem began after an update.

## Reporting a problem

Search existing issues first. If you open a new issue, please include:

- the ValidYML version and your VS Code version
- your operating system
- the file type involved: Kubernetes, Docker Compose, or an MCP client config
- the smallest YAML or JSON snippet that reproduces the problem
- the diagnostic, quick fix, or command output you saw
- what you expected ValidYML to report or change instead

For a false positive or a missed diagnostic, name the rule or message and explain why the file should be treated differently. For the cleanup command, include the relevant before and after sections.

Please remove secrets, tokens, private hostnames, and other sensitive values from examples before posting them.

## Feature requests

Open an issue describing the file format and workflow you want supported, with a small example. That helps separate a new validation rule from a change to an existing one.

## Contributing

See `CONTRIBUTING.md` for setup, testing, and pull request guidance.
