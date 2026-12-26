# Troubleshooting diagnostics

Use this guide when ValidYML does not show a diagnostic you expect, or when a warning looks wrong for the file you are editing.

## First checks

1. Confirm that the file is saved with a YAML extension and that VS Code shows the expected language mode.
2. Check whether the file is a Kubernetes manifest, a Docker Compose file or an MCP client config. A rule for one format may not apply to another.
3. Look at the Problems panel and note the exact message, line number and diagnostic source.
4. Reload the VS Code window if the extension was installed or updated during the session.
5. Disable other YAML extensions for a quick test if two tools report conflicting results.

## Reduce the example

Copy the smallest part of the file that still shows the problem into a new file. Replace host names, namespaces, image names, tokens and other private values with harmless examples. Keep the indentation and document separators, because both can change how YAML is parsed.

## Report the problem

Include the ValidYML version, VS Code version, operating system, file type and the reduced example. State what diagnostic you expected and what appeared instead. A screenshot can help, but the text example is what lets a maintainer reproduce the issue.
