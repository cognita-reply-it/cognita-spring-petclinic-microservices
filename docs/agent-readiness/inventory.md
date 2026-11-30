# Repository inventory

| Compose application | Implementation | Owned responsibility |
|---|---|---|
| api-gateway | [Gateway](../../services/gateway) | Public API aliases, browser pages, aggregation and fallbacks |
| customers-service | [Customers](../../services/customers) | Owners, pets, types and validation |
| visits-service | [Visits](../../services/visits) | Visit creation, pet history and bulk lookup |
| vets-service | [Vets](../../services/vets) | Veterinarian roster and specialties |
| genai-service | [GenAI](../../services/genai) | Chat, provider adapters, clinical tools and vet embeddings |
| admin-server | [Admin](../../services/admin) | Authenticated service status |
| web | [Next.js workspace](../../web) | Browser pages, forms, navigation and chat |

The six backend programs share one compiled entry point, typed environment configuration, database pool setup, request metrics and tracing. The workspace manifest and lockfile describe the runtime and development dependencies. [Backend entry point](../../services/main.ts) · [Platform](../../services/platform) · [Manifest](../../package.json) · [Lockfile](../../package-lock.json)

| Asset | Purpose |
|---|---|
| [db](../../db), [fixtures](../../fixtures), [import script](../../scripts/import-clinical.cjs) | Per-service PostgreSQL DDL, synthetic export and transactional import |
| [Compose](../../docker-compose.yml), [Dockerfile](../../docker/Dockerfile) | Local topology, nonroot backend and web images |
| [Prometheus](../../docker/prometheus), [Grafana](../../docker/grafana) | Scrape configuration, dashboard and data sources |
| [Tests](../../test), [smoke driver](../../scripts/smoke-compose.sh), [CI](../../.github/workflows/node-build.yml) | Component, integration and local-container checks |
| [Design system](../../design-system/README.md) | Visual tokens and extraction provenance |
