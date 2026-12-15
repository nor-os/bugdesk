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

Settings, Help, "About", your name and the team list are in the menu at
the top left.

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

A bug that turns out to be feature work, or a story that is really a
defect, can be **converted** to the other store. The new record keeps
the title, description, reporter, comments and history, plus a comment
listing every value the other store has no field for; the original is
closed (or dropped) and linked to it.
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

**Settings › Team** (or the menu's **Team…**) is the project's
roster, shared in \`.bugdesk/project.json\`: the people work can be
assigned to. The right panel shows who is on what.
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
