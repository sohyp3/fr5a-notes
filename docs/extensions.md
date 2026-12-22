# Extending fr5a

fr5a has two kinds of extensions, both going through the one registry below:

- **Bundled** `AppExtension`s: trusted TypeScript/Svelte code compiled into the app and registered before it mounts in `src/renderer/src/lib/extensions/setup.ts` (the Labs office formats in `lib/office/`: Marp slides, the CSV grid). Everything from "Document views and flags" to "Storage and publication invariants" describes them.
- **Installed** extensions: a `.fr5ax` package file installed per device from Settings → Extensions, loaded at startup and turned into an `AppExtension` by the host (see "Installable extensions"). First-party examples include Money (`extensions/money/`, user guide in its `README.md`), Pixel HQ (`extensions/pixel-hq/`), Focus Forge (`extensions/focus-forge/`), and 2du (`extensions/twodu/`).

Neither is a marketplace, executable Markdown loader or sandbox.

`AppExtension` and `ExtensionRegistry` live in `extensions/registry.ts`. Import your extension and call `extensions.register(extension)` in `setupExtensions()`. Keep the returned function to unregister it; it removes contributions and calls the activation cleanup once. Activation must clean up its own work if it throws. Contribution IDs must be unique within their category across all registered extensions; tool names cannot shadow built-in tools. Treat registered contribution objects as immutable.

## Document views and flags

A document type supplies a predicate over `{ id, content, frontmatter }`. Frontmatter uses the existing flat Markdown parser: strings and simple lists only, not general YAML. For example:

```ts
import Summary from './Summary.svelte';
import type { AppExtension } from './registry';

export const example: AppExtension = {
	id: 'example',
	documentTypes: [
		{
			id: 'example.report',
			matches: (document) => document.frontmatter.kind === 'report'
		}
	],
	tabs: [
		{
			id: 'example.summary',
			label: 'Summary',
			documentTypes: ['example.report'],
			component: Summary
		}
	]
};
```

The Svelte component receives a reactive `document` prop. Tabs appear beside the built-in Note view only for matching open notes. A tab with no `documentTypes` appears for every saved note. Components can implement charts, controls or further views; component render failures have a retry boundary. Switching notes returns to Note. The original editor remains mounted to retain undo state. These view props are read-only; writes must deliberately use the app's existing save/review APIs rather than altering the prop.

A tab that edits the whole note (the CSV grid) calls `getAppState().replaceActiveContent(text)`: the hidden editor takes the new lines (so the Note view shows them; not in its undo history) and the save is queued for the current editor session, debounced like typing, with `text` written exactly as given (line endings included). It is ignored for drafts and when no note is open. Read `document.content` once when the tab mounts (`untrack`): it follows the saved file, so it changes again after each of the tab's own saves.

Predicates can recognize another filename suffix, but the host currently indexes Markdown notes. Recognizing an extension does **not** add arbitrary file formats to the filesystem index. A binary or external account format needs a dedicated platform/indexer adapter and an explicit storage design.

## Modes, tasks and tools

`modes` contributes existing `Skill` objects: slash-command name, description, prompt, allowed tool names, provider ID and output mode. They appear in the existing skill picker after startup loading. A contributed mode takes precedence over a disk skill of the same name; duplicate contributed names are rejected.

`tools(hostTools)` contributes `Tool` objects (`def` JSON schema and async `run`). Tools run through the existing loop and the chosen skill's tool allowlist. A profile with tools disabled receives none. `hostTools` contains the host's existing guarded tools; calling those retains note permission checks and write-review behavior. Do not implement writes by reaching around those tools. Extension factories should be pure and should not retain per-run tools across chats.

```ts
tools: (host) => [
	{
		def: {
			name: 'example_task',
			description: 'Run an example task',
			parameters: { type: 'object', properties: {} }
		},
		run: async () => 'Task complete'
	}
];
```

## Completion providers and full harnesses

