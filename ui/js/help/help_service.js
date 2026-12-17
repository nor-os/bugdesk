/**
 * HelpService - Centralized help content management
 *
 * Loads, caches, and provides access to markdown help content. BugDesk's
 * topics are inline, in HELP_TOPICS below.
 *
 * Features:
 * - Lazy loading of help content
 * - In-memory caching
 * - Markdown-to-HTML rendering
 * - Topic-based organization
 * - Keyword search
 *
 * FlexDesk's HelpModal draws it: see installHelp at the bottom.
 */

import { setHelpProvider } from '@flexdesk/widgets';
import { storeHas, trackerOffReason } from '../core/app_identity.js';
import { pageConfig } from '../core/page_config.js';

// ═══════════════════════════════════════════════════════════════════════════
// Simple Markdown Parser
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Simple markdown-to-HTML converter.
 * Supports: headers, bold, italic, code, links, lists, blockquotes, hr, images.
 *
 * For more complex rendering, consider loading marked.js from CDN.
 *
 * @param {string} markdown - Markdown source
 * @returns {string} HTML output
 */
/** Text made safe inside a double- or single-quoted attribute. */
const attr = (s) => String(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * A link or image target fit for an attribute: http(s), mailto or a relative
 * address (`#topic`, `/path`, `file.png`) as written, quotes escaped so it
 * cannot leave the attribute; any other scheme (`javascript:`, `data:`) is
 * dropped for `#`. The scheme is read the way a browser reads it, with the
 * whitespace and control characters it ignores taken out.
 */
function safeUrl(url) {
    const probe = [...String(url)].filter((c) => c.charCodeAt(0) > 0x20 && c.charCodeAt(0) !== 0x7f).join('');
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(probe);
    if (scheme && !/^(https?|mailto)$/i.test(scheme[1])) return '#';
    return attr(String(url).trim());
}

function parseMarkdown(markdown) {
    if (!markdown) return '';

    let html = markdown.replace(/\r\n/g, '\n');

    // Escape HTML entities (but preserve our markdown). A decimal character
    // reference is kept as one: it is how text from outside the help (a type's
    // label, `projectTypesSection`) reaches the page with no character the
    // rules below would read as markup.
    html = html
        .replace(/&(?!#\d{1,7};)/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    // Code blocks (``` ... ```)
    html = html.replace(/```(\w*)\n([\s\S]*?)```/g, (match, lang, code) => {
        const langClass = lang ? ` class="language-${lang}"` : '';
        return `\n<pre><code${langClass}>${code.trim()}</code></pre>\n`;
    });

    // Inline code (`...`)
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');

    // Tables - must be processed before other block elements
    html = html.replace(/^(\|.+\|)\n(\|[-:\s|]+\|)\n((?:\|.+\|\n?)+)/gm, (match, headerRow, separatorRow, bodyRows) => {
        // Parse header
        const headers = headerRow.split('|').slice(1, -1).map(c => c.trim());

        // Parse alignment from separator row
        const alignments = separatorRow.split('|').slice(1, -1).map(c => {
            const cell = c.trim();
            if (cell.startsWith(':') && cell.endsWith(':')) return 'center';
            if (cell.endsWith(':')) return 'right';
            return 'left';
        });

        // Parse body rows
        const rows = bodyRows.trim().split('\n').map(row =>
            row.split('|').slice(1, -1).map(c => c.trim())
        );

        // Build HTML table
        let tableHtml = '<table class="help-table">\n<thead>\n<tr>';
        headers.forEach((header, i) => {
            const align = alignments[i] || 'left';
            tableHtml += `<th style="text-align:${align}">${header}</th>`;
        });
        tableHtml += '</tr>\n</thead>\n<tbody>\n';

        rows.forEach(row => {
            tableHtml += '<tr>';
            row.forEach((cell, i) => {
                const align = alignments[i] || 'left';
                tableHtml += `<td style="text-align:${align}">${cell}</td>`;
            });
            tableHtml += '</tr>\n';
        });

        tableHtml += '</tbody>\n</table>\n';
        return tableHtml;
    });

    // Headers (# to ######)
    html = html.replace(/^######\s+(.+)$/gm, '<h6>$1</h6>');
    html = html.replace(/^#####\s+(.+)$/gm, '<h5>$1</h5>');
    html = html.replace(/^####\s+(.+)$/gm, '<h4>$1</h4>');
    html = html.replace(/^###\s+(.+)$/gm, '<h3>$1</h3>');
    html = html.replace(/^##\s+(.+)$/gm, '<h2>$1</h2>');
    html = html.replace(/^#\s+(.+)$/gm, '<h1>$1</h1>');

    // Horizontal rule
    html = html.replace(/^---+$/gm, '<hr>');
    html = html.replace(/^\*\*\*+$/gm, '<hr>');

    // Bold and italic
    html = html.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    html = html.replace(/___([^_]+)___/g, '<strong><em>$1</em></strong>');
    html = html.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    html = html.replace(/_([^_]+)_/g, '<em>$1</em>');

    // Links [text](url)
    html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (m, text, url) => `<a href="${safeUrl(url)}" target="_blank" rel="noopener">${text}</a>`);

    // Images ![alt](url)
    html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (m, alt, url) => `<img src="${safeUrl(url)}" alt="${attr(alt)}" class="help-image">`);

    // Blockquotes
    html = html.replace(/^&gt;\s+(.+)$/gm, '<blockquote>$1</blockquote>');
    // Merge consecutive blockquotes
    html = html.replace(/<\/blockquote>\n<blockquote>/g, '<br>');

    // Unordered lists - capture consecutive list items
    html = html.replace(/^[\-\*]\s+(.+)$/gm, '{{LI}}$1{{/LI}}');
    html = html.replace(/({{LI}}.*?{{\/LI}}\n?)+/g, (match) => {
        const items = match.replace(/{{LI}}(.*?){{\/LI}}\n?/g, '<li>$1</li>');
        return `<ul>${items}</ul>\n`;
    });

    // Ordered lists
    html = html.replace(/^\d+\.\s+(.+)$/gm, '{{OLI}}$1{{/OLI}}');
    html = html.replace(/({{OLI}}.*?{{\/OLI}}\n?)+/g, (match) => {
        const items = match.replace(/{{OLI}}(.*?){{\/OLI}}\n?/g, '<li>$1</li>');
        return `<ol>${items}</ol>\n`;
    });

    // Paragraphs (double newline)
    html = html.replace(/\n\n+/g, '</p><p>');
    html = `<p>${html}</p>`;

    // Clean up empty paragraphs and fix nesting
    html = html.replace(/<p>\s*<\/p>/g, '');
    html = html.replace(/<p>\s*(<h[1-6]>)/g, '$1');
    html = html.replace(/(<\/h[1-6]>)\s*<\/p>/g, '$1');
    html = html.replace(/<p>\s*(<ul>)/g, '$1');
    html = html.replace(/(<\/ul>)\s*<\/p>/g, '$1');
    html = html.replace(/<p>\s*(<ol>)/g, '$1');
    html = html.replace(/(<\/ol>)\s*<\/p>/g, '$1');
    html = html.replace(/<p>\s*(<pre>)/g, '$1');
    html = html.replace(/(<\/pre>)\s*<\/p>/g, '$1');
    html = html.replace(/<p>\s*(<blockquote>)/g, '$1');
    html = html.replace(/(<\/blockquote>)\s*<\/p>/g, '$1');
    html = html.replace(/<p>\s*(<hr>)/g, '$1');
    html = html.replace(/(<hr>)\s*<\/p>/g, '$1');
    html = html.replace(/<p>\s*(<table)/g, '$1');
    html = html.replace(/(<\/table>)\s*<\/p>/g, '$1');

    // Clean up stray newlines but NOT inside pre/code blocks
    // Replace single newlines with space (not <br>) for better paragraph flow
    html = html.replace(/<\/p>\n<p>/g, '</p><p>');
    html = html.replace(/([^>\n])\n([^<\n])/g, '$1 $2');

    return html;
}

// ═══════════════════════════════════════════════════════════════════════════
// Help Topics Registry
// ═══════════════════════════════════════════════════════════════════════════

/**
 * The help categories, in sidebar order. FlexDesk's HelpModal reads them as
 * `{key: {label, icon}}` (see installHelp below).
 */
export const HELP_CATEGORIES = {
    basics: { label: 'Getting started', icon: 'school' },
    records: { label: 'Working with records', icon: 'edit_note' },
    reference: { label: 'Reference', icon: 'menu_book' },
};

/**
 * Registry of BugDesk help topics. Content is inline so the help modal
 * works without a separate /help/*.md tree on disk.
 *
 * Written against the app as it is, not as it was planned: when a page, a
 * key or a Settings section moves, this is one of the places that has to
 * follow (the keyboard topic especially: FlexDesk's keymap in
 * ui/vendor/flexdesk/wm.js, the DataTable's list keys, md_editor.js).
 */
const HELP_TOPICS = {
    'getting-started': {
        title: 'Getting started',
        category: 'basics',
        keywords: ['introduction', 'tutorial', 'beginner', 'first steps', 'overview',
                   'project', 'projects.toml', 'top bar', 'chip', 'page', 'rail', 'panel',
                   'new item', 'search', 'file a bug', 'new bug', 'markdown', 'git'],
        markdown: `# Getting started

BugDesk keeps bugs and feature work as plain markdown files in your
repository: one file per record, a YAML front matter block followed by
a Description, a History and a Comments section. There is no database.
An AI coding agent reads and edits the same files you triage here, and
git keeps the history next to the code the records describe.

Each project has two stores:

| Store | Records | Lives in |
|---|---|---|
| Bugs | \`BUG-NNNN.md\` (types Bug, Regression, Chore) | \`bugs/\` |
| Backlog | \`EPIC-\`, \`STORY-\`, \`TASK-NNNN.md\` (and \`PROJ-\` above epics) | \`backlog/\` |

A project may have only one of the two; the page for the other is then
not offered at all.

## Projects

The projects BugDesk serves are listed in \`projects.toml\` (see
\`BUGDESK_PROJECTS\`); each one opens at \`/p/<name>/\`. The **project
field** in the middle of the top bar shows the one you are in. Click it,
or press **Ctrl/⌘ + P**, to switch: type to narrow the list, **Enter**
to go there, add a project from the last row, remove one with
**Shift + Del**.

## The top bar

The chips in the top bar are the pages of the project, in this order:

| Page | What it is | Key |
|---|---|---|
| **Bugs** | the Bugs home, a dashboard; the bug queue is a filter away in the rail | **F1** |
| **Backlog** | the Backlog home, a dashboard; the epic → story → task tree is a view away in the rail | **F2** |
| **Tracker** | the tracker shared by every project, if one is set up | **F3** |

A missing page moves the later ones up a key. Dashboards have no chip:
each page lists its own at the top of its left rail (see **Dashboards**). **New Item** opens one
form for any record: its Type decides the store (Bug, Regression or
Chore go to the bugs; Epic, Story or Task to the backlog; a type of
the project's own goes to its store, see **Record types**). The Bugs
page's own **New** button opens the full bug form. **Ctrl/⌘ + K** puts
the caret in the search field at the top: full-text search across both
stores (and the tracker). **Ctrl/⌘ + F** finds text in the open item.

The menu at the top left (☰) lists every Settings page — Profile,
Behaviour, Record types, Workflow, Team, Planning, Alerts, Automations, Git — each
opening Settings on it, then "Change your name…" and Help, with "About".

## Rails and panels

The **left rail** follows the page in front: the filters on Bugs, the
views and work packages on Backlog, and on every page that page's
**Home** and dashboards at the top. The
**right panel** is the team: who is on what. The **bottom panel** has
two tabs, **Alerts** (what your alert rules flagged) and **Changes**
(what is not committed or pushed yet). The buttons at the top right
show and hide each panel; they are remembered per desktop.

Every page lives in a **tile** you can split, tab, float as a window
or move to another desktop. See **Keyboard shortcuts**.
`,
    },

    'bugs-lifecycle': {
        title: 'Bugs and their lifecycle',
        category: 'basics',
        keywords: ['lifecycle', 'stage', 'status', 'open', 'investigation', 'testing',
                   'closed', 'reopen', 'move', 'transition', 'message', 'action',
                   'workflow', 'custom status', 'duplicate', 'queue', 'resolution', 'wontfix',
                   'link', 'flow', 'home', 'reset to default'],
        markdown: `# Bugs and their lifecycle

## The four stages

| Status | Usually on | Meaning |
|---|---|---|
| Open | you | filed, and nobody should be on it yet |
| Investigation | the agent | being investigated and fixed |
| Testing | you | fixed; waiting for you to verify |
| Closed | you | verified and done |

\`\`\`
open ──▶ investigation ⇄ testing ──▶ closed
  ▲            (every stage can go back to open;
  └─────────    closed reopens to open)
\`\`\`

A bug's page shows its stage as a chevron strip, with **Action**
buttons for the moves the lifecycle allows from where it is now (from
Testing, for example: "Back to investigation", "Close" or "Back to
open"). **Close** is offered from every stage, so a non-issue or a
wontfix needn't be walked through testing. The same moves are at the
top of a row's right-click menu in the queue and in search results.

## A move comes with its message

Every move except **Start investigation** asks for a message: why it
is closed, what to test, what still fails. The message is saved as a
comment in the same write as the status change, tagged with the move
("Testing → Closed"). If you commented on the bug in the last five
minutes, that comment becomes the message and no dialog opens. A move
saves the bug at once, together with any edits still pending in its
form.

## How it ended: the resolution

**Close** also asks how the bug ended, in the same dialog as the
message: Fixed (the default), Won't fix, Cannot reproduce, Not a bug,
Works as designed or Duplicate. It is saved as the bug's
**Resolution**, shown on its page (where it can be changed) and
offered in the filter editor. A move into a finished status of your own
asks too; **Reopen** clears it. Backlog items are asked when they are
dropped (Won't fix first), not when they are done. A type that hides
Resolution in **Settings › Record types** is not asked.

Which resolutions are offered belongs to the status a record moves
into. Under **How a record ends** in **Settings › Record types**, each
finished status of a type asks for any resolution, only some of them,
or none, and says which to preselect; the same place adds a project's
own resolutions (Answered, Obsolete …) beside the six. The Resolution
field on a record's page offers what its current status allows, and
still shows a value from before the list changed rather than dropping
it. The filter editor offers every resolution of the store.

## Mark as duplicate

**Mark as duplicate and close** picks the bug or item this one
duplicates, links it \`duplicates\`, sets the resolution to Duplicate,
says so in a comment, closes this bug and leaves a comment on the
other record, all in one save. On a backlog item it is **Mark as
duplicate and drop**. Cancelling the picker changes nothing.

## Making it your own

The four stages are the default. In **Settings › Record types** a
project can add statuses of its own (each one active, waiting or
finished), and they show up as "Move to …" moves and as filters. In
**Settings › Workflow** each type's moves can be changed, and a move
can run a flow: ask questions (text, a choice, or a record picked
from either store), set or clear fields (the assignee and the
resolution too), add a comment, add a link, branch. Custom actions,
such as "Blocked", sit beside the moves. Mark as duplicate is one of
every type's actions there, built from those steps, so a project can
rename it, change what it does or remove it. A removed one stays
removed.

A type of the project's own is listed there beside the built-in ones.
Until its moves are changed, it moves along its own statuses: on to
the next one, back to the one before, and into each finished one (Drop
for the one that holds the dropped role); a finished record reopens.
Its flows can set and check its own fields.

## The Bugs home

The **Bugs** chip opens the Bugs home, a dashboard like any other (see
Dashboards): **Open bugs by severity**, **Opened and closed per week**
(the last 12 weeks), **On me or my agent**, **Needs my reply** and **In
testing**. "Me" is whoever is looking at it. Move, resize, add, remove
or configure a tile, and the changed home is saved in the project's
\`.bugdesk/project.json\`, where it replaces the built-in default for
everyone on the project; the header then says **Customised**, and
**Reset to default** removes it again. **Home** at the top of the left
rail, or the chip, brings it back from anywhere on the page.

## The queue

A filter in the left rail (**Active**, **Open**, **On me**…) opens the
queue. It lists the bugs the selected filter matches: Pri,
Bug, Type, Summary, Status, Updated and Assignee, plus any custom field
you pick from the header's right-click menu. Click a row to open it;
right-click one (or several selected rows) for its moves, Open in a new
tab / window / split, Copy bug ID, "Filter by this cell", "Save as
filter…" and **Delete…**. See **Filters** for what the rail offers.
`,
    },

    'backlog': {
        title: 'The backlog',
        category: 'basics',
        keywords: ['backlog', 'epic', 'story', 'task', 'project', 'tree', 'refined',
                   'refinement', 'draft', 'review', 'done', 'dropped', 'points',
                   'acceptance criteria', 'phase', 'work package', 'home', 'board', 'reset to default'],
        markdown: `# The backlog

The backlog is the planned work: **epics**, the **stories** that make
them up, and the **tasks** under a story (and, above epics, optional
**projects**). The **Backlog** chip opens the Backlog home, a dashboard
(see Dashboards): **In progress**, **In review**, **Ready to start**
(refined), **Waiting for refinement** (draft epics and stories) and
**Progress per epic** (its stories and tasks, stacked by status
category). Change it and it is saved in the project's
\`.bugdesk/project.json\` for everyone; **Reset to default** puts the
built-in back. The rail has **Home**, the builtin views, the project's
and your personal views, and the work packages; the **Backlog** view opens the board,
which draws the items as a tree: fold a branch with its arrow.

## Statuses

Each type climbs its own ladder:

| Type | Ladder |
|---|---|
| Project | draft → in progress → done |
| Epic | draft → refined → in progress → done |
| Story | draft → refined → in progress → review → done |
| Task | draft → in progress → done |

The moves are **Mark refined**, **Start work**, **Send to review**,
**Mark done**, a "Back to …" for the step before, and **Reopen** from
done. **Drop** is offered from anywhere; a dropped item has only
**Restore to draft**.

**Mark refined** stays disabled while something is missing (acceptance
criteria, an estimate, …); its tooltip and the item's Refinement
section say what. A story's **acceptance criteria** are a checklist you
tick as you go; a task works to its story's criteria.

## Bugs and items

A bug that turns out to be feature work, a story that is really a
defect, or a Question that became a Decision can be **converted**
(**Convert…** on its page) into any type, in either store. The new
record keeps the title, description, reporter, comments and history,
plus a comment listing every value it has no field for. You choose what
happens to the original: by default it is closed (or dropped); it can
also be deleted, or left as it is, and the new record can be linked to
it. A workflow can do the same with a *Convert to another type* step.
`,
    },

    'tracker': {
        title: 'Tracker and TicketDesk',
        category: 'basics',
        keywords: ['tracker', 'ticketdesk', 'ticket', 'due', 'target date', 'overdue',
                   'late', 'plate', 'assigned', 'reporter', '--tracker', 'home', 'reset to default'],
        markdown: `# Tracker and TicketDesk

Started with \`--tracker\`, the server is **TicketDesk**: the same app
for tickets, with a name and icon of its own. A ticket has a reporter,
an assignee and a target date (\`due\`, inherited from what it sits
under), and is grouped under projects, epics and stories like the
backlog.

The **Tracker** home leads with what needs chasing: work that is late,
work due in the next 7 days, each person's plate, and work nobody is on
or that has no target date. Its builtin views start with **Overdue** and
**Due this week**, then In progress, Nobody on it, No target date,
Assigned by me and On me.

## The Tracker home is a dashboard

The Tracker chip opens a dashboard like any other (see Dashboards): four
tiles, **Overdue**, **Due in the next 7 days**, **Who has what** and
**Needs a name or a date**, with **Everyone / Assigned by me / Out with
others** at the top. Click a row to open the ticket as a tab beside the
home; right-click it to open it beside the home or in a window, list
everything on that person or in that project, copy its reference or
delete it. Click a person to list what is on them.

Move, resize, add, remove or configure a tile, and the changed home is
saved in the tracker's \`.bugdesk/project.json\`, where it replaces the
built-in default for everyone who uses this tracker; the header then
says **Customised**. **Reset to default** removes it again.

When a BugDesk has a tracker configured (\`[tracker]\` in
\`projects.toml\`), it appears as a **Tracker** chip in every project.
The tracker belongs to no project, so the project field reads *n/a*
while it is in front.

## Switching it off

If you do not follow work up through the tracker, switch it off under
**Settings › You › Behaviour › Tracker**. That is yours alone, and the
same in every project. BugDesk reloads, and the Tracker chip, its F-key
(the later chips move up), its dashboards, its tickets in the command
palette and this topic are gone. Nothing is deleted: switch it back on
and everything is where it was. A dashboard tile that charts tracker
records says the Tracker is switched off instead of drawing; its settings
keep what it charts, so you can change its look but not turn it into a
bugs tile by accident. **Reset** on Behaviour switches it back on.

\`enabled = false\` under \`[tracker]\` in \`projects.toml\` switches
it off for the whole machine, underneath anyone's own choice.
`,
    },

    'dashboards': {
        title: 'Dashboards',
        category: 'basics',
        keywords: ['dashboard', 'chart', 'kpi', 'tile', 'bar', 'pie', 'donut',
                   'histogram', 'burndown', 'sum', 'average', 'count', 'personal', 'shared',
                   'project', 'section', 'rail', 'rename', 'list', 'people', 'scope', 'everyone',
                   'assigned by me', 'out with others'],
        markdown: `# Dashboards

A dashboard is a grid of chart, KPI, list and people tiles over your records. Each
page (Bugs, Backlog, Tracker) lists its dashboards at the top of its
left rail; click one to open it in the main area, under the same chip.
**New dashboard** there creates one listed on that page, and it stays
there. The pencil on a row, or a right-click, renames it; the bin
deletes it. A dashboard made before dashboards moved into the rails is
listed on every page, and so is one listed under a page this project
does not have.

Add,
remove, move and resize tiles, and configure each one:

- **Source**: bugs, backlog items or tracker tickets, one or more types,
  narrowed by a filter (a saved filter is copied into the tile).
- **Count per value** of any field (labels and custom fields included)
  as a bar, pie or donut, optionally split by a second field.
- **Sum** or **average** per value, or a **histogram**, over a number
  field such as points.
- **Created and finished per week** over a date range, or a
  **burndown** of all records, one phase, or one record and everything
  under it: an epic, a project, or a record of a type of the project's
  own that holds others, such as a Decision with tasks under it.
- **KPI**: a single count, sum or average.
- **List** (**Add list**): the records themselves, open ones only unless
  you say otherwise, in target-date order (the most late first) or by
  update, creation or reference (bugs have no target date: newest update
  first). Click a row to open it as a tab beside
  the dashboard, right-click for more; **Open as a list** opens them all.
- **People** (**Add people**): the open records grouped by assignee,
  the most overdue first, with *Nobody* as a row of its own. Click a
  person to list what is on them.

Click a bar or a slice to open the records behind it. Tiles redraw when
records change, here or on disk.

**Everyone / Assigned by me / Out with others** at the top of a
dashboard narrows every tile on it: to the records you are the reporter
of, or to those assigned to somebody else. What a tile's click opens is
narrowed the same way. The choice is kept with the tab, not saved in the
dashboard.

**Project** dashboards are saved in the project's committed
\`.bugdesk/project.json\`, so a change shows in the Changes panel and
reaches everyone who pulls. **Personal** dashboards are listed under
them and stay with your profile, out of git, in every project and the
tracker alike. **Copy to personal** and **Copy to project** (on the
dashboard, or on its row in the rail) copy one to the other list; the
original stays, and the copy opens.
`,
    },

    'records': {
        title: 'Editing records',
        category: 'records',
        keywords: ['mask', 'form', 'field', 'save', 'autosave', 'auto-save', 'cancel',
                   'custom field', 'comment', 'composer', 'markdown', 'history',
                   'link', 'reference', 'autolink', 'delete', 'trash', 'snooze',
                   'mass action', 'select', 'drag', 'drop', 'changes', 'commit', 'push',
                   'live', 'conflict', 'git', 'git init', 'remote', 'backup', 'warning'],
        markdown: `# Editing records

## The form

A record's page is a form: title, type, severity, subsystem, assignee,
labels, links and description for a bug, plus any custom fields the
project defines in **Settings › Record types** (which can also hide the
built-in ones a type doesn't need).

With auto-save off (the default), **Save** and **Cancel** enable once
you have changed a field. Turn on **Auto-save** in **Settings ›
Behaviour** and edits are saved a few seconds after you stop typing;
the form then says Unsaved, Saving… or Saved at hh:mm, and **Save now**
saves at once.

When the file changes on disk (the agent edited it, you pulled), the
page updates by itself. If you have unsaved edits it asks before
overwriting them.

## Comments and history

The **Comments** tab lists comments newest first; each is headed with
its time and author. The composer posts as you: **Enter** posts,
**Shift + Enter** or **Alt + Enter** starts a new line. Its toolbar (and
**Ctrl/⌘ + B / I / K**) does bold, italic and links; paste or drop a
screenshot to attach it. Edit your comment with the pencil in its
header: who wrote it and when stays as it was.

The **History** tab lists every change of status, assignee and reporter,
newest first.

## References and links

Type \`#42\` (a bug) or \`#STORY-7\` (a backlog item) in a description
or a comment and, once you type a space or punctuation after it, it
becomes a link to that record; **Esc** straight after undoes it. The
**Links** field records how records relate (blocks, blocked by,
requires, caused by, duplicates, implements, relates to), across both
stores; the other record shows the inverse.

## Many at once

**Select**, in a list's bar, switches it to ticking rows instead of
opening them (**Space** ticks the highlighted row). A bar then offers
what every ticked record can do: change the assignee, change the status,
or a custom action. A move that needs a message asks once.

**Drag** a row onto any tile to show that record there.
**Ctrl/⌘ + click** a row to open it without leaving the list.

## Deleting

**Delete…** (on the record's page and its right-click menu) is for a
record that should never have been filed. It asks first, and the file
is moved to a trash folder beside the store rather than erased. A bug
that was real is better closed, so the decision stays on record.

## Git

The **Changes** panel lists records not committed yet, with their diffs
(as fields or as text), and lets you commit, push or discard. In
**Settings › Git** a project can commit after every save and push after
every commit.

## Not in git, or no remote

Records are only shared, and only backed up, once they are committed and
pushed. So when BugDesk opens it warns about a store that cannot be:

| Warning | Offers |
|---|---|
| *… is not in a git repository* — the tracker, unless you gave it one | **Initialize git**: \`git init\` in the folder the store sits in |
| *… has no git remote* — commits never leave this computer | **Add remote…**: a URL, added as \`origin\` |

A branch that has a remote but no upstream is not warned about; the
Changes panel says "No remote branch". BugDesk never initializes a
repository or adds a remote unless you press the button — the Changes
panel and Settings › Git offer the same two.

× closes a warning until BugDesk opens again. **Don't warn again** hides
it for that store, for you, until the condition changes: once the store
is fine, or has the other problem, the warning can come back.
`,
    },

    'filters': {
        title: 'Filters',
        category: 'records',
        keywords: ['filter', 'rail', 'queue', 'builtin', 'custom filter', 'view',
                   'filter editor', 'needs my reply', 'active', 'snoozed', 'expression',
                   'save as filter', 'save as view', 'project view', 'personal view',
                   'my filters', 'copy to project', 'shared'],
        markdown: `# Filters and views

A view is a saved filter. The left rail lists three kinds, each with a
live count:

- **Views**: the builtins, below.
- **Project views**: shared with everyone on the repo. They are saved in
  the project's committed \`.bugdesk/project.json\`, so a change shows in
  the Changes panel and reaches everyone who pulls.
- **Personal views**: your own (what used to be *My filters*). They stay
  with your profile, out of git.

A personal view can be copied to the project's views, and a project view
to your own (**Copy to project views** / **Copy to personal views**, on
the row or by right-click). It is a copy: the original stays where it
is, and the copy gets a name of its own if the name is taken there.

## Builtin filters on Bugs

| Filter | Matches |
|---|---|
| Needs my reply | the last comment is the agent's, and the bug isn't finished |
| Active *(default)* | not finished and not snoozed |
| All Bugs | everything |
| Open / Investigation / Testing | that status (and one filter per custom status) |
| Snoozed | bugs snoozed until a later date |
| Closed | closed |
| On me | assigned to you |
| On \\<agent\\> | assigned to the agent |

**Snoozed** needs a "Snooze until" field on the bug type; until a
project has one, the filter says how to add it.

## Builtin views on Backlog

Backlog *(default)*, Snoozed, Everything, Needs refinement, Ready to
start, In progress, In review, Epics, On me, On \\<agent\\>, Done.

Builtins can't be changed. Right-click one for **Duplicate as a
personal view** (an editable copy), **Copy to project views** or **Copy
definition**.

## The filter editor

**New project view** and **New personal view**, at the end of their
sections in the rail, open the editor: a name, an
icon, and an expression of conditions in AND / OR groups (each group
can be negated), with a **live preview** of what it matches. Every
field can be used, custom fields included, each with the comparisons
its type supports: is, contains, starts with, one of, all of, is empty,
before / after, in the last N days, greater than, and so on. A filter
that names a field the project has since removed is marked ⚠.

Project and personal views can be opened, edited, duplicated, copied to
the other kind and deleted. A project view you change or delete is
changed for everyone once project.json is committed.

## A filter from what you are looking at

Right-click a cell for **"Filter by \\<field\\> '\\<value\\>'"** (opens
it right away) or **"Save as filter…"** (opens the editor with it). The
list's **Save as view** button seeds a personal view from the current filter
plus every column filter box with text in it; with rows selected, it
saves those rows instead. Filters are also what alert rules and
dashboard tiles are built from.
`,
    },

    'people': {
        title: 'You, the agent and the team',
        category: 'records',
        keywords: ['authorship', 'author', 'name', 'human', 'agent', 'assignee',
                   'reporter', 'profile', 'team', 'collaborators', 'user', 'switch user',
                   'BUGDESK_HUMAN', 'BUGDESK_AGENT'],
        markdown: `# You, the agent and the team

BugDesk is built for a person who files, triages and tests, and an
**agent** who investigates and fixes. Every comment says who wrote it,
so the record shows who said what without depending on anyone's
GitHub account.

## Your name

The first time you open BugDesk it asks for your name. That name is
your **profile**: it signs your comments, is the "me" in On me and
Needs my reply, and keeps your own filters, dashboards and settings.
Change it with the user chip at the bottom left, the menu's **Change
your name…**, or **Settings › Profile**. Entering another name switches
to that person's profile.

The agent's name defaults to *\\<your name\\>_agent*, so two people's
agents never sign the same way; set another one in Settings › Profile.

A \`[user] name\` in \`projects.toml\` fixes the name for every project.
Without a profile, the server starts from \`BUGDESK_HUMAN\` and
\`BUGDESK_AGENT\`.

## Assignee and reporter

The **assignee** is explicit: whoever last set it, never derived from
the status, so it is always clear whose court a record is in. The
built-in moves leave it alone (a configured flow can set it). The
**reporter** is who filed the record; the agent hands finished work
back to them.

## The team

**Settings › Team** (the menu's **Team**) is the project's
roster, shared in \`.bugdesk/project.json\`: the people work can be
assigned to. The right panel shows who is on what.

Assigning a record to someone who is not on it adds them, however the
record was assigned: a picker, a mass action, a flow, a convert, or an
agent editing the file while BugDesk is running. Every open window offers
the new name at once.

A change that comes in through git (a pull or a branch switch) adds
nobody: whoever made it added the person on their side.

Removing someone leaves their records alone; they come back only when a
record is next assigned to them.
`,
    },

    // EPIC-0063, STORY-0068. What a record type is, and how a type of the
    // project's own shows up wherever a built-in one does. The types THIS
    // project has are added below the text when the page is drawn (see
    // `projectTypesSection`), from the table the bridge sent.
    'record-types': {
        title: 'Record types',
        category: 'records',
        keywords: ['type', 'types', 'record type', 'custom type', 'question', 'incident', 'decision',
                   'status', 'statuses', 'lifecycle', 'role', 'category', 'resolution', 'prefix',
                   'retire', 'retired', 'icon', 'colour', 'color', 'retype', 'convert'],
        markdown: `# Record types

Every record has a **type**. Out of the box the bugs have Bug,
Regression and Chore, and the backlog has Epic, Story and Task (and
Project above epics, in a tracker). A project can add **types of its
own** in **Settings › Record types**: a Question, an Incident, a
Decision. A new type is blank, or a copy of a type the store has
already, and it gets a label, an icon, a colour, the types it may sit
under, a prefix for its files (\`Q-0012.md\`) and its own lifecycle.

## Statuses, categories and roles

A type's **lifecycle** is its statuses in order. Each status has a
**category**, which is what decides whether a record is still open:

| Category | Means |
|---|---|
| **Active** | somebody can work on it |
| **Waiting** | it waits on someone or something else |
| **Finished** | it is done with; the open views leave it out |

A status may also play a **role**, which is how the moves and the
agent find it whatever it is called: **start** (where a new record
begins), **ready** (refined), **work** (being worked on), **review**,
**done** and **dropped**. A finished status says which **resolutions**
it asks for (see **Bugs and their lifecycle**).

## Where a type of the project's own shows

Everywhere a built-in type does:

- **New Item** offers it in its store's group of the Type select, and
  asks for the fields its settings give it: its own fields, the
  built-in ones it does not hide, and a Parent when a type it may sit
  under is filed here.
- The lists, the board and the pickers draw it with its icon and
  colour, and its statuses as pills that look like the role (or the
  category) they play.
- The **Type** and **Status** filters offer it and its statuses, so a
  view, an alert rule or a dashboard tile can count, list or chart it.
- The top bar's search finds it and shows its type, and a tab of one
  of its records reopens like any other.

## Changing a record's type

A record can be given another type on its page, or **converted** to a
type of the other store, the project's own types included. Its status
goes where it means the same: the status that plays the same role (a
Question being answered becomes an in-progress Story), else one of the
same category (waiting, or finished). When nothing matches, BugDesk
asks which status it takes. No value is lost: the fields the new type
does not have stay in the file, shown as *not in the schema*, and come
back if the type does; a converted record lists them in its first
comment. A file named by its type's prefix is renamed with it.

## Retiring a type

A type that has records cannot be deleted, only **retired**. A retired
type files nothing new, but its records still open, read and edit as
before, a saved tab of one still opens, and the filters and tiles still
list it, marked *(retired)*, so a view saved on it keeps working.
**Restore** brings it back.

## Changing a built-in type

The built-in types can be changed in the same place. Chore can be
called Maintenance, given an icon and a colour, or retired (never
deleted). Each of its statuses can be renamed, given another role or
none, or **removed** from the type, so a Chore can skip Testing. A
status keeps its name and what it counts as. A status that records
still hold cannot be removed: Settings says how many hold it. The
moves follow the roles, so a type with no review has nothing to hand
to testing, and a type that removes nothing reads as it always did.

## Calculated fields

A custom field of type **Calculated** has a formula instead of a value.
Its parts:

- fields in brackets: \`[Points] * 2\`
- a value through a link: \`[Assignee].[Day rate]\`
- a total over the records under it or its effort rows:
  \`SUM([Children].[Effort])\`, \`SUM([Rows].[Amount])\`
- \`IF\`, \`ROUND\`, \`COALESCE\` and \`DAYS\`

The field is worked out each time the record is read, never written,
and totals roll up the whole tree. Settings checks a formula as you
type it. On a record's page the value is read-only, with its formula
on hover.

**Takes under it** on a type lists the types that may sit under it.
A type of the project's own can also have **no lifecycle**: one status
and no moves. It is part of the record it sits under, like an
allocation, and not work of its own in any list.

## Planning

**Settings › Planning** sets the currency and whether effort is counted
in days or hours. **Turn planning on** adds:

- the **Allocation** type: who works on an epic, story or task, and how
  much per day, month or year;
- the **Booking** type: what was actually spent;
- **Effort**, **Cost**, **Actual** and **Remaining** on the work types;
- a dated **Day rate** and **Capacity** in **Settings › Team**.

A record's **Allocations** section is one table: a line per person
(tentative or confirmed), a column per period. Pick the grain and the
first period once, at its top; a finer grain spreads the effort
evenly. Click Who and type a name, click Status to pick tentative or
confirmed. Click a cell and type; Shift selects a
range, and dragging its corner square fills it in any direction, Ctrl+V pastes from a spreadsheet,
Ctrl+Z takes back. **Confirm all** confirms every line. **Save** writes
the whole table. **Log effort** books time without opening anything,
and **Book effort…** in the menu books a week on all your records at
once. **CSV** exports every period. An allocation can name a **role** or
**team** from Settings › Team until somebody is picked; it costs at
that role's rate. **Capacity** in the Backlog rail shows each person's
planned days per month against their capacity.

## For the agent

The types live in \`.bugdesk/project.json\` under \`schema\`; with the
bridge running, \`GET /api/project/schema\` answers the whole table. A
record's file is named by its type's prefix. The \`/bugs\` and
\`/backlog\` skills file, claim and hand back a record of any type by
the roles of its statuses: it starts at its *start* status, is claimed
into its *work* status and handed back to its *review* status, and is
closed only with a resolution that status allows. They never file a
record of a retired type.
`,
    },

    // EPIC-0063. A project that used the built-in types, moving onto types,
    // roles and resolutions of its own: a short, page-first version of
    // docs/howto-migrate-record-types.md, which has the project.json for each
    // step and every message. Keep the two saying the same thing.
    'migrating-types': {
        title: 'Moving to your own record types',
        category: 'records',
        keywords: ['migrate', 'migration', 'upgrade', 'existing', 'record type', 'custom type', 'new type',
                   'retype', 'convert', 'role', 'resolution', 'prefix', 'rename', 'relabel', 'retire',
                   'restore', 'delete type', 'remove status', 'question', 'decision', 'copy', 'project.json'],
        markdown: `# Moving to your own record types

A project that has used BugDesk with the built-in types can move to types
of its own at its own pace. Nothing changes until you configure
something, and nothing ever rewrites a record for you: you change the
types in **Settings › Record types**, and you move records on purpose,
one at a time or with an agent. The full guide, with the
\`project.json\` for every step and every message BugDesk gives, is
\`docs/howto-migrate-record-types.md\`.

## What you already have

- **The built-in statuses have roles.** In the bugs, \`open\` is start,
  \`investigation\` work, \`testing\` review and \`closed\` done. In the
  backlog, \`draft\` is start, \`refined\` ready, \`in-progress\` work,
  \`review\` review, \`done\` done and \`dropped\` dropped. The moves, New
  item and the agent find statuses by role, so with nothing changed they
  land where they always did.
- **Statuses you added** to a built-in type keep their place. They have
  **no role** until you give them one.
- **Resolutions.** \`closed\` and \`dropped\` allow the whole catalogue,
  with Fixed and Won't fix preselected, and \`done\` asks for none. A
  finished status you added asks for the whole catalogue. A record keeps
  the resolution it has, even where its status no longer allows it.
- **Moves you configured** read as before. A flow step that sets a
  resolution its status does not allow saves only once you fix it.
- **One deliberate change.** A file whose \`type:\` line names another
  known type than its prefix does now reads as its \`type:\` line: a
  hand-edited \`STORY-0004.md\` that says \`type: task\` is a task. Make
  the file name and the line agree.

Open Settings › Record types once after you upgrade. A problem in
\`project.json\` never takes a page down; it shows at the top, in a box
headed *The schema in project.json has problems, and those entries are not
in effect*.

## Give an added status a role

Say your Chores have an added \`triage\` status, where the work really
happens.

1. Open Settings › Record types, then Bugs › Chore.
2. Under *Custom statuses*, set triage's **Role** to *Work — being worked
   on*.
3. A role is held by one status, and a built-in status keeps its role
   over one you added. So in the same save, under *Built-in statuses*,
   set investigation's Role to *No role*.
4. Press **Save**. A change of roles or resolutions alone does not reload
   the page: reload BugDesk yourself.

What a finished status asks for is set under *How a record ends*: *Asks
for one of these* with the words ticked, or *Asks for none*, and the
**Preselected** one. A word that is not in the catalogue yet is added
with **Add resolution**, under *Resolutions of every backlog type* (or bug
type).

The roles follow rules, and a save that breaks one is refused. Each role
is held by at most one status. Done and dropped must be finished; start,
ready, work and review must not. Every type needs a start status and at
least one finished status.

## Turn some records into a new type

Say some Stories are really questions.

1. In Settings › Record types, press **New type** under Backlog.
2. **Start from** *Blank: Open, then Done*, or *A copy of Story*. A copy
   takes Story's statuses with their roles and resolutions, its fields,
   parents, icon and colour, and its moves and actions. It copies them
   once: nothing follows the original afterwards. A Decision copied from
   Story is the usual case.
3. Type the **Label**, Question. It fills in the Name, the Plural and the
   Prefix (QUESTION); change the Prefix to Q. The Name is fixed once you
   press **Create type**.
4. Shape the lifecycle. Rename Done to \`answered\` before the first Save
   (a saved status keeps its name), and add \`answering\` (Active, role
   Work) and \`dropped\` (Finished, role Dropped).
5. Press **Save**. The page reloads.

Then **retype** the records. **There is no bulk retype**: no mass action
and no flow step changes a record's type. Open each story, change its
**Type** select to Question, and save. When BugDesk cannot tell where the
status goes, it asks first ("STORY-0012 as a Question: which status?").

- The record keeps its number. A backlog file is renamed to the new
  prefix: \`STORY-0012.md\` becomes \`Q-0012.md\`. \`STORY-0012\` written in a
  comment or a link still finds it.
- The status goes to the one with the same name, else the one with the
  same role (\`in-progress\` becomes \`answering\`), else (between
  built-in backlog types) the nearest rung of the ladder that comes no
  later, else a finished or waiting one of the same category. Otherwise
  BugDesk asks. A finished
  record is never reopened by a retype.
- Values for fields the new type lacks stay in the file, shown as *not in
  the schema*, and show again if you retype it back.

An agent does not create types, but it can retype in the files: change
the \`type:\` line, set the status, and \`git mv\` the file to the new
prefix, keeping its number. A record that belongs in the other store is
**converted** instead (**Convert…** on its page): it gets a new id
there, and the original is put down (or deleted, or left), and can be
linked from it.

## Or change the built-in type

If every Chore already is what you mean, change Chore instead: nothing is
retyped and no file is renamed. Give it the Label Maintenance; it is
still \`type: task\` in its files. Under *Built-in statuses*, rename a
status, change its role, or **Remove** it (**Use again** brings it
back). **Retire** a type you no longer want; a built-in type has no
Delete.

A status that records still stand in cannot be removed. Move them first:
list them, press **Select**, tick them, and use **Change status to…**.

## Prefixes

Change a prefix under *Name and number* › **Prefix**: letters only, at
most 12. No file is renamed: existing records keep their names, and
references to them keep working. The old prefix is kept under
\`previous\` in \`numbering\`, so its records still open and its numbers
are never handed out again. Change prefixes here, not by hand. Numbers
go on from the highest ever used in the store, and a prefix is never
reused.

## Retire or delete a type

**Retire** a type that has records. It files nothing new, its records
read, edit and move as before, and the filters list it marked
*(retired)*, so saved views keep working. **Restore** brings it back.

**Delete** only a type of the project's own that no record has (records
in the trash do not count). The save is refused while records have it:
retype them first, or retire it. Deleting keeps its prefixes, and takes
its moves and actions out of the workflow.

## Check and share

- Settings › Record types shows no warnings box, and
  \`GET /api/project/schema\` answers an empty \`warnings\`.
- Open a few retyped records: the status is right, and an old reference
  still opens them.
- BugDesk does not commit \`project.json\`: the Changes tab commits
  records only. Commit \`.bugdesk/project.json\` yourself, with the
  retyped records. Everyone else reloads BugDesk once after they pull.
- An agent never writes \`project.json\`. Once the roles are set, it
  claims into the type's work status, hands back to its review status,
  and closes with a resolution the status allows.

Moves and actions for the new type are set in **Settings › Workflow**:
see **Workflows**.
`,
    },

    // STORY-0050 and EPIC-0063. Settings › Workflow: actions, flows, mass
    // actions and what the agents do with them. A short, page-first version
    // of docs/howto-workflows.md, which has the project.json shape and every
    // message. Keep the two saying the same thing.
    'workflows': {
        title: 'Workflows',
        category: 'records',
        keywords: ['workflow', 'action', 'actions', 'move', 'moves', 'flow', 'flows', 'step', 'steps',
                   'transition', 'claim', 'offered in', 'available to', 'mass action', 'mass actions',
                   'bulk', 'select', 'change status', 'duplicate', 'comment', 'message', 'prompt',
                   'resolution', 'settings workflow'],
        markdown: `# Workflows

A workflow says what a record of each type can do: which moves it is
offered in each status, and what happens on the side when it moves (a
question asked, a field set, a comment written, a link added). It is
edited in **Settings › Workflow** and saved under \`workflow\` in
\`.bugdesk/project.json\`. The full guide, with the \`project.json\`
shape and every message, is \`docs/howto-workflows.md\`.

## Actions and flows

Each record type has a list of **actions**. An action has a name (Claim,
Answer), the statuses it is **offered in** (or any status), and the
**flow** it runs: a short list of steps. A flow with a *Change the
status* step makes the action a **move**. One without it is a plain
action, which leaves the status alone.

Flows are named and shared. Change a flow, and every action that runs
it changes too.

## With nothing configured

A project with no workflow moves as BugDesk always has:

- **Bug, Regression and Chore** have Start investigation, Hand to
  testing, Close, the Back to … moves and Reopen. Every move but Start
  investigation asks for a message.
- **Project, Epic, Story and Task** walk their ladder: Mark refined,
  Start work, Send to review, Mark done, the Back to … moves, Drop,
  Reopen and Restore to draft.
- **A type of the project's own** moves along its lifecycle: on to the
  next unfinished status, into each finished one, and back to the one
  before; Reopen from a finished status; Restore from the dropped one.

Every type also has one default action, **Mark as duplicate and close**
(bugs) or **Mark as duplicate and drop** (backlog).

So a Question with open → answering → answered, plus dropped, is offered:

| In | Offered |
|---|---|
| open | Start work, Mark answered, Drop, Mark as duplicate and drop |
| answering | Mark answered, Back to open, Drop, Mark as duplicate and drop |
| answered | Reopen (to answering) |
| dropped | Restore to open |

A type nobody configured keeps following its statuses: add a status or
move a role, and its moves change with it. Once a type has a list of its
own, the list is what it does. It picks up no new status and no role
change, so change only the types you need to.

## The page

Settings › Workflow has three columns: the record types, the selected
type's actions (*Actions on a question*), and the selected action with
its flow. Nothing is written until you press **Save**; **Discard
changes** throws your edits away. Only what differs from the built-in
way is saved.

- **The left column is a tree**: the store (Bugs, Backlog), then its
  types, each with its icon and colour. The number beside a type is how
  many actions it has. Click a store to fold it. **Shared flows**, under
  the line below the types, lists every flow. On a project page that
  shows the tracker, **This project** and **Tracker** come first; the
  Tracker is folded until you open it, or until it has a problem.
- **The lifecycle** above the actions shows the type's statuses in
  order. Each action that moves a record is an arrow from the statuses
  it is offered in to the one it goes to. An action offered in any
  status, or that changes no status, is a badge in the row below. Click one to
  select its action.
- **Add action** adds one. Type its **Name**; its id is fixed once saved.
- Right-click an action to **Move up**, **Move down**, **Duplicate**,
  **Edit its flow in Shared flows** or **Delete** it. The order is the
  order the record's page offers them in.
- **Offered in** has a chip for each status, and **any status**. With
  nothing ticked, it is offered in any status. A move is never offered in
  the status it goes to.
- **Runs** picks the flow: another one, or **New flow…**. Each action's
  row names its flow, with *shared ×3* when three actions run it. A
  shared flow has a box under **Runs**: *Used by 3 actions*, each a link
  to that action, and **Make a copy for this action only**, which gives
  the action a flow of its own and leaves the others as they are. A
  change to a shared flow's steps changes every action that runs it.
- In **Shared flows**, each flow lists the actions that use it, as
  links. A flow no action runs is marked *unused*. **Available to** says
  which types may run a flow.

There is no message switch on an action. To ask for a comment, put an
**Ask for the comment** step in its flow.

## The steps

| Step | What it does |
|---|---|
| **If … otherwise** | runs the steps under Then when the record matches, those under Otherwise when it does not |
| **Ask for the comment** | asks for the move's comment |
| **Ask for input** | asks a question: text, a choice, or a record |
| **Set a field** / **Clear a field** | sets or empties a field |
| **Add a comment** | adds a comment to the record |
| **Add a link** | links the record to another, and may comment there |
| **Change the status** | moves the record when the flow is done |
| **Convert to another type** | makes a new record of another type from this one: a Question becomes a Decision |
| **Run an automation** | runs a script or an API call from Settings › Automations: after the save, or waiting for it (see **Automations**) |
| **Stop here** | ends the flow |

The **{ }** button beside a text setting inserts an earlier answer or a
field of the record. A flow cannot change a record's status with *Set a
field* (that is *Change the status*), nor its type. It runs all or
nothing: the move is one save, and cancelling any question leaves the
record as it was.

## Converting in a flow

**Convert to another type** makes a new record of any type, in either
store (**Into**, shown as *Backlog › Decision*). It gets the title (or
the **Title** you give), the description, comments and history, the
fields its type has, and one comment listing every value it has no
field for. Anything earlier steps added (a comment, an answer put in a
field) goes with it. It starts at its type's start status. **The
original** is one of:

- *Keep it, and move it to …* one of its statuses (by default its
  dropped status, or done when it has none), with **How it ended** when
  that status asks; *Keep it, and put it down* where the flow's types
  put a record down in different statuses;
- *Delete it*: it goes to the trash folder;
- *Leave it as it is*.

In a flow that also changes the status (a move's flow, or one with a
*Change the status* step), choose *Leave it as it is* or *Delete it*:
the original goes where the flow moves it. There the step opens on
*Leave it as it is*.

**Link the two** adds a link from the new record to the original (none
by default, and none when it is deleted). Later steps still apply to the
original. The new record is written first, then the original, in one
save: if either cannot be written, nothing changes. A record is
converted once: one that was converted already is refused. The new
record then opens; when the original was deleted, its page closes. A
mass action never offers an action or a move that converts.

The **Convert…** command on a record page offers the same choices. It
proposes a *relates to* link, and when a type of the project's own is
involved it maps the new record's status the way a retype does.

A move from an unfinished status into a finished one asks how the record
ended, offering what that status allows, its default preselected. It does not ask when the
flow sets or clears the resolution itself, when the status asks for
none, or when the type hides Resolution. A move out of a finished status
clears the resolution, unless the flow sets or clears it itself.

## Example: Claim and Answer for a Question

1. Open Settings › Workflow and click **Question**.
2. Select *Start work* and *Mark answered* in turn, and press **Remove**.
3. Press **Add action** and name it Claim. Under **Offered in**, tick
   *Open*. Give its flow three steps: *Ask for input* ("Who answers
   it?", Text); *Set a field*, Assignee, with the answer picked from
   **{ }**; *Change the status* to Answering.
4. Add an action **Answer**, offered in *Answering*, with *Ask for the
   comment* ("What is the answer?") and *Change the status* to Answered.
   Answered is finished, so the same dialog asks the resolution, with
   Answered preselected.
5. Press **Save**, and reload BugDesk.

## A type copied from another

A type made in Settings › Record types as a copy (a Decision copied from
Story) gets the original's workflow once: its actions, older move
table, custom actions, mass actions and removed defaults. Later changes to Story do not
reach it. If Story had nothing configured, nothing is copied, and the
Decision moves along its own lifecycle. That reads much like a story,
but not exactly: a Decision in draft is offered Mark done, a story is
not.

## When statuses change

- **A new label** needs nothing: the workflow stores status names, and
  a saved status keeps its name. Action names you typed do not follow a
  label; rename them yourself.
- **A new status** gets no move into or out of it, on a type with its
  own list, until you add one. Actions offered in any status are offered
  there too.
- **A built-in status removed** from a built-in type: moves into it are
  hidden, moves out of it stay, so a record still there can leave.
- **A status removed** from a type of the project's own is gone. Move
  its records out first. Then fix every action that names it: until
  you do, every Save of Settings › Workflow is refused, because the whole
  workflow is checked.
- **To change a shared flow for one action**, select the action and
  press **Make a copy for this action only** under **Runs**: the action
  gets a copy of its own, and every other action keeps the original.

## Mass actions

Press **Select** above a list and tick several records. The bar offers
**Change assignee**, **Change status to…** (only the statuses every
ticked record can move to) and the type's plain actions. Questions are
asked once, the flow runs per record, and nothing is saved if you cancel
one. A plain action with an *Ask for the comment* step cannot run on
several records: ask with *Ask for input* and write the answer with *Add
a comment*. Under the type's actions, the box *Mass actions — offered
when several questions are ticked* says which ones a type offers.

No mass action changes a record's type: retype records one by one (see
**Moving to your own record types**).

## For the agent

The \`/bugs\` and \`/backlog\` skills move records by editing their
files, so no flow runs for them. The skills tell the agent to apply the
flow itself, in the same edit and commit as the move. They claim into
the type's *work* status, hand back to its *review* status and close
into *done*, whatever the workflow says. So put the statuses your
actions use in those roles: if Claim goes to \`answering\`, \`answering\`
should hold *work*.

## Sharing it

When it is saved, the page says *Workflow saved to project.json. Reload
BugDesk for every page to use it.* Commit \`.bugdesk/project.json\` to
share it. You may edit \`project.json\` by hand; it is checked on the
next save of Settings › Workflow (or a Record types save that copies or
deletes a type), and that save is refused until every problem is fixed.
`,
    },

    // STORY-0078. Settings › Automations and the "Run an automation" step. A
    // short, page-first version of docs/automations.md, which has the
    // project.json shape, the variables and the examples. Keep the two saying
    // the same thing.
    'automations': {
        title: 'Automations',
        category: 'records',
        keywords: ['automation', 'automations', 'script', 'scripts', 'api', 'webhook', 'http', 'call',
                   'allow', 'allowed', 'not allowed', 'run', 'runs', 'test run', 'secret', 'env',
                   'BUGDESK_SECRET', 'BUGDESK_AUTOMATIONS', 'run an automation', 'settings automations',
                   'trigger', 'triggers', 'event', 'created', 'status changed', 'assigned', 'commented', 'external',
                   'rate limit', 'BUGDESK_RUN_ID', 'BUGDESK_RUN_TOKEN', 'X-BugDesk-Automation-Run'],
        markdown: `# Automations

An automation is a **script** BugDesk starts, or an **API call** it
makes, when a flow reaches a **Run an automation** step, or by itself
when a record is created or changes (a **trigger**). They are listed
in **Settings › Automations** and saved under \`automations\` in
\`.bugdesk/project.json\`, so everyone who pulls the repo has the same
list. The full account, with the file's shape and examples, is
\`docs/automations.md\`.

## A script runs only where it was allowed

The list is shared, but a script is a program, and a program somebody
else wrote should not start on your machine because you pulled. So each
script shows its command exactly as it will run, and says
*Not allowed on this machine* until somebody here clicks **Allow on this
machine**. That is kept in this machine's \`projects.toml\`, which is not
shared. If the command, an argument, or a script file of the project it
names changes (a pull, too), it says *Changed since it was allowed* and
does not run until it is allowed again. Files that script loads in turn
are not checked: the card says what allowing covers.

A script is started directly, never through a shell, and each argument
is passed on its own: a record title such as \`"; rm -rf ~\` reaches it
as one harmless argument. A \`.cmd\` or \`.bat\` file is refused, since
Windows hands it to cmd, which would read such a title as commands. So
is an inserted value where a program reads it as code or as what to
run: with cmd or a program that starts another (env, wsl, ssh, npm …),
with PowerShell before \`-File\`, and with an interpreter (node, python,
bash …) before its script file, as in \`-c\`, \`-e\` or \`-p\` code.
A shell or an interpreter with no script file is refused too: it would
read its code from its input, which holds the record. A run whose
inserted value starts with \`-\` is not started, since the program could
read it as an option, unless an argument \`--\` comes before it.
This check knows the common programs only, so look at the command
before you allow it. It runs in the project's root folder. It gets
the record and the params as JSON on its input, and these variables:
\`BUGDESK_PROJECT\`, \`BUGDESK_STORE\`, \`BUGDESK_REF\`, \`BUGDESK_TYPE\`,
\`BUGDESK_STATUS\`, \`BUGDESK_EVENT\`, \`BUGDESK_RUN_ID\`,
\`BUGDESK_RUN_TOKEN\` (a secret, for writing back without firing triggers),
\`BUGDESK_AUTOMATION\` (its id) and \`BUGDESK_PARAM_<NAME>\` for each
param. It is stopped after its timeout (30 seconds unless set, at most
300). Up to 64 KiB of what it prints goes back to a step that waits for
it; Recent runs keeps the first 2000 characters.

## An API call

An API call sends a request (POST by default) to an http or https
address. Its address, headers and body may insert \`\${record.ref}\`,
\`\${record.title}\`, \`\${param.name}\` and a secret from this machine,
\`\${env.BUGDESK_SECRET_NAME}\`. Only variables whose names start with
\`BUGDESK_SECRET_\` can be inserted, so a project file cannot send any
other. No inserted value may go in the address's host or port, so a
record cannot choose where the call goes (a whole secret address,
\`\${env.BUGDESK_SECRET_HOOK}/path\`, can). One that inserts a secret,
and one to this machine or its local network (localhost, 192.168.…, a
name that leads there), must be allowed on each machine, like a script:
the shared file decides where the call goes, so a change to its
address, headers or body asks again. Any other call needs no allowing.
The card shows the headers and the body as written, and which secrets
go where. Neither a secret nor the answer to a call that sends one is
written to the run log. A call goes straight to its address, never
through a proxy. With no body, it sends the record and the params as JSON
(except a GET, which sends no body). An answer that is not 2xx is a
failure, and redirects are not followed.

## The step

**Run an automation** has the automation, its **Params** (each a value
or an inserted field or answer), and **Wait for it**:

- Not waiting (the default), it starts after the action has saved. If
  the action is cancelled, nothing starts. It cannot go with a Convert
  step that deletes the record: there would be nothing to run on.
- Waiting, it runs when the flow reaches it. If it fails, is not
  allowed here, or times out, the action stops and nothing is saved.
  What it printed is its answer for later steps; when that is a JSON
  object, each field is an answer too (the **{ }** button lists them).
  It runs before the save, so if a later question is cancelled what it
  did is still done. A mass action does not offer a flow that waits.

## Triggers

A trigger runs an automation when something happens to a record: it
is **created**, its **status changes**, it is **assigned** to somebody
else, or somebody **comments**. Add them under **Triggers** on the same
page, and save them with the automations. Each one can be narrowed to a
store, to some types, and for a status change to the status it leaves
(**From**) and the one it reaches (**To**). **Switch off** keeps it
listed but never fires it. The save checks that the statuses belong to
the types and that the automation exists. While a trigger names a status
or a type, Settings › Record types will not take it away: change the
trigger first.

The run gets the event as \`\${event.name}\`, \`\${event.from}\` and
\`\${event.to}\` (for a comment, \`to\` is who wrote it), in
\`BUGDESK_EVENT\`, \`BUGDESK_EVENT_FROM\` and \`BUGDESK_EVENT_TO\`, and in
the JSON on its input. Which trigger started it is \`\${event.trigger}\`
and \`BUGDESK_TRIGGER\`.

It fires after a change made through BugDesk has been saved (the page,
an agent using the API, a flow, a mass action, a convert), once, and the
save does not wait for it. A change made to the file outside BugDesk
(an agent editing it, a git pull) fires only a trigger marked **Also
when the file changes outside BugDesk**. Opening a project fires nothing.

A change an automation's own run makes through the API, with its secret
\`BUGDESK_RUN_TOKEN\` in the \`X-BugDesk-Automation-Run\` header, fires no
triggers, so two triggers cannot set each other off. The run's id, which
Recent runs shows, does not count. At most 30 trigger
runs a minute start in a project; the rest are listed in Recent runs as
*Skipped*. A script still runs only on a machine where it was allowed.
On any other machine it does not run and raises no alert: triggers are
shared, so that is often meant. Recent runs lists it as *Not allowed*
at most once every 10 minutes per trigger. A file edit made while a
script runs, rather than a write through the API, sets off no triggers
on the record the run is about, nor triggers that run that same script;
those on other records are listed as *Skipped* now and then.

## Runs and alerts

**Test run** on a card asks for a record (or none) and a value for each
param, then really runs it; closing the question runs nothing. **Recent
runs** shows this machine's last runs: when, which, the record, how it
went, how long it took and the start of its output. The last 200 are
kept, in BugDesk's state folder, not in git. A run that fails while
nobody waits for it raises an alert in the bottom panel's Alerts tab.

## Turning it off, and hosts

\`BUGDESK_AUTOMATIONS=off\` in BugDesk's environment turns every
automation off on that machine. When several people use BugDesk behind
one host (\`BUGDESK_TRUSTED_USER_HEADER\`), automations are allowed on
the host itself: the page shows the line to add to its \`projects.toml\`.
BugDesk answers only to \`localhost\`, an IP address and this machine's
own names, so a web page cannot reach it under a name of its own; add
others in \`BUGDESK_ALLOWED_HOSTS\`. Behind a host with
\`BUGDESK_HOST_SECRET\`, the host decides. And it refuses any change a
page from another site asks for.
`,
    },

    'keyboard-shortcuts': {
        title: 'Keyboard shortcuts',
        category: 'reference',
        keywords: ['hotkeys', 'keys', 'shortcuts', 'f1', 'f2', 'desktops', 'tabs', 'nav',
                   'split', 'tile', 'window', 'pane', 'alt', 'list', 'row', 'enter', 'open',
                   'column', 'select', 'copy', 'palette', 'bold', 'italic'],
        markdown: `# Keyboard shortcuts

The workspace is a tiling window manager: every page lives in a
**tile** you can split, tab, float as a window and move between virtual
desktops. On a Mac, ⌘ works wherever Ctrl is listed with ⌘.

## Pages and navigation

| Action | Key |
|---|---|
| Go to the Nth page in the top bar (Bugs, Backlog, Tracker) | **F1 … F3** |
| Search every record (the field at the top) | **Ctrl/⌘ + K** |
| Find text in the open item | **Ctrl/⌘ + F** |
| Switch project | **Ctrl/⌘ + P** |
| Go back | **Backspace**, or the mouse's back button |
| Open this help / close it | **?** |
| Close the search, find bar, a dialog or the front floating window | **Esc** |

## Tiles and splits

| Action | Key |
|---|---|
| Split the tile horizontally / vertically (new empty pane) | **Alt + H** / **Alt + V** |
| Open the tile's page in a horizontal / vertical split | **Alt + Shift + H** / **Alt + Shift + V** |
| Open the tile's page in a new tab | **Alt + T** |
| Open the tile's page in a new window | **Alt + N** |
| Float the tile as a window, or dock it back | **Alt + F** |
| Close the tile | **Alt + W** |
| Move focus to the tile on that side | **Alt + ← / → / ↑ / ↓** |
| Move the tile that way | **Alt + Shift + ← / → / ↑ / ↓** |
| Next / previous tab in the tile | **Ctrl + Tab** / **Ctrl + Shift + Tab** |
| Next / previous panel tab (Alerts, Changes) | **Shift + → / ←** |

## Desktops

| Action | Key |
|---|---|
| Switch to desktop N | **Alt + 1 … 9** |
| Move the tile to desktop N | **Alt + Shift + 1 … 9** |
| Previous / next desktop | **Ctrl + ← / →** |

## Lists: the bug queue, the backlog, search results

Click a row to focus the list. The open keys then act on the
**highlighted row** rather than on the tile. The list remembers its
highlight, selection, sort, filters and column widths when you come
back to it.

| Action | Key |
|---|---|
| Move the highlight | **↑ / ↓**, **Home / End** |
| Extend the selection | **Shift + ↑ / ↓ / Home / End** |
| Select every row shown | **Ctrl/⌘ + A** |
| Copy the selected rows (tab-separated / CSV) | **Ctrl/⌘ + C** / **Ctrl/⌘ + Shift + C** |
| Open the row in a new tab | **Enter**, or a click |
| Open it without leaving the list (background tab or floating window, see Settings › Behaviour) | **Ctrl/⌘ + Enter**, or **Ctrl/⌘ + click** |
| Open it in a new tab / a floating window | **Alt + T** / **Alt + N** |
| Open it in a tile beside / below this one | **Alt + Shift + H** / **Alt + Shift + V** |
| Tick or untick the row (while **Select** is on) | **Space** |
| Clear the selection; again to stop selecting | **Esc** |
| Size a column to its content | double-click its right edge |

## Writing: descriptions and comments

| Action | Key |
|---|---|
| Bold / italic / link | **Ctrl/⌘ + B** / **I** / **K** |
| Post a comment (or save a comment you are editing) | **Enter** |
| New line in a comment | **Shift + Enter** or **Alt + Enter** |
| Undo the link a reference just became | **Esc**, straight after |
| Stop editing a comment | **Esc** |
| Add a tag; remove the last one | **Enter** or **,**; **Backspace** in the empty box |

## Workflow editor (Settings › Workflow)

| Action | Key |
|---|---|
| Move through the steps; fold / unfold | **↑ / ↓ / ← / →** |
| Rename / duplicate / delete the step | **F2** / **Ctrl/⌘ + D** / **Delete** |
| Copy, cut, paste the step | **Ctrl/⌘ + C / X / V** |
| Undo / redo | **Ctrl/⌘ + Z** / **Ctrl/⌘ + Y** |
| The step's menu | **Shift + F10** |
`,
    },
};

// ═══════════════════════════════════════════════════════════════════════════
// HelpService Class
/* ── the Tracker switched off (STORY-0043) ───────────────────────────────
 *
 * Switched off, the Tracker drops out of the help as it drops out of the top
 * bar: its own topic is not offered, and the topics that list it as a page say
 * the pages that are there. Each pair is [what the topic says, what it says
 * instead]; scripts/test-tracker-off.mjs checks every `from` is still in its
 * topic, so a reworded topic cannot quietly keep the Tracker in. An `instead`
 * that depends on the page is a function: WHY it is off (yours, or the
 * machine's, where the switch cannot be pressed) and which chips are left (a
 * project may have only bugs or only a backlog).
 *
 * Read at call time, not at load: this module is evaluated before index.html
 * has the config (see core/app_identity.js), and the config cannot change
 * without a reload.
 */
export const TRACKER_OFF_EDITS = {
    'getting-started': [
        ['| **Tracker** | the tracker shared by every project, if one is set up | **F3** |\n', ''],
        ['A missing page moves the later ones up a key.',
         () => `A missing page moves the later ones up a key. ${trackerOffReason()}`],
        ['stores (and the tracker). **Ctrl/⌘ + F**', 'stores. **Ctrl/⌘ + F**'],
    ],
    'dashboards': [
        ['page (Bugs, Backlog, Tracker) lists', 'page (Bugs, Backlog) lists'],
        ['bugs, backlog items or tracker tickets,', 'bugs or backlog items,'],
        ['in every project and the\ntracker alike.', 'in every project alike.'],
    ],
    'keyboard-shortcuts': [
        ['(Bugs, Backlog, Tracker) | **F1 … F3** |', () => {
            const pages = [storeHas('bugs') && 'Bugs', storeHas('backlog') && 'Backlog'].filter(Boolean);
            return `(${pages.join(', ')}) | **${pages.length > 1 ? `F1 … F${pages.length}` : 'F1'}** |`;
        }],
    ],
};

/* ── the types THIS project has (STORY-0068) ─────────────────────────────
 *
 * The Record types topic says what a type is; what types a project HAS is the
 * project's own, so the topic ends with them, read from the record-type table
 * the bridge sent with this copy's config (`schema.recordTypes`,
 * server/RecordTypes.cs) — the built-in types and the project's own, in the
 * table's order, each with its store, its prefix and its lifecycle. Only the
 * stores the page has. Read at call time like the Tracker edits above, for the
 * same reason; a page with no table (an older bridge) adds nothing.
 */
// A label is the project's text, not the help's: every character the help's
// markdown or HTML would read as markup (links, images, emphasis, code, a
// table's `|`, quotes, angle brackets, `&` itself) goes in as a decimal
// character reference, which parseMarkdown keeps as one — so a label shows as
// written and can never become a link, an attribute or a tag.
const cell = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ')
    .replace(/[&<>"'`*_[\]()!|\\{}#~=]/g, (c) => `&#${c.charCodeAt(0)};`);

export function projectTypesSection(cfg = pageConfig()) {
    const table = cfg?.schema?.recordTypes;
    if (!table || typeof table !== 'object') return '';
    const rows = [];
    for (const [store, word] of [['bugs', 'Bugs'], ['backlog', 'Backlog']]) {
        if (!storeHas(store)) continue;
        for (const t of Array.isArray(table[store]) ? table[store] : []) {
            if (!t?.name) continue;
            const marks = [t.custom && 'the project\'s own', t.retired && 'retired'].filter(Boolean);
            const name = `**${cell(t.label || t.name)}**${marks.length ? ` (${marks.join(', ')})` : ''}`;
            const life = (Array.isArray(t.statuses) ? t.statuses : []).map((s) => cell(s.label || s.name)).join(' → ');
            rows.push(`| ${name} | ${word} | \`${cell(t.prefix || '')}-\` | ${life} |`);
        }
    }
    if (!rows.length) return '';
    return `\n## The types in this project\n\n| Type | Store | Files | Lifecycle |\n|---|---|---|---|\n${rows.join('\n')}\n`;
}

let _shown = null, _shownFor = null;
/** The topics this page offers: all of them, or without the Tracker when it is
 *  off; and the Record types topic with the types this project has. */
function shownTopics() {
    const topics = trackerTopics();
    const own = projectTypesSection();
    if (!own || !topics['record-types']) return topics;
    return { ...topics, 'record-types': { ...topics['record-types'], markdown: topics['record-types'].markdown + own } };
}

/** The topics, without the Tracker when it is off. */
function trackerTopics() {
    const reason = trackerOffReason();
    if (!reason) return HELP_TOPICS;
    const key = `${reason}|${storeHas('bugs')}|${storeHas('backlog')}`;
    if (_shown && _shownFor === key) return _shown;
    const { tracker: _off, ...rest } = HELP_TOPICS;
    for (const [id, edits] of Object.entries(TRACKER_OFF_EDITS)) {
        if (!rest[id]) continue;
        const markdown = edits.reduce((md, [from, to]) => md.replace(from, typeof to === 'function' ? () => to() : to), rest[id].markdown);
        rest[id] = { ...rest[id], markdown, keywords: rest[id].keywords.filter((k) => !/tracker/i.test(k)) };
    }
    _shownFor = key;
    return (_shown = rest);
}

// ═══════════════════════════════════════════════════════════════════════════

/**
 * Service for loading and managing help content.
 */
class HelpService {
    constructor() {
        this._cache = new Map();
        this._basePath = '/help/';
        this._loading = new Map(); // Track in-flight requests
    }

    /**
     * Get the registry of all help topics.
     * @returns {Object} Topic registry
     */
    getTopics() {
        return shownTopics();
    }

    /**
     * Get topics by category.
     * @param {string} category - Category name
     * @returns {Object[]} Array of topics in category
     */
    getTopicsByCategory(category) {
        return Object.entries(shownTopics())
            .filter(([_, topic]) => topic.category === category)
            .map(([id, topic]) => ({ id, ...topic }));
    }

    /**
     * Get all categories.
     * @returns {string[]} Array of category names
     */
    getCategories() {
        const categories = new Set();
        Object.values(shownTopics()).forEach(topic => categories.add(topic.category));
        return Array.from(categories);
    }

    /**
     * Search topics by keyword.
     * @param {string} query - Search query
     * @returns {Object[]} Matching topics
     */
    searchTopics(query) {
        if (!query) return [];
        const lowerQuery = query.toLowerCase();

        return Object.entries(shownTopics())
            .filter(([id, topic]) => {
                const inTitle = topic.title.toLowerCase().includes(lowerQuery);
                const inKeywords = topic.keywords.some(kw => kw.toLowerCase().includes(lowerQuery));
                const inId = id.includes(lowerQuery);
                return inTitle || inKeywords || inId;
            })
            .map(([id, topic]) => ({ id, ...topic }));
    }

    /**
     * Load help content for a topic.
     * @param {string} topicId - Topic ID
     * @returns {Promise<{title: string, html: string, markdown: string}>}
     */
    async loadTopic(topicId) {
        const topic = shownTopics()[topicId];
        if (!topic) {
            throw new Error(`Unknown help topic: ${topicId}`);
        }

        // Check cache
        if (this._cache.has(topicId)) {
            return this._cache.get(topicId);
        }

        // Check if already loading
        if (this._loading.has(topicId)) {
            return this._loading.get(topicId);
        }

        // Load from file
        const loadPromise = this._fetchTopic(topic);
        this._loading.set(topicId, loadPromise);

        try {
            const result = await loadPromise;
            this._cache.set(topicId, result);
            return result;
        } finally {
            this._loading.delete(topicId);
        }
    }

    /**
     * Fetch topic content. Inline markdown (the `markdown` field on a
     * topic) is preferred; otherwise we fall back to a file under
     * `_basePath`. BugDesk ships inline content because the help is
     * compact enough to live in the bundle.
     * @private
     */
    async _fetchTopic(topic) {
        if (typeof topic.markdown === 'string') {
            return {
                title: topic.title,
                markdown: topic.markdown,
                html: parseMarkdown(topic.markdown),
            };
        }

        if (!topic.file) {
            return {
                title: topic.title,
                markdown: `# ${topic.title}\n\n*Documentation coming soon.*`,
                html: `<h1>${topic.title}</h1><p><em>Documentation coming soon.</em></p>`,
            };
        }

        const url = `${this._basePath}${topic.file}`;
        try {
            const response = await fetch(url);
            if (!response.ok) {
                return {
                    title: topic.title,
                    markdown: `# ${topic.title}\n\n*Documentation coming soon.*`,
                    html: `<h1>${topic.title}</h1><p><em>Documentation coming soon.</em></p>`,
                };
            }
            const markdown = await response.text();
            return { title: topic.title, markdown, html: parseMarkdown(markdown) };
        } catch (error) {
            console.warn(`[HelpService] Failed to load ${topic.file}:`, error);
            return {
                title: topic.title,
                markdown: `# ${topic.title}\n\n*Failed to load help content.*`,
                html: `<h1>${topic.title}</h1><p><em>Failed to load help content.</em></p>`,
            };
        }
    }

    /**
     * Render markdown to HTML.
     * @param {string} markdown - Markdown source
     * @returns {string} HTML
     */
    renderMarkdown(markdown) {
        return parseMarkdown(markdown);
    }

    /**
     * Clear the cache.
     */
    clearCache() {
        this._cache.clear();
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// Singleton Export
// ═══════════════════════════════════════════════════════════════════════════

let _helpService = null;

/**
 * Get the singleton HelpService instance.
 * @returns {HelpService}
 */
export function getHelpService() {
    if (!_helpService) {
        _helpService = new HelpService();
    }
    return _helpService;
}

/**
 * Hand BugDesk's topics to FlexDesk's HelpModal. The modal itself, and the `?`
 * key that toggles it, are FlexDesk's (@flexdesk/widgets); BugDesk only
 * supplies what it shows. There used to be a BugDesk copy of the modal with a
 * `?` listener of its own, and with both installed one key opened two.
 *
 * Called at boot, once the config is in, so the title names the right product.
 */
export function installHelp(name) {
    setHelpProvider(getHelpService(), HELP_CATEGORIES, {
        title: `${name} Help`,
        welcome: 'Pick a topic from the sidebar, or search above. Press ? anywhere to open this again.',
    });
}

export { HelpService, HELP_TOPICS, parseMarkdown };
export default getHelpService;
