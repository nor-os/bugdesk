/**
 * install.js — tiling-shell post-bootstrap glue.
 *
 * Flow:
 *
 *   1. The shell mounts its two bars (global-top-bar, global-bottom-bar)
 *      with the space between them left empty for us.
 *   2. installProjectSelector resolves the active project.
 *   3. Fill the top bar: page shortcuts in the centre, the menu (FlexDesk's
 *      menu bar as a hamburger) beside the brand.
 *   4. Insert the WM host between the two bars and mount the window
 *      manager in it, with the palette, the keymap and the desktop strip.
 *
 * THERE IS NO TEARDOWN STEP ANY MORE. This used to begin by deleting the
 * Ecosim workspace the shell had just built — the `.container` with its tool
 * rail, template sidebar, resizer and right-hand "AI Assistant" panel, the
 * workspace top bar, the "Model OK" indicator, the File/Edit/View/Run menus —
 * all of it built during boot and removed a few hundred milliseconds later,
 * which is exactly how long it was visible for. None of it is built any more;
 * the two bars come from ui/js/bootstrap/boot.js.
 */

import { createCommandPalette } from './command_palette.js';
import { installProjectPicker } from './project_switcher.js';
import { installFindInItem } from './find_in_item.js';
import { installNavAids } from './nav_aids.js';
import { createSearchResultsContent } from './search_results.js';
import { installHistoryBack } from './history_nav.js';
import { taxonomy, activeTopNavKind, migrateLayout, HOME_KIND, LANDING_SECTION, MERGED_TRACKER } from './kind_taxonomy.js';
import { appName, trackerOffReason } from '../core/app_identity.js';
import { BUGDESK_SETTINGS_SLICE } from '../core/settings.js';
import { showAbout } from '../bootstrap/boot.js';
import { fetchConfig, shapeTrackerConfig, trackerApiUrl } from '../core/page_config.js';
import { createSettingsContent } from '../ticketdesk/settings_content.js';

import { installRecordCount, paintRecordCount } from '../ticketdesk/record_count.js';

import {
    WindowManager, createContentRegistry, installKeymap, mountZoomControl,
} from '@flexdesk/wm';
import { createPhotinoHost, createPywebviewHost, isPhotinoWindow, routeExternalLinks } from '@flexdesk/host';
import {
    HelpModal, WindowChromeController, createMenuBar, createTableStateStore, installAutoScrollbars, openForm,
    showContextMenu, suppressNativeContextMenu,
} from '@flexdesk/widgets';

