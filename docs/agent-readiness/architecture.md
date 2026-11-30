# Architecture and change boundaries

| Application | Port | Responsibilities |
|---|---:|---|
| api-gateway | 8080 | Public browser and REST entry point |
| customers-service | 8081 | Owns the customers schema and the owner, pet and type API |
| visits-service | 8082 | Owns the visits schema and confirms pet existence through Customers |
| vets-service | 8083 | Reads the vets schema and returns vets with their specialties |
| genai-service | 8084 | Runs provider chat and tool calls and builds the vector index |
| admin-server | 9090 | Returns authenticated service health as HTML or JSON |
| web | 3000 | Serves Next.js pages and browser assets |

Application names are Compose DNS hostnames. Each NestJS process has a private management listener on port 9100. The web process provides its own internal `/health` endpoint. [Configuration](../../services/platform/config.ts) · [Runtime](../../services/platform/runtime.ts)

## Requests and records

The browser sends same-origin requests through the gateway. Prefixes `/api/customer`, `/api/visit`, `/api/vet` and `/api/genai` select the corresponding service. `GET /api/gateway/owners/:ownerId` fetches the owner and pets, requests visits in a batch and joins them by pet ID. During a Visits outage, owner and pet details remain available. An unavailable Customers service prevents the join. The gateway applies circuit breakers and a bounded retry to eligible upstream POST responses. [Gateway](../../services/gateway/module.ts)

PostgreSQL stores three schemas in database `petclinic`. Customers owns owners, pets and pet types. Visits stores dates and descriptions keyed by pet ID. Vets stores veterinarians, specialties and the join table. Each service uses a separate login with grants scoped to its schema. New Compose volumes initialize the schemas, roles and six pet types. Existing volumes retain their contents. [Clinical DDL](../../db) · [Compose initialization](../../docker/init-clinical.sql)

The Next.js UI serves home, veterinarian list, owner search, owner detail, registration, edit, pet and visit forms. Historical hash links map to the corresponding workflow. The chat widget posts a JSON string and renders the text response. [Web components](../../web/components)

Chat can list owners, find vets, create owners and add pets. Tool reads and writes use the clinical REST services. On each vet lookup the service compares the current roster with its in-memory index and embeds changed records. The vet service's production cache can delay visibility of changes. Chat history keeps the last ten user/assistant messages for a server-issued session. Its cookie is HttpOnly and SameSite=Lax with a 30-minute lifetime. Process restarts clear session memory and the embedding cache. [Chat](../../services/genai) · [Veterinarians](../../services/vets)

## Configuration boundary

Compose DNS and typed environment settings supply the service addresses and profiles. The historical Spring configuration repository was external. Undeclared settings from deployments using that repository require an operator to compare their own configuration with the documented environment before cutover. [Setup](setup.md)
