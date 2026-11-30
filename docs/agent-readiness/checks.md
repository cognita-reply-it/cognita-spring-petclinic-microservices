# Choosing and interpreting checks

Start at the repository root with the locked workspace installed. [Dependency setup](setup.md)

| Check | Coverage |
|---|---|
| `npm test` | Compiles services, then runs each Node test file in a fresh invocation |
| `npm run build:web` | Compiles and packages the Next.js production application |
| `python3 scripts/check-agent-docs.py` | Checks local documentation links and inventory against runtime names, environment variables and package scripts |
| `node scripts/import-clinical.cjs` | Imports the synthetic export into an ephemeral PostgreSQL-compatible database and reports reconciliation |
| `sh scripts/smoke-compose.sh` | Builds images and runs gateway-to-database workflows, protected administration, dashboard, metrics and trace assertions in isolated containers |

For a focused test, compile with `npm run build:services` and run `node --test test/genai.test.cjs`, substituting the relevant file. The web component suite exercises user workflows and generated requests. The production web build separately checks framework integration. [Tests](../../test)

| Area | Relevant cases |
|---|---|
| Customers, Visits, Vets | Create, read and update DTOs, validation failures, date and ID preservation, missing references, specialties and production caching |
| Data import | Full-table reconciliation, retry, dates, orphan rejection, rollback and identity behavior |
| Gateway | Aliases, owner/visit join, failure fallbacks, bounded retry, circuit recovery, perimeter and redirects |
| GenAI | Both provider HTTP contracts, clinical reads and writes, embedding refresh, isolated memory and failures |
| Web | Deep links, forms, filtering, rendering, chat persistence, validation and navigation |
| Platform and operations | Environment validation, private management, admin credentials, health transitions, latency metrics and trace propagation |
| Integrated workflow | Gateway, clinical services, persistence and chat tools sharing the same synthetic records |

CI selects Node.js 24, primes the locked archive cache, installs dependencies offline with lifecycle scripts disabled, then invokes the test, web build, documentation guard and Compose smoke. The smoke needs Docker and a functioning daemon. It creates a unique local project, chooses ephemeral loopback ports, clears provider keys and removes the smoke project's volumes on exit. [CI](../../.github/workflows/node-build.yml) · [Smoke script](../../scripts/smoke-compose.sh)
