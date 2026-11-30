# Local setup and configuration

## Build the workspace

Use Node.js 24, npm and Python 3. The workspace minimum is Node.js 22.13. The CI and container builds use Node.js 24. Docker Compose v2 with a running daemon and BuildKit is needed for the container stack. A clean npm cache needs access to the public registry once to fetch the archives selected by the committed lockfile. Run these commands from the repository root.

```sh
node -e "for (const p of Object.values(require('./package-lock.json').packages)) if (p.resolved?.startsWith('https:')) console.log(p.resolved)" | xargs -n 16 npm cache add --ignore-scripts
npm ci --offline --ignore-scripts --no-audit
npm run build:services
npm run build:web
```

The two explicit builds produce `dist/services` and `web/.next`. Use `npm test` for the in-process behavior suites. The root manifest defines build and test commands for the shared dependency tree. [Root manifest](../../package.json) · [Web manifest](../../web/package.json)

## Start the local containers

Copy `.env.example` to `.env` and choose an independent secret for each required variable. Avoid sharing the resulting file or resolved Compose configuration. [Environment template](../../.env.example)

| Variable | Purpose |
|---|---|
| `POSTGRES_PASSWORD` | Initial postgres administrator password |
| `CUSTOMERS_PASSWORD` | Customers database login |
| `VISITS_PASSWORD` | Visits database login |
| `VETS_PASSWORD` | Vets read-only database login |
| `ADMIN_TOKEN` | Basic password for user `admin` or bearer token for the Petclinic admin routes |
| `GRAFANA_PASSWORD` | Initial Grafana password for user `admin` |

```sh
docker compose config --quiet
docker compose build
docker compose up --no-build --wait
docker compose ps
```

The backend and web images build locally using the two runtime targets. Platform selection follows the builder host. Compose starts PostgreSQL and the dependent services using health checks. Start with the gateway at <http://localhost:8080>. Keep the Compose project name and its `clinical-data` volume stable across restarts. Changing an initialization password in `.env` does not rotate an existing PostgreSQL role's password. [Compose](../../docker-compose.yml) · [Image targets](../../docker/Dockerfile)

## Environment and profiles

`NODE_ENV` accepts `development` (the default), `test` and `production`. Compose sets production. Use development for local code changes and test for isolated checks. The Vets production profile caches roster reads. The six Nest processes accept `PORT` for application traffic and `MANAGEMENT_PORT` for the separate health and metrics listener. In Compose, DNS hostnames give each process its own network namespace. [Service map and default ports](architecture.md)

For foreground development, build the services and run `node dist/services/main.js NAME` with NAME set to `gateway`, `customers`, `visits`, `vets`, `genai` or `admin`. Start the built UI with `npm run start --workspace web`. Point `GATEWAY_URL`, `CUSTOMERS_URL`, `VISITS_URL`, `VETS_URL`, `GENAI_URL`, `ADMIN_URL` and `WEB_URL` at the corresponding local HTTP origins. On a single host give each backend a distinct management port and configure Admin's `GATEWAY_MANAGEMENT_PORT`, `CUSTOMERS_MANAGEMENT_PORT`, `VISITS_MANAGEMENT_PORT`, `VETS_MANAGEMENT_PORT`, `GENAI_MANAGEMENT_PORT` and `ADMIN_MANAGEMENT_PORT` accordingly. Default Compose DNS names resolve inside the Compose network. The process listeners bind to all interfaces, so use an isolated development network for this mode. [Platform configuration](../../services/platform/config.ts)

Each clinical process needs a PostgreSQL `DATABASE_URL` for its own login. Alternatively, `PGHOST` and `PGPASSWORD` select the `petclinic` database using the service name as the role. Initialize the three schemas and their grants once. Supply `ADMIN_TOKEN` to Admin. Set `ZIPKIN_ENDPOINT` to the Zipkin v2 spans URL to enable trace export. [Initialization](../../docker/init-clinical.sql) · [Management and monitoring](operations.md)

## Chat providers

Compose passes these settings only to GenAI. The clinic UI and clinical APIs start without a live model. A model or tool failure returns the plain-text message “Chat is currently unavailable. Please try again later.” Local tests use deterministic provider responses. Live model calls can send clinic data to the selected endpoint, and clinical tools can create records.

| Variable | Meaning and default |
|---|---|
| `AI_PROVIDER` | `openai` (default) or `azure` |
| `OPENAI_BASE_URL` | OpenAI-compatible API root, default `https://api.openai.com/v1` |
| `OPENAI_API_KEY` | Bearer credential for OpenAI, optional for a keyless custom endpoint |
| `OPENAI_MODEL` | Chat model, default `gpt-4o-mini` |
| `OPENAI_EMBEDDING_MODEL` | Veterinarian embedding model, default `text-embedding-3-small` |
| `AZURE_OPENAI_ENDPOINT` | Azure resource endpoint |
| `AZURE_OPENAI_KEY` | API key for the Azure resource |
| `AZURE_OPENAI_CHAT_DEPLOYMENT` | Azure chat deployment name, default `gpt-4o` |
| `AZURE_OPENAI_EMBEDDING_DEPLOYMENT` | Azure embedding deployment name, default `text-embedding-3-small` |
| `AZURE_OPENAI_API_VERSION` | Azure data plane version, default `2024-10-21` |

## Import and reconcile clinical records

The bundled export is synthetic. For a legacy export, obtain a consistent snapshot containing all seven tables at the same point in time. Use the bundled JSON as the column and type contract. Preserve numeric identifiers, foreign keys, leading zeros in telephone strings, nullable fields and ISO calendar dates. Record source counts before importing. [Example export](../../fixtures/clinical.json) · [Importer](../../scripts/import-clinical.cjs)

From an installed development workspace, run the default simulation or substitute your JSON file. It initializes a disposable PGlite database and prints reconciliation totals and hashes.

```sh
node scripts/import-clinical.cjs
node scripts/import-clinical.cjs --file /path/to/export.json
```

For an authorized local PostgreSQL target, initialize all three schemas, take a backup, stop concurrent writes and set `DATABASE_URL` in the importing process to a login permitted to insert, lock and reconcile every target table and restart its identity sequence. Use a destination containing only empty tables or rows already represented in the snapshot. The comparison covers the entire target. The importer rejects additional rows, differing values, malformed dates, repeated keys and orphan references. Supply the selected target explicitly.

```sh
node scripts/import-clinical.cjs --file /path/to/export.json --apply
```

A successful report contains equal source/target counts and SHA-256 digests per table, date summaries, matched reference counts and next IDs above the imported maxima. Retain that report with the snapshot reference. A failure rolls back the data and sequence repairs together. Repeating a successful import with the same snapshot inserts zero additional rows. Keep real exports and database credentials outside source control.
