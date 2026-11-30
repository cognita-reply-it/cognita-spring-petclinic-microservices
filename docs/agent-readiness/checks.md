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

## Web build in the managed verifier

Use `npm run build:web` for standard local, CI and image builds. In the managed migration verifier, enable `sampleProcessRss: true` and run this command from the repository root.

```sh
NODE_OPTIONS="--require=$PWD/scripts/verify-build-memory.cjs" NEXT_TELEMETRY_DISABLED=1 npm run build:web
```

The verifier sets `PRINCIPAL_TEST_PROCESS_METRICS` to a read-only sample file. The preload prefers Node's native memory API. If the native RSS lookup returns `ENOENT`, it waits briefly for a fresh RSS sample keyed to the calling build process's own PID and reads current heap values from V8. It fails if no fresh sample arrives. [Build verifier preload](../../scripts/verify-build-memory.cjs)

## CI and container smoke

CI selects Node.js 24, primes the locked archive cache, installs dependencies offline with lifecycle scripts disabled, then invokes the tests, web build, documentation guard and Compose smoke. [CI](../../.github/workflows/node-build.yml)

Run the Compose smoke on a host with Docker Compose v2, a running Docker daemon, BuildKit and access to the required image and npm archives. The smoke creates a unique local project with ephemeral loopback ports and empty model credentials. It checks readiness for all seven applications and verifies that the gateway recovers after Compose recreates the Visits container. Record the exit status and the two image tag and platform lines it prints. The script removes its project resources and tagged images on exit. [Smoke script](../../scripts/smoke-compose.sh) · [HTTP assertions](../../scripts/smoke-http.cjs)
