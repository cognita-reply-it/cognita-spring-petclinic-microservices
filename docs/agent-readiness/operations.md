# Service operations

The admin console at port 9090 polls configured service origins and shows the health result and response time. `/instances/:id` reports one service, for example `/instances/customers`. A clinical `/actuator/health` probe tests access to a service table. Inspect a service’s connection settings and DNS when the probe fails.

Prometheus scrapes `/actuator/prometheus` on each application. Grafana reads HTTP latency, throughput, errors and successful business operations from the provisioned dashboard. The dashboard counts owner creation and updates, pet creation and visits. For EC2, supply a Prometheus target configuration using the actual DNS names and ports, and set the Grafana Prometheus datasource URL to the monitoring environment. [Prometheus configuration](../../docker/prometheus/prometheus.yml) · [Dashboard](../../docker/grafana/dashboards/grafana-petclinic-dashboard.json)

Set the OpenTelemetry tracing variables documented in [setup](setup.md) to send trace spans to Zipkin. Request bodies, clinical records and provider credentials have no place in diagnostic output. Use the local [fault exercises](../../scripts/chaos/README.md) to reproduce an unavailable service or delayed reply.

## Linux images

From the repository root, build both targets with Docker BuildKit. The Node application image serves the gateway, GenAI and admin entry points. The clinical image includes the JDK and HSQLDB driver and can run any of the three clinical entry points.

```sh
docker buildx build --load --target runtime -f docker/Dockerfile -t petclinic:local .
docker buildx build --load --target clinical -f docker/Dockerfile -t petclinic-clinical:local .
```

The [tagging script](../../scripts/tagImages.sh) accepts `REPOSITORY_PREFIX` and `VERSION` to tag both outputs for existing ECR repositories. `PETCLINIC_IMAGE` and `PETCLINIC_CLINICAL_IMAGE` select image references in Compose. Publication through the [push script](../../scripts/pushImages.sh) belongs to a separately authorized release. For local runs use `docker compose up --build`. Run `docker compose stop` in the same project to stop its containers.

[Reference dashboard screenshot](../grafana-custom-metrics-dashboard.png)
