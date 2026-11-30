# Migration sequence

| Dependency | Capability and verification |
|---|---|
| Shared runtime and veterinarian schema | Serve a veterinarian directory through NestJS and Fastify with PostgreSQL-backed records and ordered specialties. Exercise empty, populated and cached results. |
| Clinical persistence and imports | Establish the customer and visit schemas, REST contracts, validation and reconciliation before connecting browser and model writes. |
| Clinical APIs and service addresses | Join owner details at the gateway, expose the public aliases and isolate administration and management traffic. |
| Gateway contracts | Drive the Next.js owner, pet, visit, veterinarian and chat flows using the same public API. Preserve historical deep links. |
| Clinical services and provider protocol | Connect the model tools to the clinic, rebuild vet embeddings from the roster and exercise two independent chat sessions. |
| Integrated entry points | Package the web and backend targets. Test configuration, administrative status, Prometheus and Zipkin along with synthetic clinical workflows. |

For changes spanning modules, assign one owner per shared contract and rerun the integrated suites after dependencies land. [Checks](checks.md)
