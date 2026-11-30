# Operations and diagnosis

The clinic's public application entry point is the loopback-bound gateway. Clinical services, PostgreSQL and per-service management ports stay inside the Compose network. Operations tools have separate loopback bindings. [Compose topology](../../docker-compose.yml)

| Local address | Operator action |
|---|---|
| <http://localhost:8080> | Open the clinic, or query a public API prefix |
| <http://localhost:8080/admin> | Authenticate with user `admin` and password `ADMIN_TOKEN` to inspect all seven applications |
| <http://localhost:8080/admin/services> | Request JSON service status with the same Basic credentials or a bearer token |
| <http://localhost:9091> | Query Prometheus and inspect scrape targets |
| <http://localhost:3030/d/69JXeR0iw/spring-petclinic-metrics> | Sign in to Grafana as `admin` with `GRAFANA_PASSWORD` |
| <http://localhost:9411> | Inspect Zipkin traces |

Change the loopback host port with `GATEWAY_PORT`, `PROMETHEUS_PORT`, `GRAFANA_PORT` or `ZIPKIN_PORT`. An unauthenticated admin request returns 401 with a Basic challenge. The status list includes unsuccessful health probes as DOWN. NestJS backends expose `/actuator/health` and `/actuator/prometheus` on their management listener. Clinical readiness checks that the service can query its owned schema. Next.js serves `/health` internally. [Admin](../../services/admin/module.ts) · [Runtime](../../services/platform/runtime.ts)

## Diagnose a local stack

1. Use `docker compose ps` to identify dependencies waiting on health checks. Inspect recent messages for the named service with `docker compose logs --tail=50 SERVICE`. Redact credentials and clinical records before sharing output.
2. For database failures, check service-specific credentials, grants and the presence of its owned PostgreSQL schema. The initialization scripts run when a new volume is first created.
3. For UI/API failures, check the public prefix and whether the upstream service is UP. Owner details can still render when Visits is unavailable. A chat fallback can indicate missing credentials, provider errors or a failed clinical tool request.
4. In Prometheus, inspect `up{job="petclinic"}` and `petclinic_http_requests_total`. Duration sum, count and max share the service, method, route pattern and status labels. The Grafana dashboard uses successful route/method pairs for owner updates, owner creation, pets and visits. Traces use W3C trace context for internal calls and Zipkin v2 for export. [Dashboard](../../docker/grafana/dashboards/grafana-petclinic-dashboard.json) · [Telemetry](../../services/platform/telemetry.ts)

Use `docker compose stop` to stop your local stack and `docker compose start` to resume it. Local data stays in the named PostgreSQL volume. Use an isolated project for smoke tests and the default disposable simulation for import checks. [Checks](checks.md) · [Import procedure](setup.md)
