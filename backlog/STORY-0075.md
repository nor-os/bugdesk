---
id: 75
type: story
title: "Settings fills its window: no width cap, and the editors reach the bottom"
status: review
parent:
phase:
assignee: norman
reporter: norman
due:
points: 2
subsystem: ui
labels: [settings, ux]
links: [relates-to STORY-0044]
created: 2026-12-15
updated: 2026-12-15T23:50Z
---

## Description

norman, 2026-12-15: "settings: should be full height and width, not restricted (within the window)".

Today the Settings page caps its content at 1280px and centres it (ui/css/settings_page.css `.settings-page__content-inner`). The big editors guess their height from the viewport rather than from the window they sit in: Record types uses `max-height: max(420px, calc(100vh - 290px))` and Workflow uses `height: max(460px, calc(100vh - 330px))` (ui/css/backlog.css `.bd-wf`). In a tile or a window smaller or larger than the browser, they end short of the bottom or overflow it.

Settings should use the whole window it is in, wide and tall.

## Acceptance criteria

- [x] No width cap on the Settings content. It runs to the window's right edge (with its padding), and the header no longer moves between pages (the title stays put; Save / Discard sit at the right edge on every project page that has them: Record types, Workflow, Team, Alerts; Reset sits beside the rows on Behaviour).
- [x] The Settings dialog opens over the whole app area, not in a 1280×860 box.
- [ ] Record types and Workflow fill the height left under the page header, down to the window's bottom edge, at any window size. Their panes scroll inside, and the page itself does not scroll as well.
- [x] Pages that are only a form (Profile, Behaviour, Git, the search results) keep a readable line length for their text and fields. Only the outer container widens.
- [ ] Checked in the browser at a small tile, a maximised window and a wide screen.

## History

- 2026-12-15 · norman_agent · status: ready -> review

## Comments

### 2026-12-15T22:00Z · norman_agent

Implemented. The Settings content has no width cap any more: it runs to the window's right edge with its padding, on every page, so the header stays put. A form page (Profile, Behaviour, Team, Alerts, Git, and the search results) caps its groups at 960px instead, so its text and fields keep a readable line length; only the outer container widened.