`harnesses` maps an exact configured provider ID to a completion adapter. Add the corresponding provider through Settings → Chat & AI; the existing picker and model/profile settings continue to work. No default traffic is redirected. `complete(request)` receives messages, tool definitions, streaming callback and abort signal and returns the same `CompletionResult` used by built-in transports. An extension may call its own server or SDK. Use the platform HTTP transport if mobile support is required. Credentials belong in secure storage or the adapter, never Markdown/frontmatter.

`ownsAuthentication: true` allows an adapter with its own authentication to run without a built-in API key. This does not mark it local: keep the configured provider's `local` flag false for a remote service so the host's existing encrypted-note and local-only-folder privacy checks still apply.

For a full server-side orchestrator, optionally supply `run(options)`. It receives the existing `LoopOptions` and must return `done` or `max-steps`. It must append assistant/tool messages to `options.messages`, deliver the UI callbacks, propagate abort and honor max steps and tool restrictions. It must invoke guarded host tools for any host-side changes. The adapter's `complete` remains available to that runner. Unregistering restores the built-in loop. The host does not define a server protocol or deploy a service.

## Settings sections

`settings` contributes Settings sections: `{ id, label, icon, desc, component }` (`icon` is an `IconName` from `lib/icons.ts`, `desc` the line under the label where sections are listed). They're selected as `app.settingsSection = 'ext:<id>'` (`app.openSettings('ext:<id>')` opens one). The component takes no props and renders in the normal section body, inside a retry boundary; it reads the store through `getAppState()`. Ids must be unique across extensions; `register()` throws otherwise. Unregistering removes the section; if it was open, Settings shows General.

```ts
settings: [
	{
		id: 'account',
		label: 'Account',
		icon: 'settings',
		desc: 'Plan and sign-in',
		component: Account
	}
];
```

Settings has seven pages (`SETTINGS_PAGES` in `lib/settingsSections.ts`: general, chat, memory, notes, sync, extensions, account); one with nothing in it isn't listed. An optional `page` names the section's; without it the section goes on Extensions. A page shows its sections one below another, an extension's first or, with `after: '<built-in id>'`, after that one. `row: true` makes a long one a row that opens it alone; on Extensions every added section is one. A section with `instead: '<built-in id>'` (a getter over `$state`, say) stands in for that one. An installed extension's sections open from the ⋯ menu of its row on Extensions. The pages of before 0.11 still work: `ai` is chat now, and `advanced` is Extensions (`openSettings('advanced')` opens Notes). `lib/settingsNav.ts` builds the pages, and `SettingsNav.svelte` lists them. A section's root has the class `st`: its groups, rows, texts and controls then look like everyone's (`components/settings/rows.css`), and it styles only what no other section has.

## The AI pane

`assistant()` (read reactively) returns a component that replaces the AI pane beside the notes, or undefined for the app's own pane. The first extension that returns one wins. While it does, the pane's buttons show whatever Settings → Chat & AI says, and `<section class="harness">` is the layout hook the component has to render (width, tablet sheet, phone page).

## Primary views and the shell (Labs)

`views` contributes primary views: `{ id, label, icon, component, badge? }`, full-screen areas beside the notes UI (an Agent screen, say). `badge` is a small count on the view's button (make it a getter over `$state` to keep it live): above 99 it shows `99+`, 0 or undefined shows nothing, and the button is then named e.g. `Inbox, 3 waiting`. The component takes no props and reads the store through `getAppState()`. With at least one view, the title bar shows a switcher (icon buttons, `--tap` sized on phones) with each view and Notes; it hides when there's only one option. `app.setPrimaryView(id)` switches (`'notes'` = the notes UI); `app.primaryView` is the current one, `app.activeView` the view on screen. A view mounts the first time it shows and then stays mounted, hidden, so it keeps its state; the notes panes likewise stay mounted under a view, so the editor keeps its text and undo. Settings and Changes open over whatever shows. Opening or creating a note switches back to Notes. Back (the phone's top-bar Back, Android's back button) goes to the previous primary view, then lets the host exit. View ids must be unique and may not be `notes`.

