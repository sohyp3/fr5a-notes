# Extending fr5a

The extension API is for **trusted, bundled TypeScript/Svelte code**, registered before the app mounts in `src/renderer/src/lib/extensions/setup.ts`. It is not a marketplace, executable Markdown loader, sandbox or installation UI. The only ones shipped are the Labs office formats (`lib/office/`: Marp slides, the CSV grid).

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

`harnesses` maps an exact configured provider ID to a completion adapter. Add the corresponding provider through Settings → AI; the existing picker and model/profile settings continue to work. No default traffic is redirected. `complete(request)` receives messages, tool definitions, streaming callback and abort signal and returns the same `CompletionResult` used by built-in transports. An extension may call its own server or SDK. Use the platform HTTP transport if mobile support is required. Credentials belong in secure storage or the adapter, never Markdown/frontmatter.

`ownsAuthentication: true` allows an adapter with its own authentication to run without a built-in API key. This does not mark it local: keep the configured provider's `local` flag false for a remote service so the host's existing encrypted-note and local-only-folder privacy checks still apply.

For a full server-side orchestrator, optionally supply `run(options)`. It receives the existing `LoopOptions` and must return `done` or `max-steps`. It must append assistant/tool messages to `options.messages`, deliver the UI callbacks, propagate abort and honor max steps and tool restrictions. It must invoke guarded host tools for any host-side changes. The adapter's `complete` remains available to that runner. Unregistering restores the built-in loop. The host does not define a server protocol or deploy a service.

## Settings sections

`settings` contributes Settings sections: `{ id, label, icon, desc, component }` (`icon` is an `IconName` from `lib/icons.ts`, `desc` the line under the label in the phone section list). They're listed after the built-in sections, in registration order, and selected as `app.settingsSection = 'ext:<id>'` (`app.openSettings('ext:<id>')` opens one). The component takes no props and renders in the normal section body, inside a retry boundary; it reads the store through `getAppState()`. Phones list them and navigate back exactly like built-in sections. Ids must be unique across extensions and may not reuse a built-in id (`BUILTIN_SETTINGS_IDS` in `lib/settingsSections.ts`); `register()` throws otherwise. Unregistering removes the section; if it was open, Settings shows General.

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

## Primary views and the shell (Labs)

`views` contributes primary views: `{ id, label, icon, component }`, full-screen areas beside the notes UI (an Agent screen, say). The component takes no props and reads the store through `getAppState()`. With at least one view, the title bar shows a switcher (icon buttons, `--tap` sized on phones) with each view and Notes; it hides when there's only one option. `app.setPrimaryView(id)` switches (`'notes'` = the notes UI); `app.primaryView` is the current one, `app.activeView` the view on screen. A view mounts the first time it shows and then stays mounted, hidden, so it keeps its state; the notes panes likewise stay mounted under a view, so the editor keeps its text and undo. Settings and Changes open over whatever shows. Opening or creating a note switches back to Notes. Back (the phone's top-bar Back, Android's back button) goes to the previous primary view, then lets the host exit. View ids must be unique and may not be `notes`.

`shell` (one extension at most; a second one throws in `register()`) decides how the app starts:

```ts
shell: {
	labs: () => account.labs, // read reactively: back it with $state
	startView: () => 'agent'
}
```

`labs()` false means the notes UI (sidebar, list, editor, AI pane) isn't mounted at all: only the views show, and the title bar offers Settings directly. `startView()` names the view open at start (`'notes'` = the normal app). With no shell the app is exactly the notes app.

## Extension state

`loadExtState<T>(id)` / `saveExtState(id, value)` (from `registry.ts`) keep a small JSON value per extension id under the host state key `ext` (`platform.getState` / `setState`: electron-store on desktop, Preferences on mobile, per device, never synced). Saves are serialized and merge, so extensions never overwrite each other's entries; saving `null` removes the entry. Keep an extension's settings here rather than in the open `Settings` type. Secrets go to `platform.setSecret`, never here.

