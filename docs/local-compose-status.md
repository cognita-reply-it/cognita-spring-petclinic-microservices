# Local Compose status and API gateway logs

Run these inspection commands from the repository root:

```sh
docker compose config --services
```

Lists the service names defined by the Compose configuration.

```sh
docker compose ps
```

Shows the status of the Compose project's running containers.

```sh
docker compose logs --tail=50 api-gateway
```

Shows the last 50 log lines for the `api-gateway` service.
