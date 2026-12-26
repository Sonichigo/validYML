# Contributing to validYML

Thanks for helping out! validYML is a small TypeScript project, and most improvements are a new check plus a test, so it is a good place to make a first open-source contribution.

## Find something to work on

- Browse issues labelled [`good first issue`](https://github.com/Sonichigo/validYML/labels/good%20first%20issue). Each one names the file to change and what "done" looks like.
- Comment on the issue before you start so nobody duplicates the work.
- Have your own idea? Open an issue first for anything bigger than a small check.

## Set up

You need Node.js 20 or newer and VS Code 1.96 or newer.

```bash
git clone https://github.com/Sonichigo/validYML
cd validYML
npm ci
npm run compile-tests   # type-check and build to out/ (the tests import from out/)
node --test tests/*.test.cjs
```

To try the extension itself, open the folder in VS Code and press `F5` (the **Run Extension** launch config). A second window opens with validYML loaded. Open a sample manifest, Compose file, `.mcp.json` or `sbxenv.yaml` and look at the Problems panel.

## Project layout

| Path | What lives there |
| --- | --- |
| `src/extension.ts` | Activation, commands, diagnostics wiring |
| `src/validator.ts` | Detects the file type and routes to a validator |
| `src/common.ts` | Shared helpers (`createIssue`, secret and image heuristics) |
| `src/mcpValidator.ts` | MCP config rules |
| `src/sbx/` | Docker Sandboxes (`sbxenv.yaml`) rules, merge, view and change tracking |
| `src/cleaner.ts` | Kubernetes YAML cleaning |
| `tests/*.test.cjs` | Node tests. They run the compiled code in `out/` and need no VS Code |

Validators are pure functions over a parsed YAML document, so you can test them without launching VS Code.

## Adding or changing a check

1. Find the validator for the file type (see the table above).
2. Add the check. Use `createIssue(doc, path, message, severity)` so the squiggle lands on the right node. Pick the severity deliberately:
   - `error`: the file is wrong or dangerous
   - `warning`: works, but is risky or not reproducible
   - `info`: advice
3. Keep messages short and say how to fix the problem. SBX rules start with their ID, for example `[SBX007]`.
4. Add a test in `tests/`. Cover one failing input and one input that must stay clean, so you catch false positives.
5. Document user-visible changes in `README.md` and add a line to `CHANGELOG.md`.

## Before you open a pull request

Run what CI runs:

```bash
npm run lint
npm run compile-tests
npm run compile
node --test tests/*.test.cjs
```

Then:

- Keep the PR focused on one change.
- Sign off your commits (`git commit -s`). The repository runs a DCO check that requires a `Signed-off-by` line.
- Match the surrounding style, and don't reformat unrelated code.
- Describe what changed and how you checked it. Include a before and after example if you changed a message or rule.
- Make sure CI is green. A maintainer will review it, and small follow-up changes are normal.

## Checking SBX rules against the real CLI

The SBX rules are meant to agree with `sbx`. If you change one, check it with `sbx env plan <file>` (or `sbx --cloud env plan <file>`). Neither needs a login or KVM. Install steps are in [Docker's guide](https://docs.docker.com/sandboxes-cli/install/). Mention the `sbx` version you tested in your PR.

## Reporting bugs

Open an issue with the file (or a minimal snippet), the diagnostics you expected, and the diagnostics you got. For false positives, include the file type and the rule message.

## License

By contributing you agree that your work is licensed under the [Apache-2.0 License](./LICENSE).
