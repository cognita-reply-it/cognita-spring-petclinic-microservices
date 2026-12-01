# Runtime setup

Use Node.js 24 and the committed npm lockfile. Run `npm ci --ignore-scripts`, followed by `npm run build`. In a provisioned offline workspace, use `npm ci --offline --ignore-scripts`. For HSQLDB, install a Java 17+ JDK and HSQLDB 2.x JDBC driver or use the clinical Docker image.

## Clinical storage

Set `CUSTOMERS_DATABASE_URL`, `VISITS_DATABASE_URL` and `VETS_DATABASE_URL` to the databases and schemas already used by the active profile. Examples of supported URL shapes are `mysql://host:3306/petclinic`, `jdbc:mysql://host:3306/petclinic`, `jdbc:hsqldb:hsql://host/clinic` and `jdbc:hsqldb:file:/clinic/existing`. Provide `<SERVICE>_DATABASE_USER` and `<SERVICE>_DATABASE_PASSWORD` separately as needed. MySQL also accepts credentials in its URL. `HSQLDB_JAR` defaults to `/usr/share/java/hsqldb.jar`.

MySQL URL options support `user`, `password`, `charset`, `connectTimeout`, `connectionLimit` and `timezone` (also `serverTimezone`). Service-specific environment credentials take precedence. `sslMode=VERIFY_IDENTITY`, `useSSL=true` or `ssl=true` require a DNS hostname and verify the peer certificate and identity. Set `NODE_EXTRA_CA_CERTS` to a mounted PEM bundle if the database uses a private CA. For a profile that explicitly uses plaintext, use `sslMode=DISABLED` or `useSSL=false`. The adapter rejects conflicting or unsupported modes before connecting.

Mount existing file-backed HSQLDB data at its configured path with write access for the service user. The JDBC helper holds the file lock while connected. Use a running HSQLDB server for multiple consumers of the same file. A process-private in-memory database can only be accessed while its original JVM is alive and serving it. The services require an existing file or server database. Application startup issues no schema or seed scripts.

## Service environment

The [example file](../../.env.example) contains Compose defaults. For local foreground processes, export the settings and set peer hosts to `localhost` or another resolvable local address. Start a built process with `node dist/server/customers-entry.mjs`, substituting `visits`, `vets`, `genai`, `gateway` or `admin` for the other services. An absent database URL stops clinical startup. A configured database that later becomes unavailable makes the clinical health probe report `DOWN`.

| Settings | Purpose |
| --- | --- |
| `GATEWAY_URL`, `CUSTOMERS_URL`, `VISITS_URL`, `VETS_URL`, `GENAI_URL`, `ADMIN_URL` | HTTP or HTTPS peer origins. Without an explicit URL the service uses `<SERVICE>_HOST` and `<SERVICE>_PORT` or its built-in DNS name and port. |
| `HOST`, `PORT` | This process’s listening interface and port. |
| `GATEWAY_TIMEOUT_MS`, `ADMIN_TIMEOUT_MS` | Upstream request and health-probe timeouts in milliseconds. |
| `VETS_CACHE_TTL_SECONDS` | Production catalogue cache duration. Use zero for direct reads. |
| `AI_PROVIDER`, `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_CHAT_MODEL`, `OPENAI_EMBEDDING_MODEL` | OpenAI integration. Defaults include `openai`, `gpt-4o-mini`, and `text-embedding-ada-002`. A missing key yields the chat unavailable response. |
| `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_KEY`, `AZURE_OPENAI_CHAT_DEPLOYMENT`, `AZURE_OPENAI_EMBEDDING_DEPLOYMENT`, `AZURE_OPENAI_API_VERSION` | Azure settings when `AI_PROVIDER=azure`. Set the deployment names to the ones provisioned for the endpoint. |
| `GENAI_VECTOR_STORE` | Optional path to the veterinarian index. Point at an existing index to use the precomputed embeddings. |
| `OTEL_TRACES_EXPORTER`, `OTEL_EXPORTER_ZIPKIN_ENDPOINT`, `OTEL_SERVICE_NAME` | Select `zipkin`, its v2 spans endpoint, and the service name to collect distributed HTTP traces. The image preloads tracing. For local processes set `NODE_OPTIONS=--import=./dist/server/tracing.mjs`. |

On EC2 provide these settings through the service manager or container environment, using DNS names accessible to the application. The Compose file passes each service its own database or model credentials. Keep local secrets in the ignored `.env` or in the runtime’s secret facility.
