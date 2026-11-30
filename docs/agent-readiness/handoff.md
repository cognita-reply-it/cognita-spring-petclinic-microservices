# Operator handoff

The migrated stack relies on Compose DNS and environment configuration for six NestJS backends and a Next.js frontend. It uses three PostgreSQL schemas with service-specific logins. The gateway preserves browser API aliases and joined owner details. Admin now authenticates with a dedicated token, and model selection happens at runtime. [Service inventory](inventory.md) · [Setup](setup.md)

A fresh database starts with six pet types. To bring existing records across, supply a complete snapshot to the import simulation, review its counts and references, and apply it only to the selected PostgreSQL destination. Vet lookup embeddings regenerate from the serving directory. [Import procedure](setup.md)

The previous Spring deployment could depend on an external configuration repository. Compare any site-specific values with the typed environment before a cutover. [Operations](operations.md)

The migration runner lacks the Docker CLI and a local daemon socket. For the run resumed from `522074f591783030aa18aaed9ce934f8b3ff24d7`, the operator explicitly deferred the Compose smoke test. End-to-end stack startup remains unverified. Compose image builds, PostgreSQL initialization, service-name resolution, image tags and platforms also await verification on a Docker-enabled runner. Run `sh scripts/smoke-compose.sh` there and record the exit status and both image tag and platform lines. The smoke uses a fresh project and synthetic records. [Checks](checks.md) · [Validation limits](validation.md)

When handing off later changes, record affected modules, migration or import decisions, exact commands and results, pending external checks and the remaining operator action.