export async function installTilingShell({ eventBus, logger } = {}) {
    const log = logger ?? { info(){}, warn(){}, error(){}, debug(){} };

    // The dialogs the hamburger opens are handed the bus through this rather than
    // through a captured argument, because the menu is built before the shell
    // exists and its callbacks run long after.
    window.__bugdesk = { eventBus };

    // There is no "open a project first" gate any more. It was the simulator's:
    // it asked the bridge for `project_current`, and BugDesk only ever passed it
    // because that call fell through to the server's permissive catch-all and
    // came back `{ok:true}`, which read as a project. BugDesk has one store, named
    // by the server at launch, and nothing to choose.

    // 1. Fill the top bar: page shortcuts in the centre, and the menu
    //    (FlexDesk's hamburger) beside the brand.
    _installPageShortcuts();
    installAppMenu();

    // 2. Make body a 3-row flex column: top bar / WM host / bottom bar.
    document.body.classList.add('twm-body');
    const top = document.querySelector('.global-top-bar');
    const bottom = document.querySelector('.global-bottom-bar');
    const wmHost = document.createElement('div');
    wmHost.className = 'twm-host';
    if (top && bottom) document.body.insertBefore(wmHost, bottom);
    else document.body.appendChild(wmHost);

    // 3. Build the content registry, then the WM + palette + keymap.
    //
    // Content is a plain { kind: factory } map handed to @flexdesk/wm's
    // createContentRegistry(...) up front. Every kind in it is BugDesk's own; the
    // registry supplies the window placeholder itself.
    const settingsContent = createSettingsContent({ eventBus, api: window.pywebview?.api });
    let ticketDeskContent = {};
    let backlogContent = {};
    let trackerContent = {};
    const trackerMode = window.__BUGDESK_CONFIG__?.mode === 'tracker';
    // loadData()/loadBacklog() fetch both stores from the bridge and populate
    // the live stores BEFORE the first page renders (wm.load() below) so
    // queues/backlog/team start with real data rather than empty arrays.
    //
    // The two loads are independent, so they run together and each reports its
    // own failure: a broken backlog store must not leave the bug queue empty,
    // and vice versa — that is precisely what a shared try/catch would do.
    try {
        const { createTicketDeskContent } = await import('../ticketdesk/pages.js');
        const { createBacklogContent } = await import('../ticketdesk/backlog_pages.js');
        const { createNewItemContent } = await import('../ticketdesk/new_item.js');
        const { loadData } = await import('../ticketdesk/data.js');
        const { loadBacklog } = await import('../ticketdesk/backlog_data.js');
        // Only the stores this page's project has: the other's endpoints answer
        // 404 by design, and loading them would only log a failure.
        const { storeHas } = await import('../core/app_identity.js');
        const none = async () => ({ count: 0 });
        const [bugs, backlog] = await Promise.allSettled([
            storeHas('bugs') ? loadData() : none(),
            storeHas('backlog') ? loadBacklog() : none(),
        ]);
        if (bugs.status === 'fulfilled') log.info?.('bugdesk: loaded', { bugs: bugs.value.count });
        else console.error('[bugdesk] loadData failed — the queue will render empty', bugs.reason);
        if (backlog.status === 'fulfilled') log.info?.('bugdesk: loaded', { backlog: backlog.value.count });
        else console.error('[bugdesk] loadBacklog failed — the backlog will render empty', backlog.reason);

        ticketDeskContent = createTicketDeskContent({ eventBus });
        backlogContent = { ...createBacklogContent({ eventBus }), ...createNewItemContent({ eventBus }) };
    } catch (err) {
        console.error('[bugdesk] page registration failed', err);
    }
    // The global tracker, as a section of this project page. Its own failure is
    // its own: a tracker folder that cannot be read must not take the project's
    // pages down with it.
    let trackerCopy = null;
    if (MERGED_TRACKER) {
        try {
            trackerCopy = await _loadTrackerCopy({ eventBus });
            trackerContent = trackerCopy.content;
        } catch (err) {
            console.error('[bugdesk] the tracker could not be loaded — its section will be empty', err);
        }
    }
    // A project page whose layout was saved while the tracker was on, opened
    // now that it is off (`[tracker] enabled = false`, or no path): its tracker
    // tabs come back with nothing to draw. Say why, rather than FlexDesk's bare
    // "no factory registered".
    if (!MERGED_TRACKER && !trackerMode) trackerContent = _trackerOffContent();
    // EPIC-0033. Its own try, like the tracker's: a dashboards page that cannot
    // be registered must not take the other sections down. page.js imports
    // nothing heavy; FlexDesk's tiles and charts load on its first mount.
    let dashboardsContent = {};
    try {
        const dashboards = await import('../dashboards/page.js');
        dashboardsContent = dashboards.createDashboardsContent({ eventBus });
        // EVERY SECTION'S HOME is a standard dashboard (STORY-0047, STORY-0048):
        // the built-in default of dashboards/homes.js, or the override that
        // replaced it, under the section's chip kind (`bugs-home`,
        // `backlog-home`, `tracker`). The landing section's is `home` too, the
        // WM's default leaf and what a new split is seeded with: the page the
        // app opens on. A project with no bug store lands on the Backlog home,
        // and standalone TicketDesk on the Tracker home. (`#ticket` keeps its
        // headless-verification ticket page as `home`, see pages.js.)
        const homes = {};
        for (const [section, kind] of Object.entries(HOME_KIND)) {
            if (section === 'tracker' && !trackerMode && !trackerCopy) continue;
            homes[kind] = dashboards.createHomeContent({ eventBus, section, kind });
        }
        const landing = homes[HOME_KIND[LANDING_SECTION]];
        if (landing && location.hash !== '#ticket') homes.home = landing;
        if (homes.tracker) trackerContent = { ...trackerContent, tracker: homes.tracker };
        dashboardsContent = { ...dashboardsContent, ...homes };
    } catch (err) {
        console.error('[bugdesk] the dashboards page could not be registered', err);
    }
    // Order is the override order. Tracker last: in tracker mode it
    // deliberately re-points `home` at the Tracker home.
    const content = createContentRegistry({
        ...settingsContent, ...createSearchResultsContent({ eventBus }), ...ticketDeskContent, ...backlogContent, ...dashboardsContent, ...trackerContent,
    });

    // The host port (see @flexdesk/host's createPywebviewHost doc comment —
    // "the adapter a standalone consumer copies"). The bridge implements
    // workspace_state_read/write against the CURRENT USER's profile directory
    // (server/UserConfig.cs), so a tile layout follows the person rather than
    // the checkout — and, unlike before, actually survives a reload: these two
    // calls used to fall through to the permissive catch-all, which answered a
    // read with `{ok:true}` and lost every layout ever saved.
    const pywebviewHost = createPywebviewHost({
        resolvePath: (key) => `${key}.json`,
        logger: log,
    });
    // A layout saved before the Bugs and Backlog chips became their homes
    // (STORY-0048) names their pages by the old kinds: renamed as it is read.
    const serverHost = pywebviewHost.state ? {
        ...pywebviewHost,
        state: { ...pywebviewHost.state, read: async (key) => {
            const blob = await pywebviewHost.state.read(key);
            return key === 'desktops' ? migrateLayout(blob) : blob;
        } },
    } : pywebviewHost;
    // In the desktop app (desktop/BugDesk.Desktop) the page runs in a Photino
    // window, which answers for itself: its size and place, and the native
    // Save dialog for exports. State still goes to the server, per user, as it
    // does in a browser tab. In a tab, isPhotinoWindow() is false and nothing
    // changes.
    const host = isPhotinoWindow()
        ? createPhotinoHost({ state: serverHost.state, logger: log })
        : serverHost;
    // Links out of the app open in the system browser in the desktop app
    // (BUG-0018); in a tab the host has no `shell` and this does nothing.
    routeExternalLinks({ host });
    // Right-click shows BugDesk's own menus and nothing else, except in text
    // you can paste into or have selected (BUG-0017).
    suppressNativeContextMenu();

    // WHY A SORT DID NOT SURVIVE OPENING A BUG. FlexDesk keeps only a tile's
    // ACTIVE tab mounted: open a bug in a new tab and the queue's table is
    // destroyed; switch back and a brand-new table is built with the default
    // sort, no column filters and auto-fit widths. Nothing was kept anywhere to
    // put back. This is FlexDesk's standard table store, persisting through the
    // same host port as the tile layout (so it lands in the user's own state
    // directory and survives a reload, not just a tab switch); pages hand it to
    // their tables with a key per view.
    const tableStore = createTableStateStore({ host, key: 'tables', logger: log });

    // FLEXDESK'S WINDOW MANAGER, not a copy of it.
    //
    // BugDesk used to run its own `tiling/wm.js`: a fork of FlexDesk's taken
    // long enough ago that it was 1631 lines against upstream's 3630, and never
    // received any of what came after — so every floating window BugDesk opened
    // was the fork's, and passing `snap: true` to it did nothing, because the
    // fork's ManagedWindow had no snapping at all. The windows looked like
    // FlexDesk's windows and behaved like last year's.
    //
    // Constructed directly rather than through `createShell`, for one reason:
    // `createShell` always builds FlexDesk's own command palette and binds Ctrl+K
    // to it, and in BugDesk Ctrl+K is GLOBAL FULLTEXT SEARCH over both stores
    // (`command_palette.js`, and the commit that made it so). Adopting
    // `createShell` would quietly put back the title-matching entity picker that
    // could find neither a phrase from a comment nor anything in the backlog. The
    // window manager, the keymap, the tab menu and the zoom are FlexDesk's; the
    // palette is BugDesk's, on purpose.
    const wm = new WindowManager({
        rootEl: wmHost,
        api: window.pywebview?.api,
        host,
        content,
        eventBus,
        taxonomy,
        // C15. Drag a floating window to an edge of a tile and it snaps; drop it
        // on a tile and it DOCKS back into the tree — as that tile's content, a
        // split of it, or one of its tabs. FlexDesk implements all of it; this is
        // the switch. Off by default upstream because it changes what a drag to
        // an edge means.
        snapPromotion: true,
        // C21. A window floated out of a tile stays inside that tile's pane, the
        // way Tables does it — so "float this pane" gives a window over its own
        // pane, not one hovering over the rail and the inspector beside it. It
        // is also what keeps every window under `wmHost`, which is the element
        // the content zoom below scales.
        promoteInPlace: true,
        // C32. A bug opened from the queue arrives in a new tab; Backspace in it
        // closes it and puts you back on the queue that is already open, instead
        // of rewriting the bug's tab into a second copy of that queue. A bug with
        // no list of its own section open still walks up in place, so Back never
        // closes a tile into nothing. BugDesk's old tiling fork did the first half
        // with tab-opener links that did not survive the move to FlexDesk; this
        // is the same promise made upstream, by section rather than by link.
        backToOpenList: true,
        // C34. Floating a tile takes the bug or item you are reading, not the
        // queue tab beside it too. A tile's tabs here are separate records, so
        // the window gets one tab and no strip. Backspace inside a floating
        // record then closes it onto the open list, like it does in a tile.
        floatActiveTab: true,
        // The Console panel starts hidden, as it always has here; FlexDesk's own
        // default opens all three. The user can still toggle it, and a desktop
        // keeps whatever state it was left in.
        panelDefaults: { bottom: false },
        ctx: { api: window.pywebview?.api, eventBus, host, taxonomy, tableStore,
               onTileContextMenu: (leafId, x, y) => _tileContextMenu(wm, leafId, x, y),
               onTileTabMenu:     (leafId, x, y) => _tileTabMenu(wm, leafId, x, y) },
        onChange: () => {
            _syncPanelToggleButtons(wm); _syncDesktopBar(wm); _syncPageShortcuts(wm);
            // After the renderer has swapped the tile's content in.
            requestAnimationFrame(paintRecordCount);
        },
    });

    // Subscribe to the bus too (belt-and-braces): any other module that
    // mutates the WM state will fan out to the chrome sync calls.
    eventBus?.on?.('wm:changed', () => {
        _syncPanelToggleButtons(wm);
        _syncDesktopBar(wm);
        _syncPageShortcuts(wm);
    });
    installRecordCount(wm);
    const palette = createCommandPalette({ wm, api: window.pywebview?.api });
    // FlexDesk's keymap driving BugDesk's palette — the palette exposes the same
    // open/close/toggle/isOpen the keymap calls, so nothing is adapted. The
    // selector is passed because FlexDesk's default names its own top bar's
    // classes, and without it F1..F8 would silently match no button.
    installKeymap({ wm, palette, navSelector: '.global-top-bar .bar-center.twm-top-nav .twm-top-nav__btn' });
    // The browser's Back gesture walks up exactly like Backspace does,
    // instead of abandoning the app and its tile layout.
    installHistoryBack({ wm });
    // Ctrl+F: find in the open item (the other half of search; Ctrl+K is the
    // global one, in the top bar).
    installFindInItem({ wm });

    // 6. Wire the top-bar panel toggles to the WM (nothing else drives them
    //    any more — the legacy panel state machines are gone), then add the
    //    search field and the desktop bar.
    _rewirePanelToggles(wm);
    _installSearchBar(palette, wm, eventBus);
    _installTopBarResponsive();
    // Desktops (views) feature: install the bottom-bar desktop chip strip
    // with its add / switch / rename / delete controls. BugDesk boots with
    // a single desktop labeled "WORK" (below), but the bar lets the user
    // add and switch between multiple desktops again.
    _installDesktopBar(wm);
    _installUserChip(wm, eventBus);
    _installProjectBar(eventBus);
    // C31. FlexDesk's content zoom, in the bottom bar. It scales tile bodies and
    // window content under `wmHost` and nothing a window is dragged across, which
    // is what keeps the snapping above working at any zoom — see FlexDesk's
    // zoom.js. The saved value comes through the same host port the desktops are
    // persisted through, and it is AWAITED before the first mount so the tiles
    // paint at the user's zoom rather than at 100% and then jumping.
    const zoomHost = document.querySelector('#global-bottom-bar .bar-right')
                  ?? document.querySelector('.global-bottom-bar .bar-right');
    const zoom = mountZoomControl(zoomHost, { root: wmHost, host });
    // Both read before the first mount, for the same reason: a queue that paints
    // unsorted and then jumps to your sort a moment later looks broken.
    await Promise.all([zoom?.ready, tableStore.ready()]);
    _wirePageShortcuts(wm);

    await wm.load();

    // BugDesk: a single desktop named "WORK". No multi-desktop seeding.
    try {
        if (wm.desktops.desktops[0]) wm.desktops.desktops[0].label = 'WORK';
    } catch (err) {
        log.warn?.('bugdesk desktop labeling failed', { err });
    }

    // TicketDesk: real Search + New Ticket actions in the top bar. Both
    // lead to the SAME mask page — mode decides whether the entered data
    // creates a ticket or searches for one.
    _installTicketActions(wm, trackerMode);

    _syncPanelToggleButtons(wm);
    _syncDesktopBar(wm);
    _syncPageShortcuts(wm);

    window.__twm = { wm, palette };

    // The desktop window's own chrome (STORY-0042): on Windows the app makes its
    // window frameless and says so (`frame` in host.describe), and FlexDesk
    // then draws minimise/maximise/close at the right of the top bar, places
    // the resize handles and lets the top bar drag the window, handing every
    // drag and resize to Windows. With a native frame, and in a browser tab,
    // the controller adds nothing at all.
    if (isPhotinoWindow()) {
        void new WindowChromeController({
            host, logger: log, topBar: '.global-top-bar', controls: '.global-top-bar .bar-right',
        }).initialize();
    }

    // Drag a record from any list onto any tile to display it there. One
    // document-level listener pair rather than per-tile wiring: tiles are
    // created, destroyed and repainted constantly, and a drop target bound to a
    // tile element stops working the first time that tile repaints.
    try {
        const { installRecordDropTargets } = await import('../ticketdesk/record_dnd.js');
        installRecordDropTargets({ wm });
    } catch (err) {
        log.warn?.('record drop targets failed to install', { err });
    }

    // Live updates: the bridge watches the store directories and pushes changes
    // that BugDesk did not make. Installed after wm.load() so the pages that
    // react to the events are already mounted and subscribed.
    try {
        const { installLiveUpdates } = await import('../ticketdesk/live.js');
        installLiveUpdates({ eventBus, logger: log });
        trackerCopy?.live.installLiveUpdates({ eventBus, logger: log });
    } catch (err) {
        log.warn?.('live updates failed to install', { err });
    }

    // Settings › General › Authorship writes through to the per-user profile,
    // so the name the UI signs comments with and the name GET /api/config
    // reports to the skills can never disagree. See first_run.js.
    try {
        const [{ installAuthorshipWriteThrough, mirrorIdentityIntoSettings }, { getSetting }] = await Promise.all([
            import('../ticketdesk/first_run.js'),
            import('../core/settings.js'),
        ]);
        // The names the bridge confirmed at boot, into the Settings rows, BEFORE
        // the write-through listens: mirroring after it would post the same
        // names straight back. Only a real answer is mirrored; the generic
        // defaults of an unreachable bridge must not overwrite a stored name.
        const live = window.__BUGDESK_CONFIG__ || {};
        if (live.fromBridge) await mirrorIdentityIntoSettings(live);
        installAuthorshipWriteThrough({ eventBus, getSetting });
    } catch (err) {
        log.warn?.('authorship write-through failed to install', { err });
    }

    // Record links in descriptions and comments (`[#42](#BUG-0042)`) open the
    // record in a tab beside the page they were clicked in. See ref_autolink.js.
    try {
        const [{ installRecordLinkClicks }, { statusLine }] = await Promise.all([
            import('../ticketdesk/ref_autolink.js'),
            import('../ticketdesk/pages.js'),
        ]);
        installRecordLinkClicks({ wm, onStatus: statusLine });
        trackerCopy?.links.installRecordLinkClicks({ wm, onStatus: statusLine });
    } catch (err) {
        log.warn?.('record link clicks failed to install', { err });
    }

    // Every scrollable element gets FlexDesk's thin overlay scrollbar, which
    // shows on hover or while scrolling and fades away, instead of the
    // browser's own. See auto_scrollbars.js.
    installAutoScrollbars(document.body, { exclude: _scrollsUnderFlyout });
    _hideScrollbarsOnFlyout();

    // Toasts and the bell. FlexDesk's NotificationCenter shows every
    // `toast:show` on the bus — BugDesk emitted them long before anything drew
    // them — and past three it collapses the rest into "+N more" rather than
    // pushing an unread alert off the screen. The bell (NotificationHistory)
    // counts the unread alerts of the same log the Alerts tab shows, in the
    // worst unread level's colour (STORY-0031); it, and "+N more", open the
    // bottom panel on that tab. Then the alert rules start watching (alerts.js).
    try {
        const [{ NotificationCenter, NotificationHistory }, { sharedAlertLog }, { bottomSources }] = await Promise.all([
            import('@flexdesk/widgets'), import('../ticketdesk/alerts.js'), import('../ticketdesk/pages.js'),
        ]);
        const openAlerts = () => {
            if (!wm.isPanelOpen?.('bottom')) wm.togglePanel?.('bottom');
            eventBus.emit('bottompanel:show', { tab: 'alerts' });
        };
        const center = new NotificationCenter({
            eventBus, logger: log, maxVisible: 3, overflow: 'collapse', summaryAction: openAlerts,
        });
        center.mount(document.body);
        new NotificationHistory({
            notificationCenter: center, eventBus, logger: log,
            alertLog: sharedAlertLog({ eventBus, sources: await bottomSources() }),
            onOpen: openAlerts,
        }).mount();
        const { installAlerts } = await import('../ticketdesk/alerts.js');
        await installAlerts({ eventBus });
        // The tracker's own rules, over the tracker's records, on a project page.
        if (trackerCopy) await trackerCopy.alerts.installAlerts({ eventBus });
    } catch (err) {
        log.warn?.('notifications could not be installed', { err });
    }

    // A store outside any git repository, or in one with no remote, is not
    // backed up: a sticky toast says so, per store, until dismissed for good
    // (git_warnings.js, STORY-0049). Not awaited: the bridge asks git.
    import('../ticketdesk/git_warnings.js')
        .then((gw) => gw.installGitWarnings({ eventBus }))
        .catch((err) => log.warn?.('git warnings could not be installed', { err }));
    trackerCopy?.gitWarnings.installGitWarnings({ eventBus })
        .catch((err) => log.warn?.('the tracker\'s git warnings could not be installed', { err }));

    // A schema in project.json with problems is in effect without the broken
    // entries — said once here, at the bottom, and in full in Settings ›
    // Record types, rather than leaving a field to be quietly missing.
    try {
        const [{ schemaWarnings }, { statusLine }] = await Promise.all([
            import('../ticketdesk/schema.js'), import('../ticketdesk/pages.js'),
        ]);
        const warnings = schemaWarnings();
        if (warnings.length) {
            statusLine(`project.json: ${warnings.length} schema problem${warnings.length === 1 ? '' : 's'} — those entries are ignored. See Settings › Record types.`);
            log.warn?.('schema problems', { warnings });
        }
    } catch (err) {
        log.warn?.('schema check failed', { err });
    }

    log.info?.('tiling shell installed');
    window.__bugdesk = { eventBus, wm, palette };
    return { wm, palette };
}


