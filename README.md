# PetClinic microservices

PetClinic serves a React browser application and NestJS APIs for owners, pets, visits, veterinarians and chat. The gateway serves the browser at `/` and routes clinical requests to the services listed below. Each clinical service connects to its configured existing MySQL or HSQLDB database.

| Service | Default DNS and port | Public entry point |
| --- | --- | --- |
| Gateway and browser | `api-gateway:8080` | `/`, `/api/gateway/owners/:id` |
| Customers | `customers-service:8081` | `/api/customer/owners`, `/api/customer/petTypes` |
| Visits | `visits-service:8082` | `/api/visit/owners/:owner/pets/:pet/visits`, `/api/visit/pets/visits?petId=1,2` |
| Vets | `vets-service:8083` | `/api/vet/vets` |
| GenAI | `genai-service:8084` | `/api/genai/chatclient` |
| Admin | `admin-server:9090` | `/`, `/instances` |

## Build and test

Use Node.js 24 and npm from the repository root.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm test
python3 scripts/check-agent-docs.py
```

The build writes service entry points to `dist/server`, browser assets to `dist/public` and the veterinarian index to `dist/data`. Tests run the Nest HTTP routers, React screens, database fixtures and model fixtures locally. The database contract job in CI also starts disposable MySQL and HSQLDB databases.

## Run with existing data

Copy `.env.example` to `.env`. Set the three clinical database URLs and supply credentials for the selected profile. Set `OPENAI_API_KEY` to enable the default model. With Docker Compose and BuildKit installed, run `docker compose up --build` and browse to `http://localhost:8080`. Admin runs at `http://localhost:9090`, Prometheus at `http://localhost:9091`, Grafana at `http://localhost:3030` and Zipkin at `http://localhost:9411`.

For processes on Linux or EC2, provide the environment directly, configure the peer DNS names, and run `node dist/server/<service>-entry.mjs`. Each service accepts its own `PORT` and `HOST`. The clinical image includes JDBC support for HSQLDB. [Runtime settings and storage profiles](docs/agent-readiness/setup.md)

Owner details remain available during a Visits outage. Operators can inspect each service’s `/actuator/health` and `/actuator/prometheus`, or open the admin console to see all configured services and their latest probe results. [Operations](docs/agent-readiness/operations.md)

The application derives from the Spring PetClinic microservices sample and is distributed under Apache License 2.0. [License](LICENSE) · [Contributor guide](CONTRIBUTING.md) · [Repository guide](docs/agent-readiness/README.md)
