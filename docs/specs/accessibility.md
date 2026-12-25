# Accessibility Spec

## Status

This is a **baseline document**, not a compliance claim. It records the target
level, the conventions this codebase already uses (so new code stays
consistent), and an honest list of known gaps. It does not mean the app is
fully WCAG 2.1 AA compliant today — see [Known gaps](#known-gaps).

Originating issue: [#394](https://github.com/toshi-hm/housekeeper/issues/394)
(comprehensive a11y proposal). This PR is a first, scoped slice of that
proposal — see that issue for the full multi-phase rollout plan.

## Target

- **WCAG 2.1 Level AA** is the target conformance level for this app.
- Single-user, self-hosted context: there is no legal/contractual driver for
  this target, but it is the right bar for a mobile-first app that is
  sometimes used one-handed, in a kitchen, with wet/full hands, or while
  walking during shopping (see `.claude/skills/dev/uiux-review/PROJECT.md`
  for the usage-context notes that also motivate this).
- Conformance is **partially, automatically checked in CI** as of
  [#497](https://github.com/toshi-hm/housekeeper/issues/497): every
  `.stories.tsx` is run through `@storybook/test-runner` + `axe-playwright`
  (`.github/workflows/_a11y.yml`, wired into `ci.yml`), which surfaces the
  subset of WCAG issues axe-core can detect automatically (roughly the same
  ~30-50% of issues any automated a11y scanner catches — contrast, missing
  aria attributes, invalid roles, etc., not focus order or screen-reader
  phrasing). Pre-existing violations that need real fixes are tracked in a
  baseline allowlist (`.storybook/a11y-baseline.ts`) rather than blocking
  the rollout; see `docs/specs/storybook.md` for how that staged rollout
  works. This doc does not duplicate that mechanics — it's the conventions
  reference for both the automated checks and the parts axe-core cannot
  check (focus trapping, keyboard nav, live regions, etc., see below).
  As of [#754](https://github.com/toshi-hm/housekeeper/issues/754), a small
  set of axe-core checks also run in `e2e/*.spec.ts` (`.github/workflows/e2e.yml`)
  against real, routed, user-triggered dialog states — see "Known gaps"
  below for what that does and doesn't add over the Storybook sweep.

## Conventions used in this codebase

### 1. Accessible names for icon-only controls

Most interactive elements in this app that render only an icon (no visible
text) must have an accessible name via `aria-label`. Preferred sources, in
order:

1. An i18n key already used for a visible label elsewhere in the same flow
   (e.g. reuse a `cancelLabel` / `confirmLabel` prop that's already passed
   in, rather than inventing new text).
2. A dedicated key in the relevant feature namespace
   (`src/locales/{ja,en}/<namespace>.json`), e.g. `items.back`.
3. The shared `common` namespace for generic actions that repeat across
   features (`common.close`, `common.delete`). Pull it in with a second
   `useTranslation` call when the component's primary `t` is bound to a
   different namespace:

   ```tsx
   const { t } = useTranslation("items");
   const { t: tCommon } = useTranslation("common");
   // ...
   <Button size="icon" onClick={onClose} aria-label={tCommon("close")}>
     <X className="h-5 w-5" />
   </Button>;
   ```

   This pattern is already established in `PurchaseDialog.tsx` and is now
   also used in `BarcodeScanner.tsx`, `ScanToShoppingDialog.tsx`, and
   `ImageUploader.tsx`.

`title` alone is not sufficient going forward for new icon-only buttons —
it does provide an accessible name via the accname algorithm, but it also
implies a hover tooltip that mobile/touch users never see, and doesn't show
up in a screen reader's rotor/gesture navigation as clearly as
`aria-label`. Prefer `aria-label` (optionally alongside `title` if a visual
tooltip is also useful on desktop, as `ChatComposer`'s send button does).

### 2. Form inputs and error messages

Associate validation/error text with its input via `aria-describedby`
pointing at the element that renders the message, so screen readers
announce the error when the field receives focus. Follow existing examples
in `ItemForm.tsx` and the `Input`/`Textarea` primitives in
`src/components/ui/`.

### 3. Live regions for dynamic updates (toasts)

Toast notifications already announce themselves to assistive tech — no new
work was needed for this in the current PR, but the pattern is documented
here since it's the reference for any future dynamic-update UI (e.g. an
in-page "N items low on stock" banner that updates without navigation):

- `src/lib/toast.tsx`'s `ToastContainer` wraps all toasts in a container
  with `aria-live="polite"` and `aria-atomic="false"`, mounted once at the
  app root via `ToastProvider` in `src/main.tsx`.
- Each individual toast gets `role="status"` for informational/success/
  warning toasts, or `role="alert"` for error toasts (the latter is
  implicitly assertive, which is appropriate — errors should interrupt).

Any new "ambient" status UI (stock-change banners, background sync
indicators, etc.) should either reuse the toast system or follow this same
`aria-live="polite"` (or `role="status"`) pattern rather than relying on
purely visual feedback.

### 4. Focus trap / modal dialogs

This app does not use Radix's `Dialog` primitive for its custom overlay
components — they're hand-rolled `fixed inset-0` overlays. That means focus
trapping, initial focus, and focus restoration are **not** free from the
framework.

`useDialogA11y` (`src/hooks/useDialogA11y.ts`, added for
[#631](https://github.com/toshi-hm/housekeeper/issues/631)) is the shared
hook for this: pass it `{ open, onClose, disableClose? }`, attach the
returned ref to the dialog panel element (with `role="dialog"`
`aria-modal="true"` `aria-labelledby={titleId}` `tabIndex={-1}`), and it
handles Escape-to-close, Tab/Shift+Tab focus trapping within the panel,
moving focus into the panel on open, and restoring focus to whatever was
focused before on close. `onClose`/`disableClose` are read from refs
internally so the effect only re-runs on `open` transitions, not on every
render of a caller that passes a fresh closure each time.

`BulkMoveDialog`, `QRCodeDialog`, `ScanToShoppingDialog`, `PurchaseDialog`,
`ConfirmDialog` (`role="alertdialog"` + Escape handler), and the
stacking-confirmation dialog in `NewItemPage.tsx` all use this hook.
`InventoryChatPanel` predates the hook and has its own equivalent
hand-rolled focus trap (the pattern `useDialogA11y` was extracted from). A
future cleanup could migrate it onto `useDialogA11y` too.

New modal-style components should use `useDialogA11y` rather than
reinventing this mechanism.

### 5. Tabs (roving tabindex)

Custom `role="tablist"`/`role="tab"` UI (the info/lots/history tabs on the
item detail page, the planned/purchased tabs on the shopping list) must
follow the WAI-ARIA Authoring Practices tabs pattern, not just
`role`/`aria-selected`:

- Each tab gets `aria-controls` pointing at its panel's `id`; each panel
  gets `role="tabpanel"` + `aria-labelledby` pointing back at its tab's
  `id` (generate ids with `useId()`).
- Only the selected tab has `tabIndex={0}`; the rest have `tabIndex={-1}`
  ("roving tabindex") so a single `Tab` press skips the whole tablist,
  and `ArrowLeft`/`ArrowRight`/`Home`/`End` move focus (and selection)
  between tabs instead.

`useRovingTabs` (`src/hooks/useRovingTabs.ts`, added for
[#632](https://github.com/toshi-hm/housekeeper/issues/632)) implements this:
pass it the ordered list of currently-visible tab ids, the active tab, and
its setter; spread the returned `tablistProps` onto the `role="tablist"`
container and `getTabProps(tab)` onto each tab button. If some tabs are
conditionally rendered (e.g. a "lots" tab that only exists when the item
has lots), pass only the currently-visible ids — the hook re-derives
next/prev/wrap-around from whatever list it's given on each render, so it
doesn't need to know why a tab is hidden.

New tab UIs should use `useRovingTabs` rather than reimplementing
`aria-selected`-only tabs.

## Known gaps

This list exists so the next contributor doesn't have to rediscover these
by hand. None of these are fixed by this PR — they're scoped out
deliberately (see PR description) and are good candidates for follow-up
issues:

- ~~`ConfirmDialog` has no focus trap~~ **Fixed.** `ConfirmDialog` now uses
  `useDialogA11y` like the other dialogs listed in "Focus trap / modal
  dialogs" above (`PurchaseDialog`, `BulkMoveDialog`, `ScanToShoppingDialog`,
  fixed for [#631](https://github.com/toshi-hm/housekeeper/issues/631)); this
  line was left stale after that fix landed and is corrected here as a
  drive-by while updating this section for
  [#754](https://github.com/toshi-hm/housekeeper/issues/754).
- **CI a11y checks only cover what axe-core can detect statically — now
  partially closed for E2E-reachable states ([#754](https://github.com/toshi-hm/housekeeper/issues/754)).**
  [#497](https://github.com/toshi-hm/housekeeper/issues/497) wired
  `@storybook/test-runner` + `axe-playwright` into CI (see above), but that
  only ran axe-core against isolated `.stories.tsx` snapshots — no real
  routing, no real user-triggered dialog opens, no focus-trap state. As of
  #754, `e2e/fixtures/a11y.ts`'s `expectNoA11yViolations()` runs the same
  axe-core engine against the actual rendered DOM at three real,
  routed-and-interacted checkpoints (`.github/workflows/e2e.yml`, gating
  every PR): `PurchaseDialog` open (`e2e/main-flow.spec.ts`), `BulkMoveDialog`
  open (`e2e/bulk-actions.spec.ts`), and `ConfirmDialog` open
  (`e2e/bulk-actions.spec.ts`). #1041 adds the category management page and
  its delete `alertdialog` (`e2e/categories.spec.ts`). This is still a small,
  hand-picked slice (4 checkpoints across 3 specs), not a sweep of every route/state — most
  interactive states are still only checked via the Storybook snapshot path
  or not at all. Focus order, keyboard-trap _correctness_ (axe-core can see
  that `role="dialog"`/`aria-modal` are present, not that Tab actually stays
  inside the panel), and screen-reader announcement quality still require
  the manual walkthroughs called out below.
  Concretely, this immediately caught a real violation the Storybook sweep
  had been missing: `ConfirmDialog`'s default (destructive) confirm button
  failed WCAG AA color contrast (3.59:1 vs the required 4.5:1) — invisible
  to CI because `components-molecules-confirmdialog--default` is listed in
  `.storybook/a11y-baseline.ts` and so skipped there entirely. Fixed by
  darkening `--destructive` in `src/index.css` (now ~5.78:1). The baseline
  entries for the stories sharing this styling were removed in #1446.
- **色トークンの使い分け（#1446）。** `--warning` / `--destructive` は背景用、
  `--warning-text` / `--destructive-text` は文字用。`text-warning` /
  `text-destructive` は `src/index.css` の `--text-color-*` で自動的に文字用の色に
  なるので、呼び出し側で色を選び直さない。両テーマの 4.5:1 以上は
  `src/test/contrast.test.ts` で固定している。`dark:` は `.dark` クラスに連動する。
- **半透明で文字を薄くしない（#1452）。** 使い切り・購入済みの行は、行全体の `opacity` では
  なく `text-muted-foreground` と、破線の枠・「使い切り」の文字・チェック・取り消し線で
  区別する。タグの色は利用者が選ぶので、文字には使わず点・枠・薄い背景だけに使う。
  axe は、文字と背景が同じ色の場合と、リンクが上に重なった文字を違反ではなく「判定不能」と
  して扱うため、CI では検出できない。
- **グラフの色（#1452）。** 凡例は通常の文字色、軸は補助の文字色で、`src/index.css` が Recharts の
  既定の色を上書きする。系列の色は印と棒だけに使い、凡例のあるグラフでは両テーマで 3:1 以上にする。
- **The a11y CI baseline is empty (#1452).** Stories listed in
  `.storybook/a11y-baseline.ts` are skipped entirely rather than checked
  with a relaxed rule set, so do not add entries for new violations.
- **`bun test`'s axe-core coverage is opt-in per test, not exhaustive
  (#1088).** `src/test/a11y.ts`'s `expectNoA11yViolations()` runs axe-core
  directly against `@testing-library/react`-rendered DOM (happy-dom) and is
  wired into a handful of components so far (`ConfirmDialog`, `QRCodeDialog`);
  most `src/components/**/*.test.tsx` files still have no accessibility
  assertion at all. Add it to a component's test file when creating or
  meaningfully changing that component, per the `unit-test` skill — it isn't
  auto-applied.
- **This PR's icon-button sweep was not exhaustive.** It covered
  `src/components/` and fixed the icon-only buttons found missing an
  accessible name at the time of writing. `src/routes/` was not swept, and
  future components should be checked against the convention in
  [§1](#1-accessible-names-for-icon-only-controls) rather than assumed
  covered.
- **Color-only state is avoided in some but not all places.** `ExpiryBadge`
  intentionally pairs color with text per the `uiux-review` skill's
  project notes, but this has not been audited component-by-component
  across the whole app.
- **Keyboard-only manual walkthroughs have not been performed** for every
  screen (only spot-checked where issues were reported, e.g. #556). A full
  keyboard-nav pass across all routes is part of the original #394
  proposal's scope, not this PR's.

## Related specs and issues

- Full original proposal: [#394](https://github.com/toshi-hm/housekeeper/issues/394)
- Focus trap reference implementation: [#556](https://github.com/toshi-hm/housekeeper/issues/556) / [#577](https://github.com/toshi-hm/housekeeper/pull/577)
- CI automation (axe-core via `@storybook/test-runner`): [#497](https://github.com/toshi-hm/housekeeper/issues/497),
  implemented in `.github/workflows/_a11y.yml` / `.storybook/test-runner.ts`
- Routed E2E axe-core checkpoints (real dialogs, not story snapshots):
  [#754](https://github.com/toshi-hm/housekeeper/issues/754), implemented in
  `e2e/fixtures/a11y.ts` and used from `e2e/main-flow.spec.ts` /
  `e2e/bulk-actions.spec.ts`
- Unit-test axe-core checks (`bun test`, opt-in per component):
  [#1088](https://github.com/toshi-hm/housekeeper/issues/1088), implemented in
  `src/test/a11y.ts`
- Inventory chat panel a11y requirements: `docs/specs/features/inventory-chat.md`
- UI/UX review checklist (includes a11y-adjacent usage-context notes):
  `.claude/skills/dev/uiux-review/PROJECT.md`
