# Recycle bin

Collects archived conversations into one panel: title, workspace, log size and time, with **Restore** and **Delete for good**.

## Usage

1. A trash icon appears in the sidebar foot (labeled "Recycle bin" when the sidebar is wide, icon-only when narrow). Click it to open the recycle bin.
2. The panel lists every archived conversation (archive order, newest first). Each row shows the title, workspace, log size, event count and creation time. Conversations that were deleted for good but still linger in memory (tombstones) are not listed. Select rows for batch actions:
   - **Restore selected**: unarchives the sessions so they return to their original workspace (same as DSH's own unarchive); tombstone entries without a log are refused (`log-missing`).
   - **Delete selected**: after confirmation, removes the session logs permanently.
   - **Empty recycle bin**: deletes every archived conversation.
   Each row also has its own Restore and Delete buttons.
3. A conversation row's More menu gains **Delete for good…** once the conversation is archived. Clicking it opens the recycle bin with that row highlighted (it does not scroll to it automatically).
4. **Batch archive**: the second footer button opens a panel listing every *unarchived* conversation grouped by workspace (subagent and blank sessions excluded), with search, select-all and per-group selection. **Archive selected** archives them in one request. If some are running, the Host refuses those and the panel asks "stop and archive"; confirming retries with `stopActivity`. An unarchived conversation's More menu also offers **Batch archive…**, which opens the panel with that conversation preselected.

## Restore vs. delete

| Action | Archive set | Workspace membership | On-disk log | Reversible |
| --- | --- | --- | --- | --- |
| Archive (built in) | added | kept | kept | yes |
| Restore | removed | kept | kept | yes |
| Delete for good (not in memory) | removed | detached | removed | **no** |
| Delete for good (still in memory) | **kept (tombstone)** | detached | removed | **no** |

Deletion order: remove the session log directory first, then detach the session from every workspace, then unarchive it unless it is still live in memory. If removing the log fails it is retried once; otherwise membership and archive flag stay untouched and the operation can be retried safely.

**In-memory sessions (tombstones)**: DSH's session list is persisted sessions ∪ live sessions. A session that was opened or restored stays live in the Host process (`ctx.sessions` / `ctx.agents`) even after archive, and DSH exposes no public API for a plugin to evict it. So when the purged session is still live, the plugin deletes its log and detaches its workspace membership but keeps the archive flag:
- it disappears from the default (hide-archived) view instead of falling into "Ungrouped", and is not listed in the recycle bin;
- switching to "All conversations (show archived)" may show a grey, unopenable archived row; native Unarchive on it is refused (the native UI keeps the row archived without a visible message, only a console warning) instead of returning it to "Ungrouped";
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
`health` reports `archivedCount` including tombstones and unreadable entries, `tombstones` only for entries whose `stat` resolved undefined, and `sample` from the first archived snapshot that has a log. An empty `ids` array yields HTTP 400; internal failures yield HTTP 500 with `ok: false`. `results[].error` may also be `files: …`, `not-materialized` (no on-disk log yet), or `stat: …` (snapshot read failed; nothing was changed); a `stat()` exception is never treated as "log deleted": list/health skip the entry, purge/restore fail for a retry, and startup reconcile leaves it alone.

## Safety boundaries

- Only ids currently in the Host archive set can be deleted; unarchived ids are rejected.
- In-memory Session/Agent objects are no longer a reason to refuse deletion (archive admission already guarantees an archived session has no running work, and keeping the in-memory store would make opened archived sessions undeletable); they only decide whether the archive flag is kept as a tombstone.
- Before removing files, the directory must come from `sessionPersistence`'s reported session location and its name must equal the session id (or DSH's `~XXXX` encoding); otherwise the request is refused.
- The routes are exact Fetch routes on the Harness Connection `/api` channel, so they inherit its browser/desktop peer authentication and Host/Origin trust checks; only this Harness's owner Peer reaches them; the business layer additionally checks the archive set and the directory.
- When anything is deleted the page reloads once so the sidebar, session catalog and search index converge (DSH emits no session-removal event; a reload is the reliable convergence).
- A `workspace/session-unarchiving` listener refuses to unarchive tombstoned (log-less) entries; archived sessions that still have a log are unaffected. The native UI shows no message for the refusal (console warning only); the row simply stays archived.

## Known limits

- Orphaned attachments in the attachment store and stale projection-cache rows are not cleaned (they have separate lifecycles).
- Restoring does not restore the session's pin (same as DSH's own unarchive), so "original position" only means the original workspace, not the pinned ordering.
- Opening the panel from a conversation row does not scroll to that conversation; scroll manually to see the highlighted row.
- The event-count label follows the interface language; the number comes from the persisted session snapshot and may lag slightly.
- Web client only; the Desktop Electron window uses the same Web client.
- Deletion is a local filesystem operation; other running Harness processes do not observe it until they restart.
- A deleted conversation that is still live in this DSH run remains visible as a grey archived row under "All conversations (show archived)" or "Archived only" (inside the "Ungrouped" group) and refuses native Unarchive (no visible message; the row stays archived); it disappears completely after a DSH restart. The recycle bin no longer shows "Log missing" rows.
- A `stat()` exception is not treated as a deleted log: the recycle bin/health skip that entry, purge and restore report `stat: …` for a retry, and the startup reconcile does not touch it. `health.archivedCount` includes tombstones and unreadable entries; `health.tombstones` counts only entries whose `stat` resolved undefined.

## Uninstall

Disabling or removing the bundle disposes the routes, the footer button, the panel and the menu row with the plugin context. It does not delete session logs or workspace data. Tombstone ids already in the archive set are cleaned by the startup reconcile the next time the plugin is enabled (while disabled they are just invisible archived ids).