`shell` (one extension at most; a second one throws in `register()`) decides how the app starts:

```ts
shell: {
	labs: () => account.labs, // read reactively: back it with $state
	startView: () => 'agent',
	nav: AppNav // optional
}
```

`labs()` false means the notes UI (sidebar, list, editor, AI pane) isn't mounted at all: only the views show. The title bar offers Settings whenever a view is in front, since the sidebar that has it is covered or gone. `startView()` names the view open at start (`'notes'` = the normal app). `chatView` names the view that "Open fr5a on: Chat" (Settings → General) means; it may register later (an account found after the start), then the extension calls `app.openStart()`, which goes there unless someone has pressed something by then. With no shell the app is exactly the notes app.

`nav` (optional, a component) is the extension's own navigation bar, in place of the title bar's view switcher. It gets the prop `placement`: `'side'` (desktop and tablet: a column left of the body, full height below the title bar, as wide as the component makes itself) or `'bottom'` (phones: a full-width bar under the body; the host adds the safe-area padding below it). Rotation changes the prop, not the instance. Make `nav` a getter to switch it on and off; undefined = the switcher. The bar lists its own entries through the store: `app.primaryViews` / `app.activeView` / `app.setPrimaryView(id)` (`'notes'` while `app.labs`), and it must offer Settings (`app.toggleSettings()`). It sits outside `.body`, so pane widths are fitted to what it leaves, and it stays visible beside Settings, Changes and maps. The host hides it (still mounted) in zen mode and, on phones, while the note editor is in front or the on-screen keyboard is up.