/* The old search bar's DOM home was `.global-top-bar .bar-center`;
 * its container is now repurposed by _installPageShortcuts as the page-
 * shortcut row. The GlobalSearchController is disposed at the top of
 * installTilingShell so its keydown listener no longer steals Ctrl+K. */

/** Replace the .bar-center contents with home/sfc/markets/agents/...
 *  top-nav buttons. Rename the leftover legacy class so the element
 *  reads as what it actually does now. */
function _installPageShortcuts() {
    const host = document.querySelector('.global-top-bar .bar-center');
    if (!host) return;
    host.innerHTML = '';
    host.classList.remove('global-search-container');
    host.classList.add('twm-top-nav');
    for (const k of taxonomy.topNavEntries()) {
        const btn = document.createElement('button');
        btn.className = 'twm-top-nav__btn has-tooltip';
        btn.dataset.kind = k.kind;
        btn.dataset.tooltip = k.label;
        btn.dataset.tooltipPlacement = 'bottom';
        btn.setAttribute('aria-label', k.label);
        if (k.kind === 'tracker' && MERGED_TRACKER) {
            btn.classList.add('twm-top-nav__btn--global');
            btn.dataset.tooltip = 'Tracker — global, the same in every project';
        }
        btn.innerHTML = `
            <span class="material-symbols-outlined twm-top-nav__icon">${k.icon}</span>
            <span class="twm-top-nav__label">${k.label}</span>
        `;
        host.appendChild(btn);
    }
}

