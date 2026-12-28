# Host shell

The client renders its chrome through one object, `shell`, imported from the
`@shell` alias. The alias resolves to `apps/client/src/shell/default/` — a
neutral brand, no ambient background, no release-notes dialog — unless the
build sets `FCB_HOST_SHELL_DIR` to a directory of the same shape. That is how a
host site brands the builder without forking it.

## Contract

`apps/client/src/shell/contract.d.ts` is the authoritative description. In
short, the directory exports (from `index.jsx`) a frozen `shell` object with:

| Member | Purpose |
|---|---|
| `appName` | Product name for headings and accessible labels. |
| `Logo` | Brand mark component (`size`, `subtitle`, `showWordmark`, `className`). |
| `Background` | Ambient page background; may render nothing. |
| `ReleaseNotesProvider` | Wraps the app; receives `announce`. |
| `VersionStamp` | Small version label next to the brand. |
| `theme` | `AVAILABLE_THEMES`, `DEFAULT_THEME`, `normalizeTheme`, `applyTheme`, `readStoredTheme`, `storeTheme`, `getNextTheme`. The stored key is `theme`; values are `dark`, `light`, `retro`. |
| `effects` | Optional "Reduce effects" setting: `{ storageKey, read, store, apply }`. See below. |
| `links` | `legal` (required), optional `home`, `support` and `makeToken`, each `{ href, label, title? }`, and optional `tools` (see below). |

### Optional effects

A host with moving artwork, such as an animated `Background`, can offer a
"Reduce effects" switch by supplying `effects`: `storageKey` (the localStorage
key), `read(storage?)` (true when reduced; false when nothing is stored),
`store(value, storage?)`
(returns the value stored) and `apply(value, target?)` (writes the setting onto
the document root, for example `data-effects="reduced"`). When it is present the
theme menu ends with a "Reduce effects" switch; the builder applies the stored
setting at start-up, writes changes, and follows `storage` events from other
tabs. The host's artwork must stay still while the setting is on (and should also
honour `prefers-reduced-motion`). Hosts that leave `effects` out get no
switch; the default shell leaves it out because it has no moving artwork.

### Optional links

- `support` shows as a quiet, icon-only link among the top-bar utilities. Its
  accessible name and tooltip are `title ?? label`. It opens in a new tab.
- `tools` is the host's own navigation: a list of `{ href, label, title?, Icon?,
  group?, current? }`. When it is non-empty the top bar shows a "Tools" button
  (labelled from 1280 px, icon-only below) inside `<nav aria-label="Tools">`,
  opening a short list of the entries. `Icon` is a decorative component drawn at
  about 16 px. `group: "apps"` entries are separate apps: they follow a divider,
  carry a ↗ mark and say "(opens its own page)" in their tooltip. The
  `current: true` entry is this builder; it shows as the current page
  (`aria-current="page"`) rather than as a link. Links open in the same tab.
- `makeToken` adds "Make a token" to each character's Export menu, opening
  `href` in the same tab.

A host that leaves these out gets none of these controls.

The theme control reads `theme.AVAILABLE_THEMES` and shows "Theme: Retro"
style labels (each name capitalised), with a menu of the themes in that order.

The directory also supplies `theme.js`, a JSX-free module exporting
`AVAILABLE_THEMES` and `DEFAULT_THEME` (the same values as `shell.theme`; the
default shell's `index.jsx` imports them from it). The build imports it in Node
and writes `AVAILABLE_THEMES` into the inline pre-boot script of `index.html`
(the `__FCB_THEMES__` placeholder), which applies the stored theme before any
module loads; `DEFAULT_THEME` is the default for `VITE_FCB_DEFAULT_THEME`. A
shell directory without `theme.js`, or whose `DEFAULT_THEME` is not in its list,
fails the build.

The directory also supplies `styles.css`, imported as `@shell/styles.css`
before the client's own stylesheet. It must define the `--dmf-*` design tokens
listed in `src/shell/default/styles.css` for all three themes (including
`--dmf-header-background`, `--dmf-header-height`, which is a minimum height,
`--dmf-control-radius` and the `--dmf-type-*` steps; the client falls back to
56 px, 8 px and 11/12/14 px when a host omits the last ones), plus the
`.dmf-logo*`, `.dmf-versioned-brand*`, `.dmf-version-stamp` and `.dmf-sr-only`
rules its own `Logo` and `VersionStamp` rely on.

The top bar's menus (theme and Tools) also read a few optional tokens:
`--dmf-surface-border` (menu border and divider), `--dmf-panel-radius`,
`--dmf-control-height-compact` (item height), `--dmf-font-ui`,
`--dmf-focus-ring`, `--dmf-primary-text` (the checked theme) and
`--dmf-border-strong` (the edge of a switch). A host that defines them
gets a menu matching its own; the default shell leaves them out and the menus
fall back to the builder's tokens.

An empty character list, homebrew editor or spell list is drawn as a room on a
dungeon map. A host can colour the drawing for each theme with
`--dmf-ink-rock`, `--dmf-ink-floor`, `--dmf-ink-wall`, `--dmf-ink-hatch`,
`--dmf-ink-square`, `--dmf-ink-mark` and `--dmf-ink-door`. Without them it uses
the theme's own background, surface, text and border colours.

`--dmf-scrim`, also optional, dims the page behind dialogs and drawers.

## Build-time variables

| Variable | Default | Meaning |
|---|---|---|
| `FCB_HOST_SHELL_DIR` | `src/shell/default` | Directory the `@shell` alias resolves to. |
| `FCB_ASSET_OVERLAY_DIR` | unset | Directory served ahead of `public/` in development and copied over the build output (favicon, legal page). |
| `PUBLIC_BASE_PATH` | `/` | Vite `base`; the path the client is mounted at. |
| `FCB_HOST_PROXY_ORIGIN` | unset | In development, requests outside `PUBLIC_BASE_PATH` are proxied here. |
| `VITE_FCB_APP_TITLE` | `Forge Character Builder` | `<title>` and `application-name`. |
| `VITE_FCB_APP_DESCRIPTION` | generic | `<meta name="description">`. |
| `VITE_FCB_THEME_COLOR` | `#0b0f17` | `<meta name="theme-color">`. |
| `VITE_FCB_DEFAULT_THEME` | the shell's `DEFAULT_THEME` (`dark`) | Theme applied before any stored preference exists; must be one of the shell's themes. |

Tests always resolve `@shell` to the default shell, so they describe the
repository's own behaviour regardless of the host.

## Storage names

The client persists data in the browser under names the shell may set:

| `shell.storage` field | Default | Holds |
| --- | --- | --- |
| `database` | `fcb-local` | The IndexedDB database: characters, uploaded content, homebrew, settings, snapshots. |
| `keys.autosave` | `fcb-autosave` | The autosave switch. |
| `keys.activeCharacter` | `fcb-active-character` | The last active character. |
| `keys.splitView` | `fcb-split-view` | The split-view preference. |
| `packageToken` | `fcb-character-package` | The `format` token written into exported character packages. |
| `legacyPackageTokens` | none | Further package tokens the importer accepts. |

Browsers look these up by exact name, so a host that already has users under
other names keeps them here; a fresh deployment leaves `storage` out. Once
chosen for a deployment they must never change, or its users' stored
characters become unreachable.
