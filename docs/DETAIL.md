# Recycle bin

Collects archived conversations into one panel: title, workspace, log size and time, with **Restore** and **Delete for good**.

## Usage

1. A trash icon appears in the sidebar foot (labeled "Recycle bin" when the sidebar is wide, icon-only when narrow). Click it to open the recycle bin.
2. The panel lists every archived conversation (archive order, newest first). Each row shows the title, workspace, log size, event count and creation time; rows whose log is missing carry a "Log missing" badge. Select rows for batch actions:
   - **Restore selected**: unarchives the sessions so they return to their original workspace (same as DSH's own unarchive).
   - **Delete selected**: after confirmation, removes the session logs permanently.
   - **Empty recycle bin**: deletes every archived conversation.
   Each row also has its own Restore and Delete buttons; rows with a missing log keep only Delete.
3. A conversation row's More menu gains **Delete for good…** once the conversation is archived. Clicking it opens the recycle bin with that row highlighted (it does not scroll to it automatically).
4. **Batch archive**: the second footer button opens a panel listing every *unarchived* conversation grouped by workspace (subagent and blank sessions excluded), with search, select-all and per-group selection. **Archive selected** archives them in one request. If some are running, the Host refuses those and the panel asks "stop and archive"; confirming retries with `stopActivity`. An unarchived conversation's More menu also offers **Batch archive…**, which opens the panel with that conversation preselected.

## Restore vs. delete

| Action | Archive set | Workspace membership | On-disk log | Reversible |
| --- | --- | --- | --- | --- |
| Archive (built in) | added | kept | kept | yes |
| Restore | removed | kept | kept | yes |
| Delete for good | removed | detached | removed | **no** |

Deletion order: remove the session log directory first, then detach the session from its workspace, then unarchive it (or tombstone it).

**In-memory sessions (tombstones)**: DSH's session list is persisted sessions ∪ live sessions. A session that was opened or restored stays live in the Host process (`ctx.sessions` / `ctx.agents`) even after archive, and DSH exposes no public API for a plugin to evict it. So when the purged session is still live, the plugin deletes its log and detaches its workspace membership but keeps the archive flag:
- it disappears from the default (hide-archived) view instead of falling into "Ungrouped";
- switching to "All conversations (show archived)" may show a grey, unopenable archived row;
- after a DSH restart the in-memory session is gone and the startup reconcile removes the tombstone id;
- orphans left by older versions are re-archived (hidden) automatically on plugin activation.

## Routes

The panels talk to seven JSON routes registered on the Harness Connection `/api` exact Fetch channel:

`/api/recycle-bin.list`, `/api/recycle-bin.sessions` and `/api/recycle-bin.health` (GET),
`/api/recycle-bin.restore`, `/api/recycle-bin.archive`, `/api/recycle-bin.purge` and
`/api/recycle-bin.empty` (POST, body `{ ids: [...] }`; `empty` needs no body).
The list route returns `{ ok, items, count, totalBytes }`; the unarchived list returns
`{ ok, items, count }`; restore returns `{ ok, results, restored }`; batch archive returns
`{ ok, results, archived, activeIds }` (`activeIds` were refused for running work and can be
retried with `stopActivity: true`); purge returns `{ ok, results, purged, tombstones, reload }`; entries may carry `tombstone: true` and `warnings`, and `restore` answers `log-missing` for a tombstone without a log. An empty
`ids` array yields HTTP 400; internal failures yield HTTP 500 with `ok: false`.

## Safety boundaries

- Only ids currently in the Host archive set can be deleted; unarchived ids are rejected.
- Deletion no longer checks in-memory Session/Agent objects for liveness: archive admission already guarantees an archived session has no running work, while the in-memory store keeps sessions that were merely opened, which would block such a session from ever being deleted.
- Before removing files, the directory must come from `sessionPersistence`'s reported session location and its name must equal the session id; otherwise the request is refused.
- The routes are exact Fetch routes on the Harness Connection `/api` channel, so they inherit its browser/desktop peer authentication and Host/Origin trust checks; only this Harness's owner Peer reaches them.
- After a deletion the page reloads once so the sidebar, session catalog and search index converge (DSH emits no session-removal event; a reload is the reliable convergence).

## Known limits

- Orphaned attachments in the attachment store and stale projection-cache rows are not cleaned (they have separate lifecycles).
- Restoring does not restore the session's pin (same as DSH's own unarchive), so "original position" only means the original workspace, not the pinned ordering.
- Opening the panel from a conversation row does not scroll to that conversation; scroll manually to see the highlighted row.
- The event-count label follows the interface language; the number comes from the persisted session snapshot and may lag slightly.
- Web client only; the Desktop Electron window uses the same Web client.
- Deletion is a local filesystem operation; other running Harness processes do not observe it until they restart.

## Uninstall

Disabling or removing the bundle disposes the routes, the footer button, the panel and the menu row with the plugin context. No conversation data is touched.