function _wirePageShortcuts(wm) {
    const host = document.querySelector('.global-top-bar .bar-center.twm-top-nav');
    if (!host) return;
    host.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-kind]');
        if (!btn) return;
        wm.openInPrimary(btn.dataset.kind);
    });
}

function _syncPageShortcuts(wm) {
    const host = document.querySelector('.global-top-bar .bar-center.twm-top-nav');
    if (!host) return;
    // Shared with the left rail (see kind_taxonomy.js's activeTopNavKind) so the
    // lit chip and the rail below it can never disagree about which store the
    // user is in.
    const topNavKind = activeTopNavKind(wm);
    host.querySelectorAll('[data-kind]').forEach((b) => {
        b.classList.toggle('twm-top-nav__btn--on', b.dataset.kind === topNavKind);
    });
    _syncProjectChip(topNavKind);
}

/** The project field says "n/a" while the Tracker is in front: the tracker
 *  belongs to no project, and a field still naming one would suggest the
 *  tickets on screen were that project's. */
function _syncProjectChip(topNavKind) {
    _projectPicker?.showAbsent(MERGED_TRACKER && topNavKind === 'tracker');
}

/* The flyouts that hang over the page: the project switcher and the search
 * results. FlexDesk's scrollbars are drawn on one layer ABOVE EVERYTHING and
 * only hide themselves when a flyout covers three sample points of the bar, so
 * the bar of the tile or rail behind a flyout can still show through on top of
 * it — and does, for the second after the pointer moves from that tile onto the
 * flyout. While a flyout is open only its own scrollers get a bar, and the ones
 * already showing go at once. */
const FLYOUTS = '.twm-wspicker, .twm-cmdpal--drop';

function _scrollsUnderFlyout(el) {
    const fly = document.querySelector(FLYOUTS);
    return !!fly && !fly.contains(el);
}

function _hideScrollbarsOnFlyout() {
    new MutationObserver((mutations) => {
        const opened = mutations.some((m) => [...m.addedNodes].some((n) => n.nodeType === 1 && n.matches?.(FLYOUTS)));
        if (!opened) return;
        for (const bar of document.querySelectorAll('.twm-autoscroll-bar--on')) {
            if (!bar.closest(FLYOUTS)) bar.classList.remove('twm-autoscroll-bar--on');
        }
    }).observe(document.body, { childList: true });
}

/** The project field and switcher (project_switcher.js), in the status bar
 *  beside who you are. Project pages only: standalone TicketDesk has no project
 *  to switch, and there Ctrl+P does what the browser does. */
