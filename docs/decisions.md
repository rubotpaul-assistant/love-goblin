# Decisions

- Use the required greenfield stack because no Warmly repository or documented API is available.
- Store private records in owner-scoped SQLite tables. The initial local owner is an application-controlled constant; tool arguments never authorize an owner.
- Treat `warmly` catalog records as read-only. Local creation is restricted to `custom` records.
- Store timestamps as UTC ISO 8601 strings and inject clocks and ID generators for deterministic tests.
- SQLite files are not claimed to be encrypted. Application data will default to a configurable local data directory when runtime wiring is added.
- Order card lists by creation timestamp and opaque ID so pagination is deterministic. Treat every selected filter as a hard constraint; absent metadata never satisfies a requested value.
- Persist card snapshots at draw time. Prefer cards outside the owner's last ten draws and, only when that set is exhausted, select the least recently drawn eligible card without relaxing filters.
- Model favorites as explicit set/unset state, not toggles. Scope idempotency receipts by owner and operation so one caller key can safely identify different kinds of writes.
- Keep conversation-session reflection on the private owner-scoped session record and omit it, together with owner identity, from shared-material projections.
- Associate draws with one session and reuse its current `drawn` record until it is explicitly skipped or used. Snapshot a card again when it is added so later edits or archival cannot rewrite session history.
- Delete session-owned draws and card links with the session while retaining independent decks and cards. Complete sessions with a one-way state transition and do not infer answers, memories, or Warmly behavior.
- Create saved memories only after explicit confirmation and require renewed confirmation when content, supplier, or sensitivity changes. Starting or completing a session never creates a memory implicitly.
- Keep saved memories owner-scoped, optionally link them to an owned session, and cascade only session-linked memories when that session is deleted. Purge receipts containing deleted private content while retaining a content-free delete receipt for safe retry replay.
- Keep invitation schedules and their inbox local and owner-scoped; they never contact participants or create sessions. Identify occurrences by schedule, local calendar date, and scheduled local time so repeated DST times emit once, nonexistent local times emit never, and quiet hours remain half-open local intervals.
- Persist each owner's last invitation-worker evaluation. On restart, consider only the prior 24 hours and emit at most the newest eligible missed occurrence per enabled schedule; enabling begins at its recorded enable time and pausing preserves invitation history.
