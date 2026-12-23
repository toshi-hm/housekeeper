/**
 * Known, not-yet-fixed axe-core violations, keyed by Storybook story id
 * (`<title-kebab>--<story-name-kebab>`, e.g. `atoms-expirybadge--expired`).
 *
 * This is the staged-rollout mechanism from issue #497: `.storybook/test-runner.ts`
 * skips the axe check entirely for any id listed here, so the CI job doesn't
 * fail the whole build on pre-existing issues that need a real component
 * fix rather than a CI-wiring change.
 *
 * The list is empty since #1452: every baselined `color-contrast` violation
 * has been fixed, so all stories are checked.
 *
 * Do not add new entries for newly-introduced stories going forward — new
 * stories are expected to pass; see docs/specs/accessibility.md for the broader a11y conventions.
 */
export const A11Y_BASELINE = new Set<string>([]);