let _projectPicker = null;
function _installProjectBar(eventBus) {
    if ((window.__BUGDESK_CONFIG__ || {}).store?.kind !== 'project' || _projectPicker) return;
    const user = document.getElementById('twm-user-chip');
    const host = user?.parentElement ?? document.querySelector('.global-bottom-bar .bar-left');
    if (!host) return;
    _projectPicker = installProjectPicker(host, { eventBus: eventBus ?? window.__bugdesk?.eventBus });
    // Mounted at the end of the host; the chip belongs right after the user chip.
    host.insertBefore(_projectPicker.el, user ? user.nextSibling : host.firstChild);
}

/**
 * Global search, CENTRED in the top bar: a real text field. Type and the results
 * hang from it (command_palette.js); Ctrl+K puts the caret in it from anywhere.
 * It searches the stores of the project this window is on.
 *
 * Its width is whatever the bar can spare: the room between the top-nav chips
 * and the buttons on the right, measured, so it narrows before it overlaps
 * either, drops the key hint when tight, and steps aside when there is no room
 * at all — Ctrl+K still reaches it then, as long as there is room to show it.
 */
function _installSearchBar(palette, wm, eventBus) {
    const bar = document.querySelector('.global-top-bar');
    if (!bar || document.getElementById('twm-search-field')) return;
    const cfg = window.__BUGDESK_CONFIG__ || {};
    const project = cfg.store?.kind === 'project' ? String(cfg.store.name || '') : '';

    const field = document.createElement('div');
    field.id = 'twm-search-field';
    field.className = 'twm-wspicker-field twm-wspicker-field--centered bd-search-field has-tooltip';
    field.dataset.tooltipPlacement = 'bottom';
    field.dataset.tooltip = project
        ? `Search ${project} — bugs, backlog and comments (Ctrl+K)`
        : 'Search — bugs, backlog and comments (Ctrl+K)';
    const icon = document.createElement('span');
    icon.className = 'material-symbols-outlined twm-wspicker-field__icon';
    icon.textContent = 'search';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'bd-search-field__input';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.placeholder = project ? `Search ${project}…` : 'Search…';
    input.setAttribute('aria-label', project ? `Search ${project}` : 'Search');
    const key = document.createElement('kbd');
    key.className = 'twm-wspicker-field__key';
    key.textContent = 'Ctrl+K';
    field.append(icon, input, key);
    bar.appendChild(field);
    palette.attach(field, input);
    // Back, forward and up, hung off the field's left edge.
    const aids = installNavAids({ wm, eventBus, taxonomy });
    aids.el.style.position = 'absolute';
    bar.appendChild(aids.el);

    const place = () => {
        const b = bar.getBoundingClientRect();
        const mid = b.left + b.width / 2;
        // Everything the field must not cover: the brand and the chips on the
        // left, the buttons on the right.
        const lefts = [...bar.querySelectorAll('.bar-left > *, .twm-top-nav__btn')]
            .map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
        const rights = [...bar.querySelectorAll('.bar-right > *')]
            .map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
        const leftEdge = Math.max(b.left, ...lefts.map((r) => r.right));
        const rightEdge = Math.min(b.right, ...rights.map((r) => r.left));
        // The aids sit left of the field, so the left side needs their width too.
        aids.el.style.display = '';   // measure it shown
        const aidsW = aids.el.offsetWidth + 6;
        const centred = Math.min(440, 2 * Math.min(mid - leftEdge - aidsW - 8, rightEdge - mid) - 24);
        const setAids = (left) => {
            aids.el.style.left = `${left - b.left}px`;
            aids.el.style.top = `${(b.height - aids.el.offsetHeight) / 2}px`;
        };
        let width = centred;
        if (centred >= 120) {
            // Room to keep the field in the middle, the aids hanging off its left.
            field.style.left = '';
            field.style.transform = '';
            setAids(mid - width / 2 - aidsW);
            aids.el.style.display = '';
        } else {
            // Too narrow for the middle: the aids start after the chips and the
            // field takes what is left of the bar, off-centre.
            const fieldLeft = leftEdge + 8 + aidsW;
            width = Math.min(440, rightEdge - fieldLeft - 12);
            if (width >= 120) {
                field.style.left = `${fieldLeft - b.left}px`;
                field.style.transform = 'translateY(-50%)';   // off-centre: keep only the vertical half of the centring
                setAids(leftEdge + 8);
            }
            aids.el.style.display = width >= 120 || rightEdge - leftEdge >= aidsW + 16 ? '' : 'none';
            if (width < 120) setAids(leftEdge + 8);
        }
        field.classList.toggle('twm-wspicker-field--hidden', width < 120);
        field.classList.toggle('twm-wspicker-field--tight', width < 230);
        field.style.width = `${Math.max(120, width)}px`;
        // Trust the layout, not the arithmetic: whatever the neighbours did since
        // they were measured, a field that would sit on one of them steps aside.
        if (width >= 120) {
            const f = field.getBoundingClientRect();
            if (f.right > rightEdge - 4 || f.left < leftEdge) field.classList.add('twm-wspicker-field--hidden');
        }
    };
    place();
    document.fonts?.ready?.then(place).catch(() => {});
    // The bar's own width is not the only thing that moves the room: the New Item
    // button arrives after this is installed, the brand and the chip labels give
    // way as the window narrows, and the window controls are added by the
    // chrome. So every neighbour is watched, and a change in any of them places
    // the field again — once per frame.
    let frame = 0;
    const again = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(place); };
    try {
        const sizes = new ResizeObserver(again);
        const watch = () => {
            sizes.disconnect();
            for (const el of [bar, ...bar.querySelectorAll('.bar-left, .bar-left > *, .twm-top-nav__btn, .bar-right, .bar-right > *')]) sizes.observe(el);
        };
        watch();
        new MutationObserver(() => { watch(); again(); }).observe(bar, { childList: true, subtree: true });
    } catch { window.addEventListener('resize', place); }
}

/** Stand-ins for the tracker's page kinds on a page where the tracker is off. */
function _trackerOffContent() {
    // Switched off by the person (STORY-0043) or by projects.toml: say which,
    // and how to switch it back on.
    const why = trackerOffReason() || 'The tracker is switched off.';
    const off = (host) => {
        host.innerHTML = `
            <div class="td-page"><div class="td-banner">
                <span class="material-symbols-outlined">space_dashboard</span>
                ${why} Nothing in it was deleted. Close this tab, or switch the
                Tracker back on to see it again.
            </div></div>`;
        return { title: 'Tracker (off)' };
    };
    return Object.fromEntries(['tracker', 'tracker-tickets', 'tracker-item', 'tracker-new', 'tracker-dashboard'].map((k) => [k, off]));
}

/**
 * Load the TRACKER'S COPY of the ticketdesk modules (see ticketdesk/instance.js)
 * and build its pages: the dashboard, the ticket list, the ticket page and the
 * new-ticket mask, under kinds of their own. The copy reads its config from
 * `window.__BUGDESK_TRACKER_CONFIG__`, so that is fetched first — from the
 * tracker's own API, which answers with the tracker's roster and the name the
 * person uses everywhere.
 */