With a `nav` the title bar has no switcher and no Settings button (a phone's More menu keeps Settings); Sync and Changes show only while the notes UI is in front, also in More; and the centre names the extension view in front, else the folder (phones name the screen, as always).

With `shell.sidebar: true`, `nav` is the app's only sidebar, and `placement` may also be `'rail'` (its narrow form, icons only): the notes' folders and the settings' sections are handed to it as the snippet `panel` rather than shown in a sidebar of their own, the sidebar button folds it into the rail, and views show as a sheet beside it.

## Extension state

`loadExtState<T>(id)` / `saveExtState(id, value)` (from `registry.ts`) keep a small JSON value per extension id under the host state key `ext` (`platform.getState` / `setState`: electron-store on desktop, Preferences on mobile, per device, never synced). Saves are serialized and merge, so extensions never overwrite each other's entries; saving `null` removes the entry. Keep an extension's settings here rather than in the open `Settings` type. Secrets go to `platform.setSecret`, never here.

## Spaces

A space is a separate set of notes, per-device state and secrets on one device, for an extension that has accounts. `platform.currentSpace()` names the open one (`null` = the default: the notes everybody has today), `openSpace(id, { adopt })` switches and reloads the app, `removeSpace(id)` deletes one that isn't open. The methods are optional (a host without them has only the default space), ids match `/^[a-z0-9]{1,64}$/`, and nothing in the open app calls `openSpace`.

- `openSpace` makes the space on first use. With `adopt`, a space that doesn't exist yet takes over the default space's notes (with their git repo), state and secrets, and the default one is left empty; when the space exists already, `adopt` changes nothing. The notes move in one step, so an interrupted adoption is finished or undone at the next start.
- It waits for a running sync, and other tabs of the web build save their edits into their own space and reload too.
- Shared by all spaces: the theme and the installed extensions. Opening a space empties the Android home-screen widget.
- `getSecret` / `setSecret` belong to the open space. Pass `{ device: true }` for a secret the device keeps whichever space is open (a login, say); on the web those live in `localStorage` and survive closing the tab, while the rest stay in `sessionStorage`.

On Android, iOS and the web the default space keeps its names; space `<id>` has its notes in `spaces/<id>/notes`, state under `fr5a:@<id>:<key>` and secrets under `@<id>:<name>`.

On desktop each space has a notes folder the user picks (none at first), so a space may be open with `getWorkspace()` null. Adopting hands over the folder where it is, and `removeSpace` forgets the folder but never deletes it. A folder another space uses, or one above or below it, is refused in the picker. The default space keeps the top-level keys of `fr5a.json`; the others live in `spaces.<id>` (`workspace`, `state`), the open one is `space`, and their secrets are `@<id>:<name>` (`src/main/spaces.ts`).

## Storage and publication invariants

Extensions own their domain schema and migrations. Namespaced metadata avoids collisions with existing Markdown flags. Account credentials and unpublished private data must not leak into synced notes. Future immutable publication should use separate immutable snapshots with stable IDs and content hashes, plus append-only revisions linking to previous snapshots; a UI read-only flag alone cannot enforce immutability. Enforcement belongs at every writer and the authoritative storage service. This foundation does not claim immutable storage or implement publishing, trading, account integration or investment features.

## Installable extensions

An installed extension is its own isolated bundle with its own copy of the Svelte runtime. It never imports host code: it gets a plain-object host API (`ExtensionHost`) and renders into an element the host gives it. So a package keeps working across host upgrades, and with nothing installed the host carries no extension code — `app.loadInstalledExtensions()` makes one `platform.listExtensions()` call and imports the loader (`lib/extensions/installed.svelte.ts`) only when something is installed.

**Package.** A `.fr5ax` file is JSON `{ format: 'fr5a-extension', manifest, files: { 'main.js': '…', 'app.js': '…' } }` (`ExtPackageFile`, `src/shared/extApi.ts`). Every file is a classic IIFE script that calls `globalThis.__fr5a.define(value)` exactly once; the loader runs scripts one at a time so each `define` is unambiguous, and a script that throws or never calls it is a load error. `manifest.main` runs at startup and must define an `ExtDefinition`: `{ views?, settings?, activate?(host) }`. Any other file loads on demand through `host.load(file)`, which resolves with whatever that file passed to `define` (cached per file).

**Manifest** (`ExtManifest`, validated by `parseExtPackage` in `src/shared/extPackage.ts`, whose messages Settings shows as they are):

| Field         | Rule                                                                                |
| ------------- | ----------------------------------------------------------------------------------- |
| `id`          | `/^[a-z][a-z0-9-]{1,39}$/`; registered as the `AppExtension` `ext.<id>`             |
| `name`        | non-empty (trimmed)                                                                 |
| `version`     | `x.y.z`; Settings compares it (`compareVersions`) to offer an update or a downgrade |
| `api`         | must equal `EXT_API` (1): newer asks to update fr5a, older is refused               |
| `main`        | a file name in `files`                                                              |
| `description` | optional text, shown on the install screen and in Settings                          |
| `permissions` | optional; `'widget'` and `'network'`                                                |

Files: at most 32 (`MAX_EXT_FILES`), 8 MiB of UTF-8 in all (`MAX_EXT_BYTES`), flat names matching `/^[a-z0-9][a-z0-9._-]*\.js$/` without `..`, text only. Unknown manifest keys are dropped.

**Host API** (`ExtensionHost`, built per extension by `createHost`):

| Member                                               | Maps to                                                                                                                                           |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api`, `extId`, `platform`                           | `EXT_API`, `manifest.id`, `platform.platform`                                                                                                     |
| `notes.list()`                                       | `app.notes` (every note, owned folders included) as `ExtNote` (`id`, `title`, `mtime`, `encrypted`, `aiLocal`)                                    |
| `notes.read(id)`                                     | `platform.readNote` (through the vault wrapper: decrypts, throws `VaultLockedError` while locked)                                                 |
| `notes.write(id, text)`                              | the open note: `app.replaceActiveContent`; others `platform.writeNote` (re-encrypts an encrypted file) and a debounced `app.refresh()`            |
| `notes.create(folder, name, text)`                   | `platform.createNote`, with `materializeDraft`'s rules: the AI-local marker in a hidden folder, encrypted first in an encrypted one (needs a key) |
| `notes.createFolder(path)`                           | `platform.createFolder` per missing segment                                                                                                       |
| `notes.onChanged(cb)`                                | `app.onRefreshed` (after each index refresh: local saves, pulls, outside edits)                                                                   |
| `notes.own(folders)`                                 | the extension's `ownedFolders` (below)                                                                                                            |
| `privacy.folder(path)`                               | `app.folderEncrypted` + `folderPrivacy` (hidden from AI itself or via a parent)                                                                   |
| `privacy.setEncrypted(path, on)`                     | `app.setFolderEncrypted`                                                                                                                          |
| `privacy.setHiddenFromAi(path, on)`                  | `app.hideFolderFromAi` (always encrypts) / `unhideFolderFromAi`                                                                                   |
| `privacy.encryptionReady()`, `locked()`, `unlock()`  | the vault: encryption on with a key, locked now, the unlock prompt                                                                                |
| `state.load()` / `save(v)`                           | `loadExtState` / `saveExtState` under `ext.<id>` (per device, never synced)                                                                       |
| `ui.notify`, `confirm`, `prompt`                     | `app.notify`, `app.confirm`, `app.prompt`                                                                                                         |
| `ui.layout()`, `touch()`, `onLayout(cb)`             | `app.layout`, `app.touch` and their changes                                                                                                       |
| `ui.onBack(cb)`                                      | `app.onDismiss`: return `true` to take the Back press (close a sheet) before the host goes back                                                   |
| `ui.showView(id)`                                    | `app.setPrimaryView('ext.<id>.<view>')`                                                                                                           |
| `ui.openSidePanel(id?)`                              | `app.openSidePanel('ext.<id>.<panel>')` (omitting `id` opens the extension's first side panel)                                                    |
| `ui.closeSidePanel()`                                | `app.closeSidePanel()` when one of this extension's side panels is currently open                                                                 |
| `ui.isSidePanelOpen(id?)`                            | true when the named side panel (or any of this extension's side panels) is currently docked open                                                  |
| `agents`                                             | live feed (`list()`, `recentEvents()`, `onRoster(cb)`, `onEvent(cb)`) backed by `lib/extensions/agentFeed.ts`; `ask(text, agentId?)` (below)      |
| `http?`                                              | `platform.httpFetch`, GET / POST (manifest `'network'`; below)                                                                                    |
| `secrets`                                            | `platform.getSecret` / `setSecret` under `ext.<id>.<name>`                                                                                        |
| `files.save(name, text, mime)`, `files.pick(accept)` | `platform.saveFile` / a download, a hidden file input (details below)                                                                             |
| `widget?`                                            | `platform.setWidget` / `onWidgetAction` (Android, manifest `'widget'`; below)                                                                     |
| `load(file)`                                         | `platform.extensionFileUrl` + a classic `<script>`                                                                                                |

Listeners and timers a host hands out are released when the extension unloads (uninstall, reinstall, turned off). Settings → Extensions has a switch per extension: one that is off stays installed and keeps its state, but isn’t loaded (`setEnabled` in `installed.svelte.ts`; the ids are kept per device in the `.off` entry of the `ext` state), and updating it leaves it off. `ExtViewDef`, `ExtSidePanelDef`, and `ExtSettingsDef` are the `views`, `sidePanels`, and `settings` sockets with `mount(el, host) → destroy` instead of a Svelte `component` (the registry takes exactly one of the two; `Mounted.svelte` renders them); their ids become `ext.<id>.<contribution id>`, and `icon` is a `lib/icons.ts` name (unknown names fall back to a default). Setting `side: true` on an `ExtViewDef` (optionally with `sideMount` and `sideWidth`) automatically registers a paired right-side dockable tab (`SidePanel.svelte`) alongside Notes or Chat; clicking Expand switches to the full view and vice versa without mounting both simultaneously.

**Storage.** Installs are per device, never in the workspace or git: desktop `userData/extensions/<id>/` (`main/extensions.ts`, tmp-then-swap) served as `fr5a://ext/<id>/<file>`; Android / iOS `Directory.Data` `extensions/<id>/` loaded through `Capacitor.convertFileSrc` (same origin); web the same Capacitor Filesystem paths in IndexedDB, loaded as cached `blob:` URLs; `e2e/lib/fakeHost.ts` an in-memory map (`window.__extensions`). The CSP allows `script-src 'self' fr5a: blob:`.

**Trust.** Installing shows a screen saying the extension can read and change all notes, encrypted ones included while unlocked: it runs in the app's own page with the full host API. A file isn't signed; the official list is. A package installs on one device only; each device installs its own copy.

**Official extensions.** The first-party packages live in their own repo, `fr5a-extensions` (`../fr5a-extensions`), which builds them and the list `index.json`. A build with `FR5A_EXTENSIONS_URL=https://<host>/<folder>` shows them in Settings → Extensions with Install / Update (`lib/extensions/official.ts`): the list is fetched when that page opens (and in the background once something is installed and the build has `FR5A_UPDATE_PUBKEY`), each download must match the list's `sha256`, id and version, and there's no trust question, since they come from whoever built the app. With `FR5A_UPDATE_PUBKEY` the app reads the list from `index.json.asc` instead, the same text signed with that key (`gpg --clearsign`), and installed ones update by themselves unless the user switches it off: not while one of its screens is mounted, not when it wants permissions it didn't have, and one that fails to load is put back (`extensions/autoUpdate.ts`). Unset, only Install from file… is there. The URL's origin joins the CSP's `connect-src` (the web build fetches from the page).

**Owned folders.** `AppExtension.ownedFolders()` (read reactively; installed extensions fill it through `host.notes.own(folders)`) lists workspace folders an extension manages itself. The store keeps them out of the sidebar tree, the note list, tags and search (`app.ownedFolders`), but they stay ordinary notes: they sync, encrypt and are read by the AI unless hidden from it (`app.aiNotes` reads `app.notes`). Claim them in `activate` so they're hidden before the view first opens.

**Network.** Only an extension whose manifest lists `'network'` gets `host.http.request(req)`: GET or POST to `https://` (or `http://localhost`), 20 s by default, every status returned as data. Desktop and phones have no CORS. The browser build reaches only the origins in `FR5A_CONNECT_SRC`, and says so otherwise. Keep tokens in `host.secrets`, not in `state`. Older hosts refuse to install a package with a permission they don't know.

**Messaging the AI.** `host.agents.ask(text, agentId?)` opens the user's chat and sends `text` as their message. An extension that brings its own assistant takes it through `AppExtension.ask` (undefined = not now); otherwise the app's AI pane does. False means nothing was sent. Call it only for something the user just asked for.

**Widget.** Only an extension whose manifest lists `'widget'` gets `host.widget`, and only on a host with a widget (Android); one extension owns the widget at a time (details below).

Bundled `AppExtension`s (Marp, CSV) are unaffected and still register in `setup.ts`.

## Building an installable package

`bun run ext <name>` builds `extensions/<name>/` into `out/ext/<name>.fr5ax` (`scripts/build-ext.ts`, one Chromium 92 IIFE per file through `extensions/vite.ext.config.ts`). An extension is a folder with a `manifest.json` (the package manifest plus build keys) and its sources; it bundles its own Svelte runtime and dependencies (`@lucide/svelte` icons, tree-shaken) and imports from the host only types (`src/shared/extApi.ts`). Style with the host's CSS variables (`--bg-primary`, `--text-main`, `--accent`, `--btn-h`, `--tap`, `--dur-*`, `--ease-*`, …), which are global on `<html>`, keep to CSS Chromium 92 knows (no `color-mix()`), and respect `html[data-motion=off]` / `prefers-reduced-motion`. Two build-only manifest keys never reach the package: `entries` (package file → source entry; default `main.js` ← `src/main.ts`) and `alias` (module id → replacement source, e.g. to stub a dependency's unused parts). CommonJS dependencies see `typeof require === 'function'` as true, as in the app's own builds, so their bundled `require('x')` guards run. Scoped Svelte classes are `<ext name><4 base-36 chars>` (a hash of the component's path under `extensions/`, `cssHash`) rather than `svelte-<hash>`, which saved Money ~4 KB; don't select on them in tests.

