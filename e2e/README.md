# Two-Tier E2E + Localhost Web Dev (`e2e`)

## 1. Fast / Incremental E2E (agent & feature loop — seconds)

Reuses a warm Vite web dev server (port `5195`, no legacy plugin), runs 1 desktop project with `reducedMotion: 'reduce'`, and lazily builds extensions only when sources change.

```bash
# Run the whole fast suite
bun run test:e2e

# Run only what you touched by tag
bun e2e/run.ts fast @notes
bun e2e/run.ts fast @editor
bun e2e/run.ts fast @tasks
bun e2e/run.ts fast @tags
bun e2e/run.ts fast @csv
bun e2e/run.ts fast @marp
bun e2e/run.ts fast @maps
bun e2e/run.ts fast @ext
bun e2e/run.ts fast @spaces
bun e2e/run.ts fast @mobile

# Run a single file
bun e2e/run.ts fast notes.spec.ts
```

## 2. Full / Pre-Build E2E (before releases or big feature pushes)

Builds the real production web bundle (`out/web-e2e`, port `5295`), runs real Capacitor IndexedDB + real HTTP git sync (`5395`) on desktop & phone, plus the real-motion responsive touch matrix (phone, tablet portrait, tablet landscape).

```bash
bun run test:e2e:full
# Iterate on a failing full test without rebuilding the bundle:
bun e2e/run.ts full --no-build
```

## 3. Localhost Web Dev Host (test features in your browser with HMR)

```bash
# Offline IndexedDB web app with instant HMR (http://127.0.0.1:5198)
bun run dev:web:local

# Also start a local git remote on http://127.0.0.1:5390/repo.git (token: dev)
bun run dev:web:local -- --with-git
```