async function _loadTrackerCopy({ eventBus }) {
    window.__BUGDESK_TRACKER_CONFIG__ = shapeTrackerConfig(await fetchConfig(trackerApiUrl('/config')));
    const T = '../ticketdesk@t/';
    const [data, pages, backlogPages, newItem, live, links, alerts, gitWarnings] = await Promise.all([
        import(`${T}backlog_data.js`), import(`${T}pages.js`), import(`${T}backlog_pages.js`),
        import(`${T}new_item.js`), import(`${T}live.js`),
        import(`${T}ref_autolink.js`), import(`${T}alerts.js`), import(`${T}git_warnings.js`),
    ]);
    await data.loadBacklog();
    pages.useEventBus(eventBus);
    // The `tracker` page itself, the Tracker home, is the page's own
    // dashboards page over the tracker's records (see the caller).
    return {
        content: {
            ...backlogPages.createBacklogContent({ eventBus }),
            ...newItem.createNewItemContent({ eventBus }),
        },
        live,
        links,
        alerts,
        gitWarnings,
    };
}

/** Search + New Item in the top bar, left of the panel toggles.
 *
 *  There is NO "New Bug" button here any more. Two per-store buttons asked the
 *  user to choose a store before saying what they were filing, which is
 *  backwards — the store is a property of the thing. One "New item" dialog now
 *  covers both (see ticketdesk/new_item.js), and the full-page bug mask, which
 *  is still richer, is reached from the Bugs page's own New Bug button. */
function _installTicketActions(wm, trackerMode = false) {
    const barRight = document.querySelector('.global-top-bar .bar-right');
    if (!barRight || barRight.querySelector('.td-topbar-actions')) return;
    const wrap = document.createElement('div');
    wrap.className = 'td-topbar-actions';
    // On a PROJECT page the project field, centred in the bar, takes Search's
    // place; search is the field centred in the top bar (_installSearchBar), which
    // covers every store the page shows. Standalone TicketDesk has no project to name and
    // keeps its Search button.
    const isProject = (window.__BUGDESK_CONFIG__ || {}).store?.kind === 'project';
    wrap.innerHTML = `
        ${isProject ? '' : `
        <button class="ea-btn" data-td="search" title="Search">
            <span class="material-symbols-outlined">search</span> Search</button>`}
        <button class="ea-btn ea-btn--primary" data-td="item" title="New item">
            <span class="material-symbols-outlined">add</span> New Item</button>`;
    wrap.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-td]');
        if (!btn) return;
        // In the Tracker section of a project page, both buttons act on the
        // tracker: a new TICKET, a search over tickets.
        const copy = MERGED_TRACKER && activeTopNavKind(wm) === 'tracker'
            ? '../ticketdesk@t/' : '../ticketdesk/';
        if (btn.dataset.td === 'item') {
            // A tab, not a dialog: filing something means writing a description
            // and looking a parent up, which a modal makes hostile.
            const { openNewItem } = await import(`${copy}new_item.js`);
            openNewItem(wm);
            return;
        }
        // TRACKER MODE has no bug store and therefore no `ticket` kind — the
        // search page IS the bug mask in search mode. The shared item picker is
        // the right search there anyway: type any part of a reference or title,
        // filter by type, open it. It is transient by nature, so unlike the bug
        // search it does not need a tab of its own.
        if (trackerMode || copy.includes('@t')) {
            const [{ openItemPicker }, { itemLabel }, { KIND }] = await Promise.all([
                import(`${copy}item_picker.js`),
                import(`${copy}backlog_data.js`),
                import(`${copy}instance.js`),
            ]);
            const picked = await openItemPicker({ title: 'Find a ticket' });
            if (picked?.id) {
                wm.navigate(KIND.item,
                    { id: String(picked.id), label: itemLabel(picked) || `#${picked.id}` },
                    { dest: 'main', newTab: true });
            }
            return;
        }
        // Search always opens as a NEW TAB, never in place. openInPrimary swaps the primary tile's
        // page, so hitting Search would take over whatever you were reading - and searching is
        // something you do while looking at something else, so it has to arrive alongside it.
        // openInTabFromContext with an empty context appends a tab to the primary tile.
        wm.openInTabFromContext({}, 'ticket', { mode: 'search', label: 'Bug Search' });
    });
    const togglesGroup = barRight.querySelector('.panel-toggles');
    if (togglesGroup) barRight.insertBefore(wrap, togglesGroup);
    else barRight.insertBefore(wrap, barRight.firstChild);
}


/** The application menu: FlexDesk's menu bar drawn as a hamburger
 *  (`style: 'hamburger'`) at the top bar's left, before the brand, as in
 *  EcoSim and EcoAgent. Its own menu lists every Settings page at the top
 *  level (FlexDesk 0.23.0's `inline` menu) — Profile and Behaviour, then the
 *  project's pages, each opening Settings on that page — and "Change your
 *  name…"; Help flies out below them. The button has no tooltip: the ☰ says
 *  what it is. The dialogs are imported when picked, and are handed the bus
 *  through `window.__bugdesk` because the menu is built before the shell
 *  exists. */
export function installAppMenu() {
    const el = document.getElementById('bugdesk-menu-bar');
    if (!el) return null;
    const bus = () => window.__bugdesk?.eventBus;
    const lazy = (load, run) => () => load()
        .then(run)
        .catch((err) => console.error('[bugdesk] menu action failed', err));
    const openSettingsOn = (category) => lazy(() => import('../ticketdesk/settings_content.js'), (m) => m.openSettings(category));
    // The Settings pages, in the sidebar's order, a separator between its sections.
    const settingsItems = [];
    let section = null;
    for (const c of [...BUGDESK_SETTINGS_SLICE.categories].sort((a, b) => a.order - b.order)) {
        if (section !== null && c.section !== section) settingsItems.push({ separator: true });
        section = c.section;
        settingsItems.push({ id: `settings:${c.id}`, label: c.label });
    }
    const ACTIONS = {
        // A dialog, not the Settings page: opened in the primary tile from a
        // focused side tile, the page change happened somewhere the user was
        // not looking and read as "nothing happened".
        name: lazy(() => import('../ticketdesk/first_run.js'), (m) => m.openIdentityDialog({ eventBus: bus() })),
        // No "F1" hint: FlexDesk's keymap owns F1..F12 as "jump to the Nth page".
        'help-topics': () => HelpModal.open(),
        'help-shortcuts': () => HelpModal.open('keyboard-shortcuts'),
        'help-about': () => showAbout(),
        // Book effort (STORY-0088): a page, in a tab beside what is open.
        bookings: () => window.__bugdesk?.wm?.openInTabFromContext?.({}, 'bookings', { label: 'Book effort' }),
    };
    // Only where planning is on and this copy has the page (not the tracker's).
    const planningOn = !!(window.__BUGDESK_CONFIG__ || {}).planning && (window.__BUGDESK_CONFIG__ || {}).mode !== 'tracker';
    return createMenuBar(el, {
        label: 'Application menu',
        style: 'hamburger',
        tooltip: false,
        menus: [
            { id: 'app', label: appName(), inline: true, items: [
                ...(planningOn ? [{ id: 'bookings', label: 'Book effort…' }, { separator: true }] : []),
                ...settingsItems,
                { separator: true },
                { id: 'name', label: 'Change your name…' },
            ] },
            { id: 'help', label: 'Help', items: [
                { id: 'help-topics', label: 'Help Topics' },
                { id: 'help-shortcuts', label: 'Keyboard shortcuts' },
                { separator: true },
                { id: 'help-about', label: `About ${appName()}` },
            ] },
        ],
        onAction: (id) => (id.startsWith('settings:') ? openSettingsOn(id.slice(9))() : ACTIONS[id]?.()),
    });
}

