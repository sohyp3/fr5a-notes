# fr5a vault format

```
format: 2
```

An fr5a vault is a folder of plain files, usually a git repository. The app has no database of
its own that matters: everything below is read from the files. This document is the contract for
any other program that reads or writes a vault, first of all the agent server, which has no fr5a
code and must follow these rules exactly.

The words MUST, MUST NOT, SHOULD and MAY are used as in RFC 2119. Paths are relative to the vault
root and use `/`.

Every rule is backed by the fixture vault in [`fixtures/vault/`](../fixtures/vault/) and its
expected reading in [`fixtures/vault.expected.json`](../fixtures/vault.expected.json). The app
checks them in `src/shared/vaultConformance.test.ts`; the server checks the same files. When a rule
changes, both sides fail until both are fixed (see section 10).

## 1. Files and folders

- A **note** is a file whose name ends in `.md`, `.markdown`, `.mdown`, `.txt` or `.csv` (any
  case), UTF-8 text. Its **id** is its vault path, e.g. `Projects/Spec.md`.
- A **CSV note** (`.csv`) is table text, never Markdown (since format 2):
  - its title is the file name without the extension; its snippet is the first row's non-empty
    cells joined by `·`. Readers MUST NOT read frontmatter, metadata comments (section 2),
    tags or note links from it: `<!-- pinned: true -->` or `#tag` in a cell is cell text;
  - so it is never pinned, locked, marked `ai: local` or encrypted, and writers MUST NOT add
    metadata lines to it or encrypt it (a comment line would be a table row);
  - the delimiter is the one the first line uses most out of `,` `;` and tab (outside quotes;
    `,` when none). Quoting is RFC 4180 (`"a, b"`, `""` for a quote). Writers keep the
    delimiter, the line ending (CRLF or LF) and whether the file ends with a line break, and
    quote a cell only when it holds the delimiter, a quote or a line break;
  - a cell whose text starts with `=` is a **formula** in Excel syntax (`=SUM(B2:B9)`), stored as
    that text. A literal text cell starting with `=` is written with a leading `'`
    (`'=not a formula`), the spreadsheet convention. The app keeps and shows formulas as text
    and never evaluates them; other readers (LibreOffice, the server) MAY.
- Readers MUST skip every path with a segment starting with `.` (dot-folders such as `.git`,
  `.fr5a`, `.obsidian`) and every `node_modules` folder, **except** saved chats in `.fr5a/chats/`
  (section 8), which are notes.
- `.fr5a/` is the app's folder:
  - `.fr5a/chats/`: saved AI chats (notes, see section 8);
  - `.fr5a/maps/<Name>.canvas`: mind maps (section 7);
  - `.fr5a/assets/`: pasted and dropped images, linked from notes (never encrypted);
  - `.fr5a/skills/*.md`: AI skill prompts (not notes);
  - `.fr5a/sessions/device/`: working AI transcripts. **Device-only**: git-ignored by
    `.fr5a/sessions/.gitignore`. Readers MUST ignore it and writers MUST NOT touch it;
  - `.fr5a/agent/`: reserved for the agent server's own files (section 9).
- `.fr5a_trash/` holds soft-deleted notes at their original path
  (`Projects/Old.md` → `.fr5a_trash/Projects/Old.md`; a taken name gets ` 2`, ` 3`, …). Trashed
  notes are not part of the vault's notes and MUST NOT be offered to the agent.
- **Hidden folders** (Settings → Advanced → Folders & storage) are a per-device display setting, stored outside the
  vault. They don't change how a note reads; a reader that can't see the setting treats those
  notes as ordinary.
- A folder with its own `.git` is a **nested repo** (for example `private/` synced to another
  remote). The root repo's `.gitignore` lists it, so its files never reach the root remote.
  Its notes are notes like any other.

Example (`fixtures/vault/`):

```
Plain.md                         note
Notes.txt                        note
Budget.csv                       CSV note
.fr5a/chats/Ask_about_Atlas.md   saved chat (a note)
.fr5a/maps/Plan.canvas           mind map
.fr5a/sessions/device/….md       ignored (device-only)
.scratch/Hidden.md               ignored (dot-folder)
.fr5a_trash/Projects/Old.md      trash
```

## 2. Note anatomy

A note is, in order:

