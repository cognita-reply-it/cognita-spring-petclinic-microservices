# Spring Petclinic Microservices

Petclinic lets a clinic register owners and pets, record visits, browse veterinarians and ask a chat assistant to look up or update clinic records. The browser uses a Next.js application served through the API gateway. Six NestJS services run on Fastify. PostgreSQL stores the clinical records.

## Run locally

Install Docker with Compose v2 and BuildKit. Copy the environment template and fill in the six password and token fields with independent local secrets. Provider settings are optional for starting the clinic. Keep the populated file private. [Environment template](.env.example)

```sh
cp .env.example .env
# Edit .env before continuing.
docker compose config --quiet
docker compose build
docker compose up --no-build --wait
```

Open <http://localhost:8080>. A fresh database contains six pet types. Register an owner, add a pet, record a visit and open the owner's details to see the joined record. For an existing synthetic export, use the import workflow before entering new records. [Setup and import](docs/agent-readiness/setup.md)

The gateway also serves the protected dashboard at <http://localhost:8080/admin>. Sign in as `admin` with `ADMIN_TOKEN`. Grafana uses a separate `admin` account and `GRAFANA_PASSWORD`. [Operations](docs/agent-readiness/operations.md)

## Develop and verify

Use Node.js 24 and npm. Install the locked workspace dependencies, build the services and web application, and run the behavior tests. The setup guide includes a cache-priming command for a first install. [Development setup](docs/agent-readiness/setup.md)

```sh
npm ci --offline --ignore-scripts --no-audit
npm run build
npm test
python3 scripts/check-agent-docs.py
```

The in-process tests use a PostgreSQL-compatible engine and deterministic model responses. The separate Compose smoke builds local images and exercises the gateway, administrative dashboard, metrics and traces against real containers. [Checks and coverage](docs/agent-readiness/checks.md)

## Project references

- [Architecture and routes](docs/agent-readiness/architecture.md)
- [Agent-readiness index](docs/agent-readiness/README.md)
- [Contribution policy](CONTRIBUTING.md)
- [Design-system provenance](design-system/README.md)

This project descends from the AngularJS and Spring Cloud microservices versions of Spring Petclinic. The original Petclinic application and its community forks provide the project's historical context. [Spring Petclinic](https://github.com/spring-projects/spring-petclinic) · [Microservices upstream](https://github.com/spring-petclinic/spring-petclinic-microservices) · [License](LICENSE)
