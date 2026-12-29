# `@sb/theme-check`

The static check of a theme's source ([storefront §14](../../docs/architecture/05-storefront-and-theme-engine.md#14-rules-every-theme-must-pass), [ADR-028](../../docs/adr/0028-partner-themes-are-reviewed-and-built-in.md)): `checkTheme(files, previousManifest)` takes the files of a theme as text and says what they may not hold. It reads the source with TypeScript's parser and never runs it, so the API can check what a partner uploads. The command-line tool runs the same check on the partner's machine.

| File | Holds |
| --- | --- |
| `files.ts` | Which files a theme has, their limits, and the format they are submitted in: one JSON document of text files |
| `source.ts` | One source file: imports, globals, elements, addresses, text and styles |
| `manifest.ts` | The shape of the manifest that was sent |
| `check.ts` | All files together: catalogs, templates, and what changed since the last accepted version |
| `issues.ts` | The codes of what is found, with words for the command line |

It is an aid to the person who reviews the source, not a sandbox. It cannot prove that the manifest belongs to the code either: that needs the code to run, which the pipeline does.
