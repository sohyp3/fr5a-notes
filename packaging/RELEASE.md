# Releasing fr5a

## Releases the apps install themselves

`bun run release --notes "What's new"` builds the desktop packages, the APK and (with `FR5A_WEB_TO`) the web app,
signs the list of them, uploads everything, and checks it from outside. Apps built with the same `FR5A_UPDATE_URL`
then show "fr5a <version> is ready". `--dry-run` stops before the upload and leaves the release in `dist/release/`.

Once:

1. `bun run release:key <folder outside the repo>` makes the key pair. **Back up the private key**: without it,
   installed apps refuse every later update. It never goes on the server or into git.
2. Make a folder the web server serves as plain files over https. Any server works. `*.json` and `*.asc` must not be
   cached (`Cache-Control: no-cache`).
3. Put these in the build's environment:

| Variable             | What                                                                  |
| -------------------- | --------------------------------------------------------------------- |
| `FR5A_UPDATE_URL`    | The folder's address, e.g. `https://example.com/updates/stable`       |
| `FR5A_UPDATE_PUBKEY` | The public key's file                                                 |
| `FR5A_SIGNING_KEY`   | The private key's file                                                |
| `FR5A_RELEASE_TO`    | Where to upload: `<ssh host>:<folder>`, or a folder on this computer  |
| `FR5A_WEB_TO`        | The same for the web app's folder; leave it out to release no web app |

Each time: raise `version` in `package.json`, commit, run the command. It refuses a version that isn't newer than the
one that's out. The newest three versions stay on the server. A bad release can't be taken back, since apps never go
to an older version: release a fixed one with a higher number.

A build without `FR5A_UPDATE_URL` never looks for updates. Neither does a copy another package manager owns (the AUR).

## Other channels

Distribution channels: **GitHub Releases** (AppImage + .deb), **AUR** (`fr5a-bin`).
npm is intentionally not used — see the note at the bottom.

### 1. Build the Linux artifacts

```sh
bun run dist:linux
```

Produces in `dist/`:

- `fr5a-<version>.AppImage` — portable, runs on any distro
- `fr5a-notes-<version>.pacman` — native Arch package (`sudo pacman -U dist/*.pacman`)
- `fr5a-notes_<version>_amd64.deb` — Debian/Ubuntu

All three are built independently from the same `dist/linux-unpacked/` — none is derived
from another. `bun run dist:arch` builds only the `.pacman`. (`bun run dist:aur` is a separate flow: it builds a package via the AUR
PKGBUILD to test exactly what AUR users will get.)

> On Arch, the `.deb`/`.pacman` steps need `libxcrypt-compat` installed (provides `libcrypt.so.1` for fpm).

### 2. Publish a GitHub Release

Tag must be `v<version>` (e.g. `v0.0.1`) so the AUR `source=` URL resolves.

```sh
git tag v0.0.1
git push origin v0.0.1

gh release create v0.0.1 \
  dist/fr5a-0.0.1.AppImage \
  dist/fr5a-notes_0.0.1_amd64.deb \
  --title "fr5a 0.0.1" --generate-notes
```

### 3. Publish / update the AUR package (`fr5a-bin`)

The PKGBUILD in `packaging/aur/` installs the published AppImage.

```sh
cd packaging/aur

# 1. bump pkgver to match the release, then pull the real checksum:
updpkgsums                     # rewrites sha256sums from the release URL
makepkg -si                    # local test install
namcap PKGBUILD                # lint (optional)
makepkg --printsrcinfo > .SRCINFO

# 2. push to the AUR (first time: clone ssh://aur@aur.archlinux.org/fr5a-bin.git)
git add PKGBUILD .SRCINFO
git commit -m "upgpkg: 0.0.1-1"
git push
```

On every new version: bump `pkgver`, `updpkgsums`, regenerate `.SRCINFO`, commit, push.

### Notes

- **Add a LICENSE file.** The PKGBUILD declares `MIT` but the repo has none. Pick a
  license, add `LICENSE`, and set `"license": "MIT"` in `package.json`.
- **Windows/macOS** builds cannot be produced from Linux (native `better-sqlite3`).
  Use the GitHub Actions workflow (`.github/workflows/build.yml`) — native runners.
- **Why not npm `-g`:** this is a ~150 MB Electron GUI app with a native module that
  would need recompiling on each user's machine, and npm gives no desktop integration.
  AppImage / .deb / AUR are the right channels.
