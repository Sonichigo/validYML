# Security Policy

## Supported versions

Security fixes are applied to the latest released version of the extension and to the `main` branch.

## Reporting a vulnerability

Please do not open a public issue for a suspected vulnerability. Use GitHub private vulnerability reporting for this repository if it is available. If it is not available, contact the maintainer privately through GitHub and ask for a private channel before sharing details.

Include:

- the extension and VS Code versions;
- the type of file involved, such as a Kubernetes manifest, Docker Compose file or MCP client config;
- the impact you observed; and
- a minimal example with all secrets and private host details removed.

Never include real tokens, passwords, private keys, kubeconfig credentials or MCP server secrets in a report. Replace them with placeholders and rotate any credential that may have been exposed.

## Disclosure

Please give the maintainer a reasonable chance to investigate and fix the issue before disclosing it publicly.
