# Open core

This repo (`fr5a-notes`) is the **open base** of fr5a: AGPL-3.0, contributions under the CLA (`CONTRIBUTING.md`). The paid app lives in **`fr5a-pro`**, a private fork whose `upstream` remote is this repo. The open app never imports paid code.

## Paid modules

- Paid code lives only in a top-level `pro/` folder of the fork, one module per folder: `pro/<module>/index.ts`, each **default-exporting an `AppExtension`** (`src/renderer/src/lib/extensions/registry.ts`).
- `src/renderer/src/lib/extensions/setup.ts` loads them with `import.meta.glob('../../../../../pro/*/index.ts', { eager: true })` and registers each one. Here the folder doesn't exist (`/pro/` is in `.gitignore`), so the glob is empty and nothing changes.
- `bun run lint` runs `scripts/no-pro.ts`: it fails when any file other than `setup.ts`, this page, `CLAUDE.md`, `.gitignore`, the script itself or `plans/` mentions the `pro/` path, or when a file under `pro/` is tracked. Fix a false positive by tightening the script's regex, never by adding a skip.

## Keeping the two repos in step

- Shared fixes start **here** and reach the fork with `git pull upstream main` (a nightly GitHub Action in the fork does it).
- In the fork, keep shared changes and paid changes in **separate commits**, so a shared fix made there can be `git cherry-pick`ed back here.
- The fork adds only `pro/` (plus its own CI); everything else stays identical to this repo, so pulls don't conflict.

## Sockets

Paid modules plug in only through the extension registry (never a second registry):

- `AppExtension` fields: `documentTypes`, `tabs` (document tabs, rendered by `ExtensionViews.svelte`), `modes` (slash-command skills), `harnesses` (agent loops), `tools` (guarded host tools), `activate` (resources, released on unregister). See `docs/extensions.md`.
- Settings sections (added in open-core step 03).
- Primary views and the Labs switch that can turn the notes UI off (step 04).
- `shell.nav`: the extension's own navigation bar instead of the title bar's view switcher.
- `beforeSync(quiet)`: runs in every sync before git; a rejection stops the sync and shows its message.
- `folderMenu(path)`, `folderBadge(path)`: entries in a folder's menu, and a mark on it in the sidebar.
- `aiBlocksPath(path)`, `aiKeepsOnDevice(path)`: paths no AI chat may see, and paths whose text marks a chat as not to be saved in a synced note unasked.
- `imageFolder(noteDir)`: where a note's new images go, at or below `.fr5a/assets`.
- `noteMoving(from, to)`, `folderMoving(from, to)`, `folderMoved(from, to)`: a note or folder is moved in the app. Answering false, or a rejection, stops the move.
- The host's `getSyncPolicy` / `setSyncPolicy` (which files git may send, `src/shared/syncPolicy.ts`) and `listFilesOf`, `readFileBytes`, `writeFileBytes`, `removeFile`: with these an extension can sync the files git doesn't. Only bundled extensions get these hooks, not installable ones.
- `draw.html` (`draw-frame.ts`, `src/renderer/src/draw/`): a locked page beside the app's own on every host, for an `<iframe sandbox="allow-scripts">`. It runs one compiled Svelte component sent by `postMessage` (`draw/messages.ts`), without an origin, network, storage or a way to the app; opened any other way it does nothing. The open app doesn't use it.
- Extra network origins from a build variable: CSP + Android allow-list (step 05).
