# Contributing to fr5a

Thanks for helping. fr5a is free software under the GNU AGPL v3.0 only (see [LICENSE](LICENSE)).

## Run the app

You need [Bun](https://bun.sh).

```sh
bun install   # also rebuilds better-sqlite3 for Electron
bun run dev   # launches the app with hot reload
```

If you see a native module error ("Could not locate the bindings file" or a `NODE_MODULE_VERSION` mismatch), run `bun run rebuild`.

## Checks

Every pull request must pass:

```sh
bun run check && bun run lint && bun run test
```

Changes to the UI should also pass the Playwright suite:

```sh
bun run test:e2e
```

Run `bun run format` to fix formatting before you commit.

## Architecture

Read [CLAUDE.md](CLAUDE.md) first. It explains how the app is built (Electron + Svelte 5 + TipTap, the platform layer, the raw-Markdown editor model) and the rules the code follows.

## Contributor License Agreement

Every pull request needs the [CLA](CLA.md) signed by each of its authors. You keep the copyright in your work; the CLA lets the project owner also ship it in the paid fr5a app.

When you open a pull request, the CLA bot comments on it. To sign, reply on the pull request with:

> I have read the CLA Document and I hereby sign the CLA

You only sign once. If the check doesn't update, comment `recheck`.
