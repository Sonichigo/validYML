# Frequently Asked Questions

## What does ValidYML validate?

ValidYML is a VS Code extension that validates Kubernetes manifests, Docker Compose files, and MCP client configurations as you edit them. It can also clean up Kubernetes YAML in one command.

## Which files does it check?

It checks YAML and related config files that match the Kubernetes, Compose, and MCP patterns described in the README. If a file is not recognised, check its name and location against those patterns.

## Does it need a cluster or Docker running?

No. Validation happens locally in the editor. You do not need a running Kubernetes cluster or Docker daemon to get diagnostics.

## Why is a valid file flagged?

Check the diagnostic message first. Common causes are an unsupported API version, a field that belongs to a different resource kind, or indentation that changes the structure. Compare with the examples in the README.

## How do I clean up a Kubernetes manifest?

Use the cleanup command from the Command Palette while the manifest is open. Review the diff before saving, especially for files managed by other tools.

## How do I report a problem?

Open an issue with your VS Code version, the extension version, and a minimal file that reproduces the diagnostic. Remove secrets and internal hostnames first.