1. optional **YAML frontmatter**: the file starts with a `---` line, then a block that reads as
   YAML mapping keys (its first non-comment line is a `key:` line), then a closing `---` line. A
   `---` block that doesn't read as YAML is ordinary body text (a divider);
2. optional **metadata comment lines**, one per line, exactly these keys:
   - `<!-- dir: rtl -->` / `<!-- dir: ltr -->`: text direction;
   - `<!-- pinned: true -->`: listed first;
   - `<!-- locked: true -->`: the app refuses to delete it;
   - `<!-- ai: local -->`: hidden from cloud AI (section 5);
3. the **body**.

Readers MUST read the metadata as follows (this is what the app's indexers do):

- `pinned`, `locked`, `aiLocal`: true when a line equal to the comment (spaces inside and around
  allowed, any case) appears **anywhere** in the file (see Known quirks).
- **Title**: drop the frontmatter and every metadata comment line; the title is the first line
  that is not blank and not a whole-line HTML comment (`<!-- … -->`), with up to six leading
  `#` and the spaces after them removed. No such line: the file name without its extension.
- **Snippet** (list preview, informative only): the body after the first heading, comment lines,
  images, table separator rows, dividers, list and task markers and the symbols `#>*_` `` ` `` `~`
  removed, whitespace collapsed, first 140 characters.
- Writers adding metadata MUST put it after the frontmatter and before the body, in the order
  `dir`, `pinned`, `locked`, `ai`. Removing a flag removes its line.

```
---
owner: me
---
<!-- dir: rtl -->
<!-- pinned: true -->
# Title here
```

CSV notes follow section 1 instead (fixtures: `Budget.csv`, `Private/Accounts.csv`).

Fixtures: `Plain.md`, `Frontmatter.md`, `RTL.md`, `Pinned_locked.md`, `Notes.txt`,
`Rules/Not frontmatter.md`, `Rules/Quirk_pin.md`, `Highlights.md` (a comment line above the
title).

## 3. Tags and note links

**Tags.** A tag is `#` then a letter (any script), then letters, marks, digits, `_` or `-`;
`/` separates nesting levels (`#work/atlas/todo`). Rules:

- The `#` MUST be at the start of a line or after whitespace (`a#b`, `x.com/#frag`, `` `#x` ``
  are not tags). `#2024` is not a tag (starts with a digit); `# Heading` is not (space).
- A trailing `/` is dropped (`#area/` → `area`).
- Tags are read from the body (frontmatter and metadata lines excluded). The frontmatter's own
  `tags:` key is not read.
- A note tagged `work/atlas` also counts under `work` (nesting).
- An encrypted note has no tags.

**Note links.** A link to a note is a plain Markdown link `[text](dest)` (not an image `![…]`)
whose destination has no URI scheme and ends in a note extension (a `?query` or `#anchor` is
ignored; `<…>` and `%20` are decoded). Links in fenced code or inline code don't count.
There is no `[[wiki]]` syntax. A link resolves to the first of:

1. `dest` relative to the linking note's folder (`/dest` = from the vault root);
2. `dest` from the vault root;
3. a note with the same file name (without extension), preferring one in the linking note's
   folder (a note that has moved);

matching ids case-insensitively. None: the link is broken.

```
[Spec](Spec.md)                       → Projects/Spec.md (relative)
[Plain](/Plain.md)                    → Plain.md (root)
[Old place](archive/Highlights.md)    → Highlights.md (by file name)
[Nowhere](Nowhere.md)                 → broken
```

Fixtures: `Projects/Tags.md`, `Projects/Links.md`, `RTL.md` (Arabic tag).

## 4. Encryption

An encrypted note is the same file with:

- its leading metadata comment lines (section 2) **in the clear**, first in the file (YAML
  frontmatter, if the note had any, is moved inside the message);
- then one ASCII-armored OpenPGP message: the first line after the metadata is
  `-----BEGIN PGP MESSAGE-----`, and the rest of the file is the message.

A note is encrypted exactly when that line follows the metadata. A note that merely quotes an
armored block further down is plain.

```
<!-- pinned: true -->
-----BEGIN PGP MESSAGE-----

wV4D…
-----END PGP MESSAGE-----
```

- **An encrypted note MUST NOT be decrypted by a server or agent.** The key exists only on the
  user's devices.
- Its title is the file name without extension; it has no tags, no snippet, no links. `pinned`,
  `locked` and `aiLocal` still read from the clear metadata.
- Writers MUST NOT write plain text over an encrypted file, and MUST keep the clear metadata
  lines when moving one.

"Encrypt all notes" in the app does this to every note except CSV notes, so a reader must expect a
vault with no readable note at all.

Fixtures: `Secret.md`, `Private/Diary.md`.

## 5. AI privacy

A note is **hidden from AI** when either:

- it carries `<!-- ai: local -->` (section 2), or
- it sits in (or below) a folder listed as hidden from cloud AI. That list is a per-device
  setting kept outside the vault.

Only providers that run on the user's own hardware may read a hidden note. From this format
version on, **every note hidden from AI is encrypted** (section 4) **and carries the marker**,
so a server can't read it whatever it knows of the device settings:

- hiding a note writes the marker in its clear header, then encrypts the body;
- hiding a folder lists it on the device, then marks and encrypts every note below it; notes
  created in or moved into it later get the marker and are encrypted too;
- un-hiding drops the marker but leaves the note encrypted.

CSV notes (section 1) can't carry the marker or be encrypted, so they are the exception: a CSV
note in a folder hidden from AI is hidden only on the devices that hold that folder list (see
Known quirks).

Older vaults may still hold plain notes carrying the marker, or plain notes in a listed folder.
Readers MUST still skip any note carrying the marker even when it is plain.

A note is **agent-readable** when it is a note or saved chat (section 1), not encrypted, not
hidden from AI, not in the trash and not under `.fr5a/sessions/device/`. A server that knows the
device's folder list MUST apply it to CSV notes too.

Fixtures: `Marked_local.md` (marker on a plain note), `Private/Diary.md` (in a hidden folder,
encrypted), `.fr5a/chats/Local_chat.md`. The fixture's folder list is
`fixtures/vault.expected.json` → `localOnlyFolders`. `Private/Accounts.csv`: a CSV note in that
folder, plain and unmarked (its `<!-- ai: local -->` cell is text), hidden only by the list.

## 6. Markdown extensions

fr5a stores everything as plain Markdown plus HTML comments. Readers MAY ignore these; writers
editing a note MUST keep them as they are (including the comment lines and their position).

- **Tasks**: `- [ ] item`, `- [x] done` (any bullet `-*+`, `[X]` too, may be indented).
- **Highlights**: a comment line marks the line below it (or above it, when no text follows the
  comment): `<!-- highlight -->` whole line yellow, `<!-- highlight: green -->` whole line in a
  color, `<!-- highlight: 4-12, pink 20-25 -->` character ranges (`[from, to)` offsets into the
  line). Colors: `yellow` (default), `green`, `blue`, `pink`, `purple`.
- **Images**: a line holding only `![alt](src)`, `src` relative to the note's folder (`/x.png`
  from the root, `https:` and `data:image` as is). An optional `<!-- size: N% -->` on the next
  line sets its width as a share of the text column. Pasted images live in `.fr5a/assets/`.