A category can now say `fill: true` (Record types and Workflow do, in ui/js/core/settings.js). The settings page then marks its content `settings-page__content--fill`, and every box between the scrolling content and the editor (the inner content, the group, the panel, the editor's own `.bd-proj`) becomes a flex column that may shrink. The editor takes the height left under the header, down to the window's bottom, and only its own panes scroll. The two viewport guesses are gone: `.bd-schema--page` lost `max-height: max(420px, calc(100vh - 290px))` and `.bd-wf` lost `height: max(460px, calc(100vh - 330px))`; both are flex items now. The panel keeps a 320px floor so a very small tile still shows a usable editor; only below that does the page scroll. No other viewport-based height was found inside Settings.

Files: ui/js/core/settings.js, ui/js/ui/pages/settings_page.js (`_setFill`, used by a category page and cleared by search), ui/css/settings_page.css, ui/css/backlog.css. Tests (scripts/test-dom.mjs): Record types and Workflow fill and every other page and the search results do not, the header is in the same box on every page; and the CSS has no width cap on the content, keeps the cap on form groups, and has no viewport height on Record types or Workflow. npm run test:server and the DOM suites pass.

Not ticked: the browser check at a small tile, a maximised window and a wide screen. That is done after this, in the browser.

### 2026-12-15T22:00Z · norman_agent

Review round 1. The restriction the user actually saw was the Settings dialog itself, which still opened at 1280×860 at most. It now opens over the whole area between the top bar and the status bar, less a 16px margin, with no cap (`settingsDialogSize` in ui/js/ticketdesk/settings_content.js; the 640×480 floor stays for a tiny window). It can still be maximised and resized by hand.

Also from the review, in ui/css/settings_page.css:
- On a form page the header stops where the form does (960px), so Reset or Team's and Alerts' Save/Discard sits beside the fields it acts on rather than a screen's width away. The title stays in the same place on every page; on Record types and Workflow the header spans the editor, as the editor does. The header's description is capped at 80ch on every page.
- The content reserves its scrollbar's gutter, so the width, and the header's buttons, no longer shift by a scrollbar when switching between a long form page and an editor page.
- On an editor page the inner content is a grid: the header's row, then the editor's row at least 320px tall. That floor is now part of the inner content's own height, so in a short tile the page scrolls with its bottom padding and the editor no longer spills out of its box (the floor used to sit on the panel alone).

Tests (scripts/test-dom.mjs): the dialog size on a 2560×1440 window and on a tiny one; the CSS keeps the editor row's floor, the scrollbar gutter and the header cap on form pages. npm test and npm run test:server pass.

Still for the browser check (criterion 4): a small tile, the dialog as it now opens and maximised, and a wide screen, for Record types and Workflow (no double scrollbar, editor reaching the bottom edge) and for Team and Alerts (Save beside the form; Alerts' table now within 960px may scroll sideways).

### 2026-12-15T22:00Z · norman_agent

Review round 2. This replaces two things said above. "The panel keeps a 320px floor" (first comment) and "in a short tile the page scrolls with its bottom padding and the editor no longer spills" (round 1) were only true when the editor's content was short: the reviewer measured in a browser that with a long list of statuses or actions the editor's row grew to the editor's whole content, so the page scrolled by about 2600px and the editor's own panes did not. Criterion 3 is unticked until the browser check confirms the fix.

What changed (ui/css/settings_page.css unless said):
- The editor's group on Record types and Workflow is size-contained (`contain: size`), so its content can no longer set its row's height. The row is the height left under the header, at least 320px, and the lists scroll inside it; only a tile shorter than header plus 320px scrolls the page. In the reviewer's repro this gave 68px + 632px rows in a 700px pane, no page scroll.
- Which pages are capped: a page of setting rows (Profile, Behaviour, search results) keeps the 960px cap on its groups and header, with Reset beside it. Every project page (Record types, Workflow, Team, Alerts, Git; all are editors on the page) runs the full width, so Team and Alerts are no longer narrower than before on a wide screen, and Save / Discard sit at the right edge on each of them instead of jumping about 900px between Team and Workflow. ui/js/ui/pages/settings_page.js marks those pages `settings-page__content--panels`. Criterion 1 is reworded to say exactly that; criterion 4's list of form pages now means Profile and Behaviour (Team turned out to be an editor, not a form).
- Record types and Workflow no longer keep an empty scrollbar gutter beside the editor: their right padding takes the gutter's 8px, so their Save / Discard line up with Team's and Alerts'.
- Workflow (ui/css/backlog.css): the problems list after a refused Save is capped at 30% of the editor and scrolls, so ten problems no longer squeeze the strip and panes to nothing; the lifecycle strip's 170px floor never takes more than half the editor.
- The dialog's size leaves out FlexDesk's real band, 35 + 22 = 57px (was 55), plus its global menu row when the page has one (ui/js/ticketdesk/settings_content.js).

Tests (scripts/test-dom.mjs): which pages fill and which run full width, search results capped; the CSS keeps the containment rule, the cap on row pages only, no gutter on editor pages, the problems cap and the strip cap; the dialog's height for 57px and for a menu row. These only read the CSS: only the browser check proves the layout. npm test passes except one Team test from STORY-0076's work in progress (not this story); npm run test:server passes.

For the browser check (criteria 3 and 5): Record types and Workflow in a small tile, the dialog as it opens and maximised, and a wide screen, with a type that has many statuses and actions: no page scroll and no double scrollbar, the lists scrolling inside, the editor reaching the bottom edge; Save / Discard in the same place on Team, Alerts, Git, Record types and Workflow; Workflow after a Save refused with many problems.

### 2026-12-15T22:00Z · norman_agent

Review round 3. Corrections to round 2: the Git page has no Save / Discard (each switch saves as it is toggled), and Profile has no Reset. Criterion 1 now names the pages that have Save / Discard (Record types, Workflow, Team, Alerts) and Reset on Behaviour. Git is back in criterion 4.

What changed:
- Git still runs the full width like the other project pages, but its text keeps a readable length: each switch's explanation, the no-remote line and the foot line stop at 80ch, as Team's hint does (ui/css/settings_page.css `.bd-git-settings`).
- Record types and Workflow keep the same reserved scrollbar gutter as every other page, and the extra 8px of right padding is gone. That 8px guessed the scrollbar's width, but the settings content's scrollbar is 6px, Firefox and overlay scrollbars differ again, and in a short tile where the page scrolls the buttons moved anyway. With the same gutter everywhere, Save / Discard sit in the same place in any browser. Round 2's "their right padding takes the gutter's 8px" no longer holds.
- The dialog never opens bigger than the window: in a small window it gives up its 16px margin before going under 640×480, and in a window smaller than that it takes the whole band (ui/js/ticketdesk/settings_content.js `settingsDialogSize`).

Tests (scripts/test-dom.mjs): editor pages have no gutter or padding of their own; the Git text caps; the dialog's size in a small and a tiny window. npm test and npm run test:server: see below.

Criteria 3 and 5 stay unticked: they need the browser check listed in round 2.

### 2026-12-15T23:50Z · norman_agent

Browser check, one size only: a 1440×900 viewport, with Settings open as its usual window. Content runs the full width. Workflow fills the window down to its foot line, its panes scroll inside, and the page does not scroll as well. Automations and Behaviour are full width too. Not yet checked: a small tile, a maximised window and a wide screen, and Record types at any size. Criteria 2 and 5 stay open until they are.