/** Hamburger button in a tile's bottom tab bar opens this menu — a
 *  compact list of the OPEN TABS in that leaf, anchored to the button, so
 *  the user can pick / switch to a tab when the strip overflows. Selecting
 *  an entry activates that tab on the originating leaf (leaf-id captured at
 *  click time, so a focus change between click and pick doesn't reroute
 *  the switch). */
function _tileTabMenu(wm, leafId, x, y) {
    const tree = wm.desktops.active().tree;
    const leaf = tree.get(leafId);
    if (!leaf || leaf.kind !== 'leaf') return;
    const tabs = Array.isArray(leaf.tabs) ? leaf.tabs : [];
    if (tabs.length === 0) return;
    const activeIdx = Math.max(0, Math.min(tabs.length - 1, leaf.activeTabIdx || 0));
    // FlexDesk's standard context menu, listing the tile's tabs. This used to
    // call FlexDesk's openTileTabMenu with a tab list, but that function is an
    // "open a record in a new tab" picker that needs an entity catalogue; given
    // tabs it logged an error and drew nothing, so the ☰ did nothing at all.
    const items = tabs.map((t, i) => ({
        label: t.title || taxonomy.meta(t.kind)?.label || t.kind,
        icon: i === activeIdx ? 'check' : (taxonomy.meta(t.kind)?.icon || 'tab'),
        action: `tab:${i}`,
    }));
    items.push({ separator: true });
    items.push({ label: 'Close other tabs', icon: 'tab_close', action: 'close-others',
                 disabled: tabs.length < 2 });
    showContextMenu(x, y, items, (action) => {
        if (action.startsWith('tab:')) {
            wm._leafTabAction(leafId, 'switch', { idx: Number(action.slice(4)) });
        } else if (action === 'close-others') {
            wm._leafTabAction(leafId, 'close-others', { idx: activeIdx });
        }
    });
}

/** Open a context menu over a tile leaf with structural actions. */

function _tileContextMenu(wm, leafId, x, y) {
    const tree = wm.desktops.active().tree;
    const leaf = tree.get(leafId);
    if (!leaf) return;
    const isPanel = String(leaf.content?.kind || '').startsWith('panel:');
    tree.focus(leafId);
    wm.renderer._updateFocusClasses();

    const items = [
        { label: 'Split horizontally', icon: 'splitscreen_vertical_add', action: 'split-h' },
        { label: 'Split vertically',   icon: 'splitscreen_add',          action: 'split-v' },
        { separator: true },
        { label: 'Open in new tab',    icon: 'tab',
          action: 'open-tab',    disabled: isPanel || !leaf.content },
        { label: 'Open in new window', icon: 'open_in_full',
          action: 'open-window', disabled: isPanel || !leaf.content },
        { label: 'Float this tab as a window', icon: 'open_in_new',
          action: 'promote', disabled: isPanel || !leaf.content },
    ];
    if (wm.desktops.desktops.length > 1 && !isPanel) {
        for (const [i, d] of wm.desktops.desktops.entries()) {
            if (i === wm.desktops.activeIdx) continue;
            items.push({ label: `Move to desktop ${d.label}`, icon: 'sweep',
                         action: `move:${i}` });
        }
    }
    items.push({ separator: true });
    items.push({ label: 'Close tile', icon: 'close', action: 'close',
                 danger: true, disabled: isPanel });

    showContextMenu(x, y, items, (action) => {
        if (action === 'split-h') wm.split('h');
        else if (action === 'split-v') wm.split('v');
        else if (action === 'open-tab') {
            const c = leaf.content;
            if (c) wm.openInTabFromContext({ leafId }, c.kind, c.props || {});
        }
        else if (action === 'open-window') {
            const c = leaf.content;
            if (c) wm.navigate(c.kind, c.props || {}, { target: 'window' });
        }
        else if (action === 'promote') wm.toggleManagedFocused();
        else if (action === 'close')   wm.closeFocused();
        else if (action?.startsWith?.('move:')) {
            wm.moveFocusedToDesktop(Number(action.slice(5)));
        }
    });
}

function _rewirePanelToggles(wm) {
    const map = {
        'toggle-left-panel': 'left',
        'toggle-right-panel': 'right',
        'toggle-bottom-panel': 'bottom',
    };
    for (const [id, which] of Object.entries(map)) {
        const btn = document.getElementById(id);
        if (!btn) continue;
        const fresh = btn.cloneNode(true);
        // cloneNode copies any legacy state the shell/FSM left on the button
        // (.active/.pinned/.disabled, the disabled attr, aria-pressed). Strip
        // it so the WM is the sole, clean source of truth — _syncPanelToggle-
        // Buttons manages only .panel-toggle-btn--on from here on.
        fresh.classList.remove('active', 'pinned', 'disabled');
        fresh.disabled = false;
        fresh.removeAttribute('aria-disabled');
        fresh.removeAttribute('aria-pressed');
        btn.replaceWith(fresh);
        fresh.addEventListener('click', () => wm.togglePanel(which));
    }
}

function _syncPanelToggleButtons(wm) {
    const map = {
        'toggle-left-panel': 'left',
        'toggle-right-panel': 'right',
        'toggle-bottom-panel': 'bottom',
    };
    for (const [id, which] of Object.entries(map)) {
        const btn = document.getElementById(id);
        if (!btn) continue;
        btn.classList.toggle('panel-toggle-btn--on', wm.isPanelOpen(which));
    }
}

/**
 * Collapse low-priority top-bar chrome when the window is too narrow for
 * everything to fit. The top bar is `justify-content: space-between` with an
 * empty center, so the content fits iff (left section + center + right section)
 * width ≤ the bar's width. When it doesn't, drop items in priority order:
 *   1. the brand (.ecoagent-brand) — purely decorative
 * Driven by a ResizeObserver on the bar so it reacts live to window resizing.
 */
