# Decisions

- Use the required greenfield stack because no Warmly repository or documented API is available.
- Store private records in owner-scoped SQLite tables. The initial local owner is an application-controlled constant; tool arguments never authorize an owner.
- Treat `warmly` catalog records as read-only. Local creation is restricted to `custom` records.
- Store timestamps as UTC ISO 8601 strings and inject clocks and ID generators for deterministic tests.
- SQLite files are not claimed to be encrypted. Application data will default to a configurable local data directory when runtime wiring is added.
