# Verification

```sh
npm ci --ignore-scripts
npm run build
npm test
python3 scripts/check-agent-docs.py
```

Build first so the end-to-end test exercises the compiled services and browser bundle. Node discovers the suites under [tests](../../tests). The gateway and service tests pass real HTTP messages through paired streams, which works on machines where the test user cannot bind a port. Service entry points use normal TCP in the application runtime. Run `node --test --test-isolation=none --test-reporter=tap tests/gateway.test.mjs` for per-case TAP diagnostics.

Clinical fixtures execute SQL against an isolated SQLite engine populated from the separate MySQL and HSQLDB reference schemas. They cover persistent identities, related rows, validation failures and cache expiry. Additional driver protocol tests exercise the adapters. For native engine parity, run the disposable checks below. The MySQL check requires a local test-only account with permission to create and drop a fresh schema. The HSQLDB check creates its files in a temporary directory.

```sh
node tests/data-live.mjs hsqldb
PETCLINIC_TEST_MYSQL_URL=mysql://test_user:test_password@127.0.0.1:3306 node tests/data-live.mjs mysql
```

The hosted build also validates Compose and builds the runtime and clinical BuildKit targets. The original JMeter HTTP plan is available for use against a disposable test stack with the JMeter Plugins Ultimate Thread Group installed. [Load test](../../tests/load/petclinic.jmx)
