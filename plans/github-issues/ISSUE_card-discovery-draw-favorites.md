## Problem

Love Goblin can persist custom decks and cards, but users cannot yet browse
cards with the required filters, draw or skip cards, or manage favorites.
These domain workflows must be shared by later HTTP, MCP, and UI adapters and
must remain independent of the unavailable Warmly integration.

## Outcome

Add owner-scoped card discovery, persisted draw history, explicit skip
transitions, and set/unset favorites for locally stored accessible cards.

## In scope

- Deterministic cursor pagination for deck and card lists, with a default limit
  of 50 and maximum of 100.
- Card filters for deck, relationship context, depth, maximum estimated
  minutes, all included topics, and any excluded topic.
- Draw only active cards from accessible, non-archived decks.
- Prefer eligible cards absent from the owner's last 10 draws; when exhausted,
  choose the least recently drawn eligible card and return an explanation.
- Persist immutable draw snapshots and `drawn`/`skipped` status.
- Explicit set/unset favorites with a unique owner/card constraint.
- Caller-provided idempotency keys for state-changing operations, including
  replay and conflicting-payload behavior.
- Injectable randomness and clock sources for deterministic tests.
- Restart/persistence, owner-isolation, invalid-input, no-match, retry, and
  concurrent-retry coverage.
- Update `docs/acceptance.md` and `docs/decisions.md` with the implemented
  behavior and test evidence.

## Out of scope

- Warmly catalog connectivity or invented Warmly metadata taxonomies.
- Sessions, saved memories, invitations, export/full deletion, MCP, and UI.
- Mutation testing.

## Acceptance criteria

- [ ] Lists use deterministic ordering with an ID tie-breaker and return
      `{ items, next_cursor }`; malformed cursors and invalid limits fail
      validation without changing state.
- [ ] All hard filters are enforced without relaxing unknown or absent
      metadata; include topics use all-match and exclusions use any-match.
- [ ] Draws only select eligible cards and persist an immutable card snapshot.
- [ ] Recent-history avoidance, exhaustion fallback, `NO_MATCH`, and skip
      behavior are covered with seeded deterministic tests.
- [ ] Favorite writes are explicit set/unset operations and are retry-safe.
- [ ] Idempotency keys are owner-and-operation scoped; identical retries replay
      without a second mutation and changed payloads return `CONFLICT`,
      including under concurrent calls.
- [ ] Records survive database reopen and cannot be read or changed by another
      owner.
- [ ] `./scripts/check-all.sh` and `npm audit` pass with no gate weakened or
      skipped.

## Spec traceability

- Shared data and MCP contract: pagination, validation, idempotency, owner
  isolation, and authoritative saved records.
- Required records: `CardDraw` and `Favorite`.
- Required UI and records: card browsing/filtering and draw/skip semantics.
- Required MCP tools: future adapters for list/get/draw/skip/favorite/list
  favorites will call these domain services.
- Pass/fail scenario 2: filters, recent-history avoidance, exhaustion,
  no-match, skip, custom cards, and favorites.

## Dependencies

- Merged custom deck/card persistence and HTTP foundation (PRs #1-#6).
- No Warmly credentials or contract are required for this local domain slice.
