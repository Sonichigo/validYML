# Release checklist

Use this checklist before publishing a ValidYML release.

## Before tagging

- [ ] Confirm the version in `package.json` matches the intended release.
- [ ] Add the release notes to `CHANGELOG.md`.
- [ ] Run the test suite and fix any failures.
- [ ] Check Kubernetes, Docker Compose and MCP client examples against the current validation rules.
- [ ] Build the extension package and install it locally for a final smoke test.

## After publishing

- [ ] Confirm the Marketplace listing shows the new version.
- [ ] Open the published extension and verify that validation still runs while editing.
- [ ] Link the release notes from the repository release page.
