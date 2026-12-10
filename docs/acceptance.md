# Acceptance checklist

- [x] Greenfield toolchain has a clean audit and quality baseline.
- [x] Owner-scoped validated deck persistence supports create/read/update/archive/delete and restart reads.
- [ ] Warmly catalog connectivity: blocked pending the authoritative repository or documented API and credentials.
- [x] Owner-scoped card discovery enforces deck/context/depth/time/topic filters with deterministic cursor pagination.
- [x] Persisted draws retain immutable snapshots, avoid the last 10 cards, explain exhaustion fallback, and support explicit skip transitions.
- [x] Favorites use explicit set/unset writes with operation-scoped idempotency receipts and survive database restart.
- [x] Owner-scoped conversation sessions support validated lifecycle writes, deterministic filtered pagination, reusable current draws, immutable used-card snapshots, completion, sensitive reflection handling, cascades, retry-safe additions, and restart persistence.
- [x] Confirmed saved memories support owner-scoped lifecycle writes, deterministic session/subject filtering, renewed confirmation for sensitive edits, cascade cleanup, operation-scoped retry receipts, concurrent replay, and restart persistence.
- [x] Local invitation schedules support owner-scoped lifecycle writes, deterministic pagination, quiet hours, DST-safe unique occurrences, persisted restart catch-up, concurrent-worker deduplication, and a local inbox without implicit sessions or participant contact.
- [x] Owner-scoped JSON and CSV exports create private local artifacts with stable relationships; exact-confirmation full deletion is transactional, retry-safe, restart-safe, and preserves read-only catalog records.
- [ ] Reminders.
- [x] Official-SDK stdio MCP transport exposes the implemented local domain surface with explicit schemas, annotations, structured envelopes, local owner identity, and representative discovery/read/write/error/destructive parity tests.
- [x] Loopback-only companion UI supports deck/card browsing and creation, filters, draw/skip/favorites, session history, confirmed private memories, invitation schedules/inbox, private exports, and exact-confirmation full deletion.
- [x] Real Chromium acceptance covers validation, persisted workflows, private-reflection exclusion, invitation evaluation, export/deletion, and restart behavior.

Quality evidence is recorded in each pull request. A fixture will not be presented as proof of Warmly connectivity.
