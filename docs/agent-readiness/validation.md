# Validation evidence and limits

The migration's behavioral tests use Fastify injection, local synthetic records and PostgreSQL compiled to WebAssembly through PGlite. They can exercise the gateway, persistence, clinical tools, administrative credentials and telemetry in a single checkout. The browser workflow tests exercise the React components and requests. The Next.js production build checks application packaging. [Current checks](checks.md)

The migration worker lacks a Docker runtime. Container creation, PostgreSQL's container initialization, live service-name lookup, actual scrape collection and the full Compose smoke require a Docker-enabled machine. The checked-in CI workflow runs that smoke. Record a run's result and platform before claiming container parity. Live provider accounts and operator databases are outside the deterministic test setup. [Compose smoke](../../scripts/smoke-compose.sh)

The historical COG-172 validation on 2026-09-07 recorded nine passing tests in the previous Java reactor. Its packaged-service startup attempt reached some health endpoints and then exhausted its worker's memory. Those observations apply to the earlier Spring implementation. The current migration's command outcomes belong in its execution receipts and CI history.