## Storage and publication invariants

Extensions own their domain schema and migrations. Namespaced metadata avoids collisions with existing Markdown flags. Account credentials and unpublished private data must not leak into synced notes. Future immutable publication should use separate immutable snapshots with stable IDs and content hashes, plus append-only revisions linking to previous snapshots; a UI read-only flag alone cannot enforce immutability. Enforcement belongs at every writer and the authoritative storage service. This foundation does not claim immutable storage or implement publishing, trading, account integration or investment features.

## Building an installable package

`bun run ext <name>` builds `extensions/<name>/` into `out/ext/<name>.fr5ax` (`scripts/build-ext.ts`, one Chromium 92 IIFE per file through `extensions/vite.ext.config.ts`). Two build-only manifest keys never reach the package: `entries` (package file → source entry; default `main.js` ← `src/main.ts`) and `alias` (module id → replacement source, e.g. to stub a dependency's unused parts). CommonJS dependencies see `typeof require === 'function'` as true, as in the app's own builds, so their bundled `require('x')` guards run. Scoped Svelte classes are `<ext name><4 base-36 chars>` (a hash of the component's path under `extensions/`, `cssHash`) rather than `svelte-<hash>`, which saved Money ~4 KB; don't select on them in tests.

`main.js` runs at every startup, so keep it a small bootstrap: register views / settings and claim folders, then `host.load()` the UI file when a view mounts. Money does this: `main.js` (no Svelte, ~1 KB) → `app.js` (the Svelte UI and store, loaded when the Money view opens) → `grid.js` (Jspreadsheet, loaded when the Transactions grid first shows; jSuites and the formula engine are aliased to small stubs in `src/grid/`) and `csv.js` (the CSV reader, `src/csv/parse.ts`, loaded when an import starts; a small own reader rather than PapaParse, which alone would cost ~19 KB). Budgets: `main.js` under 150 KB, the package under 450 KB — Money is at ~449.6 KB, so new UI has to pay for itself (share `ui/Modal.svelte`'s dialog / sheet and its button / field styles rather than copying them).

`host.files.save(name, text, mime)` uses `platform.saveFile` when the host has one: desktop a save dialog defaulting to `~/Downloads/<name>` (`file:save`), Android / iOS `Documents/fr5a/<name>` (Filesystem `Directory.Documents`, result `'saved'`); when Android refuses that write (Android 10 and older, no storage permission) it saves to the app's own files folder `Android/data/<app>/files/fr5a/<name>` (`Directory.External`) and returns `'saved-app'` — tell the user where it went; web a download (`'downloaded'`); the fake host records into `window.__savedFiles` and returns `window.__saveFileResult ?? 'saved'`. `host.files.pick(accept)` is a hidden file input (Playwright: `waitForEvent('filechooser')`).

`host.widget` (Android only, and only when the manifest lists `'widget'`) fills the APK's one generic home-screen widget (`HomeWidget.java` / `HomeWidgetPlugin.java`; `platform.setWidget` / `onWidgetAction` / `widgetLaunchAction`): `set(content)` takes a title, up to four `label · value` lines and one button `{ label, action }` (stored in `SharedPreferences("fr5a_widget")`; `null` = the empty "fr5a · Open" widget). The first extension to set content owns it (the owner is kept under the `ext` state key `widget`, so a cold start still routes); another extension's `set` throws and shows as its load error; uninstalling the owner empties the widget. Button presses go to the owner's `onAction` callbacks — the launch action once extensions have loaded, then live ones — queued until it subscribes, so subscribe in `activate` (Money's `main.js` does and relays to `app.js` through `WidgetRelay`). Whatever an extension sets is stored unencrypted outside the notes, so ask before putting an encrypted book's figures there (Money does). The fake host stores the content in `window.__widget`, plays a press with `window.__widgetAction(action)` and a cold-start one from `window.__widgetLaunch`.
