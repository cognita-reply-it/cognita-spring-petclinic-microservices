# Migration handoff

The React browser and NestJS services implement the public routes from source revision `ad874c63673aaf6d1407ff359703481e85f473f4`. The gateway, clinical services and model tools share the same configured DNS names. The database adapters open the existing active-profile databases. The original schemas, sample data, fonts, images, load plan and veterinarian embeddings accompany the migration.

The local suites exercise clinical requests against both profiles’ SQL fixtures, browser interaction and gateway fallback, model tool calls, service health, Prometheus scrapes and trace propagation. The integrated HTTP test loads the built browser from the gateway and checks that a new visit is visible on the owner’s page. See [checks](checks.md) for reproduction and the native database checks. Tests use synthetic records and controlled model responses.

The local execution environment lacks a Docker daemon, a MySQL server and the Java/HSQLDB toolchain. The [build workflow](../../.github/workflows/build.yml) defines image builds and independent native database jobs. Repository verification covers local components and fixtures. ECR publication and changes to deployed systems belong to release operations.

## Verification state in the migration worker

All eleven modules passed `npm run build`, the full `npm test` suite and `python3 scripts/check-agent-docs.py` on the integrated branch. The verifier sampled current process RSS during the test suite. The source-file audit recorded a disposition for each of the 230 source paths.

The operations suite also passed directly under `migration_verify` with `sampleProcessRss: true`, using `node --test --test-isolation=none --test-reporter=tap tests/operations.test.mjs`. It covered all six Prometheus jobs, checked the RSS series using a fresh sample for the test process and exercised the case where RSS is unavailable.

React serves all browser flows and NestJS serves all APIs. The database adapters use the existing clinical databases in place. Configuration and DNS on EC2 remain under external management. The checks cover branch build and integration.