function _installTopBarResponsive() {
    const topBar = document.querySelector('.global-top-bar');
    if (!topBar) return;
    const barLeft = topBar.querySelector('.bar-left');
    const barCenter = topBar.querySelector('.bar-center');
    const barRight = topBar.querySelector('.bar-right');
    if (!barLeft || !barRight) return;

    // Re-query the collapsible target on each pass; the brand lives in the shell markup.
    const overflows = () => {
        const need = barLeft.scrollWidth
            + (barCenter ? barCenter.scrollWidth : 0)
            + barRight.scrollWidth;
        return need > topBar.clientWidth + 1; // 1px slack for sub-pixel rounding
    };

    const apply = () => {
        const brand = topBar.querySelector('.ecoagent-brand');
        // Reveal it first so the measurement reflects the full natural width,
        // then hide it if the bar still does not fit. Reading scrollWidth
        // after each style change forces a synchronous reflow, so the next
        // measurement already accounts for the item we just hid.
        if (brand) brand.style.display = '';
        if (!overflows()) return;
        if (brand) brand.style.display = 'none';
    };

    apply();
    // Fonts (Material Symbols) can load after first paint and change widths.
    if (document.fonts?.ready) document.fonts.ready.then(apply).catch(() => {});
    try {
        new ResizeObserver(apply).observe(topBar);
    } catch (_) {
        window.addEventListener('resize', apply);
    }
}

/**
 * Who you are, in the bottom bar, always visible.
 *
 * The name already lived in Settings › General › Authorship, but nothing on
 * screen said which of several people BugDesk currently thinks you are — and in
 * a repo two people share, that is the one piece of state you most need to be
 * able to check at a glance before you comment as somebody else. Clicking it
 * opens the setting that changes it.
 */
function _installUserChip(wm, eventBus) {
    const host = document.querySelector('#global-bottom-bar .bar-left')
              ?? document.querySelector('.global-bottom-bar .bar-left')
              ?? document.querySelector('#global-bottom-bar .bar-right')
              ?? document.querySelector('.global-bottom-bar');
    if (!host || host.querySelector('#twm-user-chip')) return;

    const btn = document.createElement('button');
    btn.id = 'twm-user-chip';
    btn.className = 'twm-user-chip has-tooltip';
    btn.type = 'button';
    btn.dataset.tooltipPlacement = 'top';

    // Painted from the LIVE config rather than from a value captured at boot.
    // This chip is the one thing on screen that always claims to say who you
    // are, so it is the first place a name change has to show up — and it used
    // to be the last, because it read a snapshot nobody refreshed. Changing
    // your name left the corner saying the old one, which is what "does not
    // take effect" looked like.
    const paint = () => {
        const name = (window.__BUGDESK_CONFIG__ || {}).humanAuthor || 'reviewer';
        btn.dataset.tooltip = `Signed in as ${name} — click to change who you are`;
        btn.setAttribute('aria-label', `Signed in as ${name}. Change your name.`);
        btn.innerHTML = `<span class="material-symbols-outlined">person</span><span>${
            String(name).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
        }</span>`;
    };
    paint();

    btn.addEventListener('click', () => {
        import('../ticketdesk/first_run.js')
            .then((m) => m.openIdentityDialog({ eventBus: eventBus ?? window.__bugdesk?.eventBus }))
            .catch((err) => console.error('[bugdesk] identity dialog failed', err));
    });
    // Emitted by first_run.js's applyIdentity, whichever surface made the change
    // — the dialog, or the Settings row's write-through.
    eventBus?.on?.('bugdesk:identity-changed', paint);
    host.insertBefore(btn, host.firstChild);
}

function _installDesktopBar(wm) {
    const host = document.querySelector('#global-bottom-bar .bar-right')
              ?? document.querySelector('.global-bottom-bar .bar-right')
              ?? document.querySelector('.global-bottom-bar');
    if (!host) return;
    let el = document.getElementById('twm-desktops');
    if (!el) {
        el = document.createElement('div');
        el.id = 'twm-desktops';
        el.className = 'twm-desktops';
        host.appendChild(el);
    }
    el.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-desktop]');
        if (!btn) return;
        const v = btn.dataset.desktop;
        if (v === '+') { wm.addDesktop(); _syncDesktopBar(wm); return; }
        wm.switchDesktop(Number(v));
    });
    // Double-click a desktop chip → inline rename. Faster than the
    // context menu's Rename… for the common case of "I just want to
    // call this 'analytics' instead of '3'". Persists via wm._persist
    // → bridge workspace_state_write so the new label survives restart.
    el.addEventListener('dblclick', async (e) => {
        const btn = e.target.closest('[data-desktop]');
        if (!btn || btn.dataset.desktop === '+') return;
        e.preventDefault();
        const idx = Number(btn.dataset.desktop);
        const d = wm.desktops.desktops[idx];
        if (!d) return;
        const result = await openForm({
            title: 'Rename desktop',
            fields: [{ name: 'label', label: 'Name', type: 'text', required: true,
                       hint: 'Up to 24 characters. Shown in the bottom-bar chip and the Alt+N tooltip.' }],
            defaults: { label: d.label },
            submitLabel: 'Rename',
        });
        if (!result || !result.label) return;
        d.label = String(result.label).slice(0, 24);
        _syncDesktopBar(wm);
        wm._persist();
    });
    el.addEventListener('contextmenu', (e) => {
        const btn = e.target.closest('[data-desktop]');
        if (!btn || btn.dataset.desktop === '+') return;
        e.preventDefault();
        const idx = Number(btn.dataset.desktop);
        const m = wm.desktops;
        const d = m.desktops[idx];
        const canDelete = m.desktops.length > 1;
        showContextMenu(e.clientX, e.clientY, [
            { label: `Switch to ${d.label}`, icon: 'desktop_windows',
              action: 'switch', disabled: idx === m.activeIdx },
            { label: 'Rename…',      icon: 'edit', action: 'rename' },
            { separator: true },
            { label: 'New desktop',  icon: 'add',  action: 'add' },
            { label: 'Delete desktop', icon: 'delete', action: 'delete',
              danger: true, disabled: !canDelete },
        ], async (action) => {
            if (action === 'switch') wm.switchDesktop(idx);
            else if (action === 'rename') {
                const result = await openForm({
                    title: 'Rename desktop',
                    fields: [{ name: 'label', label: 'Name', type: 'text', required: true }],
                    defaults: { label: d.label },
                    submitLabel: 'Rename',
                });
                if (!result || !result.label) return;
                d.label = String(result.label).slice(0, 24);
                _syncDesktopBar(wm);
                wm._persist();
            }
            else if (action === 'add')    { wm.addDesktop(); _syncDesktopBar(wm); }
            else if (action === 'delete') { wm.removeDesktop(idx); _syncDesktopBar(wm); }
        });
    });
}

function _syncDesktopBar(wm) {
    const el = document.getElementById('twm-desktops');
    if (!el) return;
    const m = wm.desktops;
    el.innerHTML =
        m.desktops.map((d, i) => `
            <button class="twm-desk__btn${i === m.activeIdx ? ' twm-desk__btn--on' : ''}"
                    data-desktop="${i}"
                    title="Desktop ${d.label} (Alt+${i + 1}) · right-click to delete">
                ${d.label}
            </button>`).join('')
        + `<button class="twm-desk__btn twm-desk__btn--add"
                  data-desktop="+" title="Add desktop">+</button>`;
}