`main.js` runs at every startup, so keep it a small bootstrap: register views / settings and claim folders, then `host.load()` the UI file when a view mounts. Money does this: `main.js` (no Svelte, ~7 KB with the AI tool specs and the chat chart) → `app.js` (the Svelte UI and store, loaded when the Money view opens) → `grid.js` (Jspreadsheet, loaded when the Transactions grid first shows; jSuites and the formula engine are aliased to small stubs in `src/grid/`) and `csv.js` (the CSV reader, `src/csv/parse.ts`, loaded when an import starts; a small own reader rather than PapaParse, which alone would cost ~19 KB). Budgets: `main.js` under 150 KB, the package under 450 KB — Money is at ~506 KB since Budgets (~18 KB), its AI tools (~9 KB) and the AI docs + chat chart (~20 KB) went in, over that budget, so new UI has to pay for itself (share `ui/Modal.svelte`'s dialog / sheet and its button / field styles rather than copying them).

`host.files.save(name, text, mime)` uses `platform.saveFile` when the host has one: desktop a save dialog defaulting to `~/Downloads/<name>` (`file:save`), Android / iOS `Documents/fr5a/<name>` (Filesystem `Directory.Documents`, result `'saved'`); when Android refuses that write (Android 10 and older, no storage permission) it saves to the app's own files folder `Android/data/<app>/files/fr5a/<name>` (`Directory.External`) and returns `'saved-app'` — tell the user where it went; web a download (`'downloaded'`); the fake host records into `window.__savedFiles` and returns `window.__saveFileResult ?? 'saved'`. `host.files.pick(accept)` is a hidden file input (Playwright: `waitForEvent('filechooser')`).

`host.widget` (Android only, and only when the manifest lists `'widget'`) fills the APK's one generic home-screen widget (`HomeWidget.java` / `HomeWidgetPlugin.java`; `platform.setWidget` / `onWidgetAction` / `widgetLaunchAction`): `set(content)` takes a title, up to four `label · value` lines and one button `{ label, action }` (stored in `SharedPreferences("fr5a_widget")`; `null` = the empty "fr5a · Open" widget). The first extension to set content owns it (the owner is kept under the `ext` state key `widget`, so a cold start still routes); another extension's `set` throws and shows as its load error; uninstalling the owner empties the widget. Button presses go to the owner's `onAction` callbacks — the launch action once extensions have loaded, then live ones — queued until it subscribes, so subscribe in `activate` (Money's `main.js` does and relays to `app.js` through `WidgetRelay`). Whatever an extension sets is stored unencrypted outside the notes, so ask before putting an encrypted book's figures there (Money does). The fake host stores the content in `window.__widget`, plays a press with `window.__widgetAction(action)` and a cold-start one from `window.__widgetLaunch`.