- **Dividers**: `---`, `***`, `___` (spaces between allowed) on their own line.
- **Tables**: GFM pipe tables.
- **Marp slides**: a note whose leading `---` frontmatter has `marp: true` is a
  [Marp](https://marp.app) deck; `---` lines in the body split it into slides. It is still a plain
  note (title, tags and links as usual) and stays editable as Markdown; the app only adds a Slides
  view. Readers treat it like any other note.

Fixtures: `Tasks.md`, `Highlights.md`, `Image.md` + `.fr5a/assets/dot.png`, `Table.md`.

## 7. Mind maps

Each map is one [JSON Canvas 1.0](https://jsoncanvas.org/spec/1.0/) file at
`.fr5a/maps/<Name>.canvas` (tab-indented JSON, trailing newline). Maps are not notes.

- Note nodes are `"type": "file"` with `"file"` = the note's id.
- fr5a's own fields sit under `"fr5a"` on a node or edge:
  - `tag`: a tag node, which gathers the notes carrying that tag (or one below it);
  - `exclude`: note ids taken off that tag node;
  - `from`: the id of the tag node that added this note node or edge.
- Writers MUST keep fields they don't know (on the file, nodes and edges) and entries they can't
  draw (no id, no position, an edge to a missing node), writing them back unchanged.
- Map text is stored in the clear even when notes are encrypted; note nodes store only the path.

```json
{
	"id": "t",
	"type": "text",
	"text": "#work/atlas",
	"x": 0,
	"y": 200,
	"width": 160,
	"height": 44,
	"fr5a": { "tag": "work/atlas", "exclude": ["Old.md"] }
}
```

Fixture: `.fr5a/maps/Plan.canvas` (tag node, unknown fields, an edge to a missing node). It MUST
round-trip byte for byte. More in [`docs/mind-maps.md`](mind-maps.md).

## 8. Saved chats

"Save to notes" writes an AI chat as a note in `.fr5a/chats/` (the folder is a setting; this is
the default). It is a plain note with no frontmatter:

```
<!-- ai: local -->          only when the chat read notes hidden from AI
# <chat title>

*AI chat · <YYYY-MM-DD> · <provider> · /<skill>*

> **You:** question

answer

---

> **You:** next question
```

- The byline starts with `AI chat` and parts are joined with `·` (provider and skill optional).
- Chats that read encrypted notes are saved encrypted.
- The working session behind it (`.fr5a/sessions/device/*.md`, device-only) keeps the
  frontmatter keys `title`, `created`, `provider`, `model`, `skill`, `notes`, `readAll`,
  `sensitive`, `saved` (this note's id), `savedHash`, `usage`. Nothing outside the device reads them.

Fixtures: `.fr5a/chats/Ask_about_Atlas.md`, `.fr5a/chats/Local_chat.md`,
`.fr5a/sessions/device/2026-11-30-120000-ask-about-atlas.md` (ignored).

## 9. Writing rules for other writers

Any writer that isn't the app (the agent server first of all):

- MUST keep frontmatter first and the metadata comment lines right after it (section 2).
- MUST NOT write plain text over an encrypted file, and MUST NOT decrypt one (section 4).
- MUST NOT read or write anything under `.fr5a/sessions/device/`.
- MUST keep file modification times meaningful: the app orders notes by mtime, so don't rewrite
  a file whose content is unchanged, and a sync or move MUST NOT bump the mtime of files it
  didn't edit.
- One writer per file: the agent writes its own files only under `.fr5a/agent/`, and edits a
  note only after the user approved that edit.
- MUST keep the Markdown extensions (section 6) and unknown map fields (section 7).
- Deleting a note SHOULD move it to `.fr5a_trash/` at its mirrored path, and MUST NOT delete a
  note marked `locked`.

## 10. Versioning

This is `format: 2`. Format 2 added CSV notes (section 1). Any change to a rule above bumps the number, and the fixtures and
`fixtures/vault.expected.json` (its `format` field) change in the same commit. Readers SHOULD
refuse a format number they don't know.

`fixtures/vault.expected.json` holds one entry per fixture file:

```
{ "kind": "note" | "chat" | "map" | "ignored" | "trash",
  "title", "tags", "pinned", "locked", "aiLocal", "encrypted",
  "links": [resolved id or null, in order],
  "agentReadable": boolean }
```

`map` and `ignored` entries carry only `kind` and `agentReadable`; `trash` entries have no
resolved links (`[]`).

## Known quirks

What the code does today, written down rather than changed:

- **Flags anywhere.** The indexers set `pinned` / `locked` / `aiLocal` when the comment line
  appears anywhere in the file, not only in the leading metadata. The editor's own
  pin / lock toggles only look at the first four body lines, and encryption keeps only the
  leading lines in the clear. Fixture: `Rules/Quirk_pin.md` (indexed as pinned).
- **A non-YAML `---` block is the title.** A note opening with `---` and prose reads as body, so
  its title is `---`. Fixture: `Rules/Not frontmatter.md`.
- **Tags in code.** Tags are read from fenced code blocks too (links are not). Fixture:
  `Projects/Tags.md` (`#infence`).
- **Two suffix styles.** A new note's taken name gets `_2`; a taken name in the trash or on
  restore gets ` 2`.
- **The hidden-from-AI folder list is per device.** Until a note in such a folder is encrypted,
  only the devices that know the list treat it as hidden.
- **CSV notes stay plain in hidden folders.** A `.csv` can't carry `<!-- ai: local -->` or be
  encrypted, so hiding a folder from AI leaves its CSV notes plain and unmarked: they are hidden
  only where the folder list exists. Fixture: `Private/Accounts.csv`.
- **Rules without a fixture file.** A nested repo needs a `.git` folder, which git can't commit,
  and hidden folders and the hidden-from-AI folder list live in device settings, not files.
