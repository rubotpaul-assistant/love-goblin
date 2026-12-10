# MCP interface

Love Goblin exposes its local domain services through the official Model Context
Protocol TypeScript SDK over stdio. Build the project and start the server with:

```sh
npm run build
LOVE_GOBLIN_OWNER_ID=local-owner npm run mcp
```

Configuration is local-only. `LOVE_GOBLIN_DATABASE` defaults to
`love-goblin.sqlite`, `LOVE_GOBLIN_OWNER_ID` defaults to `local-owner`, and
`LOVE_GOBLIN_EXPORT_DIRECTORY` defaults to `love-goblin-exports`. Owner identity
is never accepted as a tool argument.

## Results and errors

Every tool returns the same structured envelope. Success is
`{"ok":true,"data":...}`. Domain failures are
`{"ok":false,"error":{"code":"CODE","message":"...","field":null}}` and
set the MCP error flag. List results contain `items` and `next_cursor`; omit
`cursor` on the first request and pass a non-null `next_cursor` unchanged to get
the next page. Unless shown below, optional arguments default to absent and
`limit` defaults to the domain service's bounded default.

Common errors include `VALIDATION_ERROR`, `NOT_FOUND`, `CONFLICT`, and
`NO_MATCH`. Requests for the authoritative Warmly catalog return
`INTEGRATION_UNAVAILABLE` until an authoritative contract and credentials are
configured. The server does not substitute a fabricated upstream catalog.

All examples below are valid tool arguments. IDs and cursors are illustrative.

## Deck and card tools

| Tool | Arguments, defaults, and example | Result |
| --- | --- | --- |
| `love_list_decks` | Local custom decks: `{}`. Paginate: `{"catalog_origin":"custom","limit":20,"cursor":"..."}`. `catalog_origin` defaults to `custom`; requesting `warmly` currently fails explicitly. | A page of deck records. |
| `love_create_deck` | `{"name":"Reconnect","description":"Questions for quiet evenings","catalog_origin":"custom","access_scope":"private"}`. Description may be null. | The created custom deck. |
| `love_update_deck` | `{"id":"deck-id","patch":{"name":"Reconnect gently","access_scope":"shared"}}`. Patch fields are optional but the patch must change something. | The updated deck. |
| `love_archive_deck` | `{"id":"deck-id"}`. | The archived deck. |
| `love_delete_deck` | `{"id":"deck-id"}`. Destructive; also deletes owned custom cards and dependent local data. | A deletion receipt. |
| `love_list_cards` | `{}` or `{"deck_id":"deck-id","relationship_context":"partners","depth":"light","max_estimated_minutes":20,"include_topics":["joy"],"exclude_topics":["work"],"limit":20,"cursor":"..."}`. Filters are optional and conjunctive; topic arrays default to empty. | A deterministic page of cards. |
| `love_get_card` | `{"id":"card-id"}`. | One locally available card. |
| `love_create_card` | `{"deck_id":"deck-id","question":"What made you smile today?","depth":"light","topics":["joy"],"relationship_contexts":["partners"],"estimated_minutes":5,"origin":"custom"}`. | The created custom card. |
| `love_update_card` | `{"id":"card-id","patch":{"question":"What surprised you today?","topics":["surprise"]}}`. | The updated card. |
| `love_archive_card` | `{"id":"card-id"}`. | The archived card; historical snapshots remain unchanged. |
| `love_delete_card` | `{"id":"card-id"}`. Destructive. | A deletion receipt. |
| `love_draw_card` | `{"deck_id":"deck-id","include_topics":["joy"],"exclude_topics":[],"idempotency_key":"draw-1"}`. Card filters are optional; topic arrays default to empty and `idempotency_key` is required. | The persisted draw or an exhaustion explanation. |
| `love_skip_card` | `{"draw_id":"draw-id","idempotency_key":"skip-1"}`. | The skipped draw. |
| `love_favorite_card` | `{"card_id":"card-id","favorite":true,"idempotency_key":"favorite-1"}`. | The resulting favorite state. |
| `love_list_favorites` | `{}`. | All current favorites; `next_cursor` is null. |

## Session tools