## AI tools of installed extensions

An installed extension's definition may carry `tools: ExtToolDef[]` (`shared/extApi.ts`): `{ name, description, parameters, access?, run(args, ctx, host) }`. Names must be `<extension id>_<name>` (dashes in the id as `_`) so they can never shadow a host tool or another extension's (`extTools.ts` `validateExtTools`, checked when the package loads; a bad name fails the load, not every chat). `toAppExtension` bridges them into the registry's `tools` socket per run (`bridgeExtTools`); a throw comes back to the model as `<name> failed: …`.

`run` gets an `ExtToolContext`: what `docs` gets (`ExtAiContext`), plus the run's privacy checks (`canAccessFolder`, `localProvider`, `aiReadsEncrypted`, `markSensitive`) and `propose`, the host's approval card. From `ExtAiContext`: `readable(folder)` and `read(id)`, both through the run's own guarded `list_notes` / `read_note`. So "hidden from cloud AI", the encrypted-note rules and a restricted chat's mentions apply as they do to the host's tools, and reading an encrypted note marks the chat device-only. Read extension data through it, never through `host.notes.read`, or a cloud model sees what it may not. A tool that changes data asks first: `ctx.propose`, or `host.ui.confirm`, whose body keeps line breaks.

### Docs for the AI: `docs(ai)`

