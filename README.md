# love-goblin

Love Goblin - A quality-controlled TypeScript project generated with
Start Green Stay Green.

## Description

This project was generated with maximum quality standards from day one, including:

- ✅ Comprehensive testing infrastructure (Vitest with 90%+ coverage requirement)
- ✅ Code quality tools (ESLint, Prettier, TypeScript)
- ✅ Security scanning (npm audit)
- ✅ Type safety (strict TypeScript configuration)
- ✅ Pre-commit hooks (quality checks)
- ✅ CI pipeline (GitHub Actions)
- ✅ AI-assisted development (Claude Code skills and subagents)

## Installation

```bash
# Clone the repository
git clone https://github.com/rubotpaul-assistant/love-goblin.git
cd love-goblin

# Install dependencies
npm install

# Install pre-commit hooks
pre-commit install
```

## Usage

Run the Hello World application:

```bash
npm run build
npm start
```

Expected output:
```
Hello from love-goblin!
```

The stdio MCP server and its complete tool reference are documented in
[`docs/mcp.md`](docs/mcp.md).

The local companion UI is served by the application on a loopback address. It
can be started after building with:

```bash
npm run build
LOVE_GOBLIN_OWNER_ID=local-owner npm run companion
```

It listens on `127.0.0.1:3000` and stores data in `love-goblin.sqlite` by
default. `LOVE_GOBLIN_PORT`, `LOVE_GOBLIN_DATABASE`, and
`LOVE_GOBLIN_EXPORT_DIRECTORY` override those local settings.
It provides persisted deck/card workflows, session history, private memories,
invitation settings and inbox, exports, and exact-confirmation full deletion.
It does not provide or simulate the unavailable authoritative Warmly catalog.

## Development

### Local data exports and deletion

Owner exports are written only to the configured local artifact directory. JSON
exports are single files; CSV exports are directories with one file per entity.
New artifact files use permissions `0600`, and new CSV bundle and artifact
directories use `0700`. The returned path is a local artifact reference, not an
upload or an application-managed backup.

Full deletion requires the exact confirmation `DELETE_ALL_USER_DATA` and removes
the owner's mutable records from the active SQLite database. It does not remove
exports already created, filesystem snapshots, or external backups; whoever
controls those copies must delete them separately. The application does not
claim encryption at rest: SQLite and export files depend on the host filesystem
or volume encryption and access controls.

### Running Quality Checks

```bash
# Run all tests
npm test

# Run tests with coverage
npm run test:coverage

# Run linter
npm run lint

# Run linter with auto-fix
npm run lint:fix

# Format code
npm run format

# Build project
npm run build

# Run the real-browser companion UI acceptance workflow
npm run test:e2e
```

### Quality Tools

This project includes:

- **Vitest**: Testing framework with 90%+ coverage requirement
- **ESLint**: JavaScript/TypeScript linter
- **Prettier**: Code formatter
- **TypeScript**: Static type checker
- **npm audit**: Dependency vulnerability scanner

### Project Structure

```
love-goblin/
├── src/                  # Source code
│   └── index.ts
├── tests/                # Test suite
│   └── index.test.ts
├── scripts/              # Quality control scripts
├── .github/workflows/    # CI/CD pipelines
├── .claude/              # AI subagents and skills
├── package.json          # Dependencies and scripts
├── tsconfig.json         # TypeScript configuration
├── vitest.config.mts     # Vitest configuration
├── eslint.config.mjs     # ESLint configuration
└── .prettierrc           # Prettier configuration
```

### Testing

```bash
# Run tests
npm test

# Run tests with coverage
npm run test:coverage

# Run tests in watch mode
npm run test:watch
```

### Code Quality

This project maintains MAXIMUM QUALITY standards:

- **Test Coverage**: ≥90% required
- **Type Coverage**: 100% type safety with strict TypeScript
- **All Linters**: Must pass with zero violations
- **Code Style**: Enforced by Prettier

## License

MIT License

## Attribution

Generated with [Start Green Stay Green](https://github.com/Geoffe-Ga/start_green_stay_green)
- Maximum quality TypeScript projects from day one.
