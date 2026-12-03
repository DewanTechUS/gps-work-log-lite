# GPS Work Log Lite — project guide

A static, installable web app (PWA) for hourly workers: GPS punch in/out, breaks, manual
shifts, pay estimates with weekly overtime, payment tracking, and printable/PDF reports.
Published with GitHub Pages at https://dewantechus.github.io/gps-work-log-lite/.

This repository holds **only the published website files**. There is no build step, no
framework and no dependencies: what is in the repo is exactly what is served.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | The whole app UI: header, sidebar menu, three cards (Current Shift, Dashboard, Shift History), phone tab bar, every dialog, and the inline SVG icon sprite. |
| `style.css` | App styles (layout, components, dialogs, print rules for the report). |
| `report.css` | Report styles. Shared by the in-app preview, printing, and the downloaded HTML report (which inlines this file). |
| `script.js` | All behaviour, in one IIFE. Sections are marked with `/* ===== */` banners. |
| `service-worker.js` | Offline cache (app shell). |
| `manifest.webmanifest` | Install metadata, icons, screenshots, shortcuts (`?open=report`, `?open=manual`). |
| `privacy.html`, `support.html` | Document pages; they reuse `style.css` (`.doc-body`, `.doc-page`). |
| `assets/` | Logo, icons, favicon, OG image, store screenshots. |

## Architecture (script.js)

- **Storage:** everything is in `localStorage` under the keys in `KEYS`. **Never rename a key
  or change a record shape incompatibly**: users' existing data depends on them. Loaders
  (`loadSettings`, `loadPay`, `normalizeShifts`, …) clamp and repair stored values.
- **Records:** punch shifts (`shifts`: `timeIn`, `timeOut`, `breaks[]`, `punchInLocation`,
  `punchOutLocation`, `gpsExceptions[]`, `awayEvents[]`, `editHistory[]`, optional `payment`)
  and manual shifts (`manual.shifts`: `startTime`, `endTime`, `unpaidBreakMinutes`, `edits[]`,
  optional `payment`). Payments live in `payments[]` and are linked by `'auto:<id>'` /
  `'manual:<id>'` keys.
- **Single source of truth for totals:** `summarize(period)`. Dashboard, history, report, PDF,
  CSV and the copied summary all read from it, so they always agree. Each shift's pay is
  rounded to the cent (`cents()`), and totals are sums of those rounded amounts. Overtime is
  weekly, using the configured week start.
- **Rendering:** `renderAll()` → `renderStatus`, `renderDashboard`, `renderHistory`, and the
  report if it is open. A 1-second interval updates only the live timer (`renderLive`).
- **Actions:** buttons carry `data-action="…"`; one delegated click handler dispatches through
  the `actions` map. Dialogs close via `[data-close]`, a backdrop click, or Escape.
- **Dialogs:** `openModal(id, focusSelector)` / `closeModal(id)` keep a stack, trap Tab focus
  and return focus afterwards. Without a `focusSelector` the dialog card itself gets focus.
  `confirmAction({...})` returns a Promise; destructive confirms start focused on Cancel.
- **PDF:** generated in-app with no library (`buildReportPdf`, vector Helvetica text, an
  optional JPEG logo). One month fits on one landscape Letter page.
- **iOS app bridge:** when `window.__WORKLOG_IOS__` is present (the native iOS wrapper, kept in
  a separate repository), printing, saving, sharing and notifications go through
  `nativePost(...)`, because WKWebView cannot do them.
- **Network:** only OpenStreetMap Nominatim (reverse geocoding and address search). All else is
  local.

## Design system

- **One card per section.** Inside a card there are no nested boxes: use spacing and thin
  dividers (`--line-soft`).
- **Radii:** cards 12px (`--radius`), controls 8px (`--radius-sm`), pills 6px (`--radius-xs`).
  Light shadow on cards only.
- **Colour:** white header, graphite text `#111827`, neutral grays, green primary actions
  (`--green`), red destructive actions, amber for breaks/warnings. No gradients.
- **Icons:** always inline SVG from the sprite at the top of `index.html`
  (`<svg class="ic"><use href="#i-…"/></svg>`), stroke style, `currentColor`. Never use text
  glyphs such as `×`, `▾`, `!` or `?` as icons. Close buttons are
  `<button class="icon-btn close-btn">` with `#i-close`.
- **Touch targets:** at least 40px (44px for inputs and main buttons). Inputs use 16px text so
  iOS does not zoom on focus.
- **Forms:** `.form-grid` (2 columns, 1 on phones) of `.field` labels. Fields align to the top,
  so an input never stretches when the neighbouring field has a hint.
- **Toasts** sit at the bottom; while a dialog is open they move to the top so they never cover
  dialog buttons.
- **Motion:** short (≤ .35s) and disabled under `prefers-reduced-motion`.

## Layout and breakpoints

| Width | Layout |
| --- | --- |
| < 720px (phones) | Single column, fixed bottom tab bar (Clock · History · Report · Menu), dialogs open as bottom sheets, report table becomes stacked rows. |
| 720–1099px (tablets, phone landscape) | Two columns: clock card on the left, dashboard and history on the right. Menu button opens the slide-in sidebar. |
| ≥ 1100px (laptops, desktops, iPad landscape) | Persistent sidebar plus the two columns. |

- The clock card is sticky only when the screen is at least 760px tall, so it can never be cut off.
- The four dashboard figures switch between 2×2 and one row using a **container query** on the
  dashboard card (`@container (min-width: 640px)`), not the screen width.
- Safe areas (`env(safe-area-inset-*)`) are respected for notches and home indicators.

Check every UI change at these sizes at least: 360×740 (small Android), 393×852 (iPhone),
844×390 (phone landscape), 820×1180 (iPad portrait), 1180×820 (iPad landscape), 1366×768
(laptop) and 1920×1080 (desktop). There must be no horizontal scrolling at any size.

## Release checklist

Every published change bumps the version in **four** places, keeping them equal:

1. `APP_VERSION` in `script.js`
2. `<span id="footerVersion">` in `index.html`
3. `CACHE_VERSION` in `service-worker.js` (otherwise installed apps keep the old files)
4. The commit message: `Web X.Y.Z: <short summary>`

If a new file must work offline, add it to `APP_SHELL` in `service-worker.js`.

## Conventions

- Plain ES2020+, `'use strict'`, no dependencies. Escape every user-supplied string inserted
  as HTML with `escapeHtml()`.
- User-facing text is short and plain. Pay is always described as an *estimate*.
- Keep the developer credit (Dewan Mahmud) in the menu footer and the report footer.