`ExtDefinition.docs(ai)` returns Markdown that the host offers as a `<prefix>docs` tool, ahead of the extension's other tools; the name is reserved, so a tool can't take it. It should explain where the data lives, what its fields mean, which tools to use and what the AI may not do. It runs per call with the same `ExtAiContext`, so it can describe live state, such as which books this chat may read. Don't name what the chat may not read: count it. In a read-only chat the host appends a line saying so.

### What the AI may do: access, blocking, encryption

- **Per tool:** `ExtToolDef.access`: `'read'` for a tool that only looks; anything else counts as `'write'`.
- **Per extension, set by the user:** Settings → Extensions shows "AI can" on each extension that offers tools or docs:
  - _Read and change its data_ (`all`, the default): every tool is offered.
  - _Only read its data_ (`read`): only `read` tools are offered.
  - _Nothing_ (`none`): no tools and no docs.
  - The choice is kept per device (`ext` state key, entry `host.aiAccess`; `installed.svelte.ts` `getAiAccess` / `setAiAccess`). The tools see it as `ai.access`, and the extension as `host.ai.access()`.
- **Per folder, set by the extension:** `host.ai.block(folders)` keeps folders out of every AI chat, local models included. Their notes leave `app.aiNotes` (listing, reading, search, mentions, the open note, map summaries); no encryption, and the files don't change. The registry socket is `aiBlockedFolders`. This differs from `host.privacy.setHiddenFromAi`, which hides from cloud AI only, always encrypts, and is the same on every device.
- **Encryption status:** `host.privacy.folder(path)` reports `{ encrypted, hiddenFromAi }`, so docs can say what is ciphertext on disk.