| Tool | Arguments, defaults, and example | Result |
| --- | --- | --- |
| `love_create_session` | `{"effective_at":"2026-12-10T18:00:00Z","timezone":"America/Los_Angeles","participant_labels":["Partner"],"private_reflection":"Keep this local"}`. Labels default to empty and reflection defaults to null. | The new active session. |
| `love_list_sessions` | `{}` or `{"status":"active","limit":20,"cursor":"..."}`. Status is optional. | A page of owner-scoped sessions. |
| `love_get_session` | `{"id":"session-id"}`. | The private session record. |
| `love_update_session` | `{"id":"session-id","patch":{"private_reflection":"A revised private note","participant_labels":["Partner","Me"]}}`. | The updated active session. |
| `love_complete_session` | `{"id":"session-id"}`. | The completed session. |
| `love_delete_session` | `{"id":"session-id"}`. Destructive; cascades through session-owned private data. | A deletion receipt. |
| `love_draw_session_card` | `{"session_id":"session-id","deck_id":"deck-id","idempotency_key":"session-draw-1"}`. Card filters are optional. | The existing unhandled draw or a new persisted draw. |
| `love_skip_session_card` | `{"session_id":"session-id","draw_id":"draw-id","idempotency_key":"session-skip-1"}`. | The skipped session draw. |
| `love_add_session_card` | By draw: `{"session_id":"session-id","draw_id":"draw-id","idempotency_key":"session-card-1"}`; by card: `{"session_id":"session-id","card_id":"card-id","idempotency_key":"session-card-2"}`. Supply exactly one source ID. | The immutable session-card snapshot. |
| `love_list_session_cards` | `{"session_id":"session-id"}`. | All immutable snapshots; `next_cursor` is null. |
| `love_get_shared_session_materials` | `{"id":"session-id"}`. | A share-safe projection that excludes owner identity and private reflection. |

## Saved-memory tools

| Tool | Arguments, defaults, and example | Result |
| --- | --- | --- |
| `love_save_memory` | `{"subject_label":"anniversary","content":"We prefer a quiet morning walk.","sensitivity":"private","confirmed":true,"session_id":"session-id","idempotency_key":"memory-1"}`. Nullable labels, `session_id`, and `consent_note` default to null; confirmation must be explicit. | The saved private memory. |
| `love_list_memories` | `{}` or `{"subject_label":"anniversary","session_id":"session-id","limit":20,"cursor":"..."}`. Filters are optional. | A page of private memories. |
| `love_get_memory` | `{"id":"memory-id"}`. | One private memory. |
| `love_update_memory` | `{"id":"memory-id","patch":{"content":"We prefer an early walk.","confirmed":true,"idempotency_key":"memory-update-1"}}`. Sensitive changes require renewed confirmation. | The updated memory. |
| `love_delete_memory` | `{"id":"memory-id","idempotency_key":"memory-delete-1"}`. Destructive. | A content-free deletion receipt. |

## Invitation tools

| Tool | Arguments, defaults, and example | Result |
| --- | --- | --- |
| `love_create_invitation_schedule` | `{"local_time":"18:30","timezone":"America/Los_Angeles","days_of_week":[5],"quiet_hours":{"start":"22:00","end":"07:00"},"enabled":true,"idempotency_key":"schedule-1"}`. `enabled` defaults to true; quiet hours default to null and may cross midnight. | The persisted schedule. |
| `love_list_invitation_schedules` | `{}` or `{"enabled":true,"limit":20,"cursor":"..."}`. | A page of schedules. |
| `love_get_invitation_schedule` | `{"id":"schedule-id"}`. | One schedule. |
| `love_update_invitation_schedule` | `{"id":"schedule-id","patch":{"enabled":false,"idempotency_key":"schedule-update-1"}}`. | The updated, paused, or resumed schedule. |
| `love_delete_invitation_schedule` | `{"id":"schedule-id","idempotency_key":"schedule-delete-1"}`. Destructive. | A deletion receipt; existing inbox history remains. |
| `love_evaluate_invitation_schedules` | `{}` evaluates through the current time; `{"through":"2026-12-11T18:00:00Z"}` supplies an explicit inclusive boundary. | Newly persisted eligible invitations. Repeated evaluation is deduplicated. |
| `love_list_invitations` | `{}` or `{"limit":20,"cursor":"..."}`. | A page of persisted local invitations. |

## Data portability tools

| Tool | Arguments, defaults, and example | Result |
| --- | --- | --- |
| `love_export_data` | `{"format":"json"}` or `{"format":"csv"}`. | A local private artifact reference and export metadata. JSON is one file; CSV is one file per entity. |
| `love_delete_all_data` | `{"confirmation":"DELETE_ALL_USER_DATA","idempotency_key":"delete-all-1"}`. Destructive; the confirmation must match exactly. | A durable, content-free deletion receipt. |

Exports remain on the local filesystem until their controller removes them.
Full deletion covers mutable owner data in the active SQLite database, not
existing exports, filesystem snapshots, or external backups. See the
[README](../README.md#local-data-exports-and-deletion) for storage limitations.
