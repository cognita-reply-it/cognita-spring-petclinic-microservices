# Review references

| Change | Review against |
|---|---|
| Public route or DTO | Existing callers in the web components, public gateway aliases, success and failure assertions in gateway and clinical tests |
| Schema or import | All seven exported tables, preserved values and dates, relationship checks, identity positions, rollback and repeated-import behavior |
| Chat or integration | Runtime provider configuration, private session cookie, allowed tool paths, redirection handling and synthetic provider fixtures |
| Runtime or images | Private management ports, role grants, readiness dependencies, locked offline install and local smoke checks |
| Telemetry | Public route patterns, business event semantics, authenticated Grafana, internal trace propagation and exclusion of clinical data |

The independent COG-172 review in September 2026 covered the earlier documentation effort. Its comparison of Maven modules, Java checks and an external configuration repository is historical evidence. Use current source and actual check receipts for each new change. [Architecture](architecture.md) · [Checks](checks.md)