### Drawing in the chat: `chatViews`

A tool may return `{ text, view: { kind, data } }` instead of a string:

- `text` is all the model sees.
- `kind` must name one of the extension's `chatViews`; a view of any other kind is dropped.
- `data` must be JSON of at most 64 KB. It is copied, stored on the tool entry as `ext.<id>.<kind>`, and saved with the session as a `<!-- view: {json} -->` line right after the turn marker (`--` escaped, so the JSON can't end the comment).

The transcript (`components/harness/ChatView.svelte`, under the tool row) calls `chatViews[kind](el, data, host)` and expects a teardown function back. While the extension isn't loaded, nothing is drawn.

Draw only with `textContent` and the app's CSS variables. Treat `data` as untrusted: it comes back from a session file. Saving a chat to notes keeps only the text.

Money's tools (`extensions/money/src/aiTools.ts` declares them in `main.js`; `ai.ts` runs them in `app.js`): `money_overview` (balances, categories, presets, the month's budgets and spending), `money_transactions` (with ids), `money_add_transactions` (by account / category name, all-or-nothing, one undo step), `money_edit_transaction` (change or delete; reconciliation adjustments refused) and `money_set_budget`. `money_overview`, `money_transactions` and `money_chart` are `read`.

- **`money_chart`** (`budgets` or `spending`) returns a `bars` view: `chartData.ts` defines the data and checks it with `cleanBars`. The plain-DOM drawing is in `chatViews.ts` in `main.js`, so a saved chat draws before the Money view ever opens.
- **`money_docs`** (`ai.ts` `docs`): covers the folder layout, the log line format, what accounts, categories, transactions and budgets mean, and the rules. It lists the books this chat may read and only counts the others.
- **Book settings → "Keep out of this device's AI chats":** a per-device list in Money's state (`aiBlocked`). The store and `main.ts` `activate` pass it to `host.ai.block`, so it applies before the view first opens.

Writes go through the one shared store (`acquireMoney` / `releaseMoney`): each store appends to this device's log from its own cached copy, so a second store would write over the first. A write into a book other than the open one opens it for the write and switches back.
