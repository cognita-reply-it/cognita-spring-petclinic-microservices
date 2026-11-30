#!/bin/sh
# Use a fresh project and ephemeral localhost ports and remove only its resources.
set -eu
cd "$(dirname "$0")/.."
project="petclinic-smoke-$(node -p "require('node:crypto').randomUUID()")"
export COMPOSE_PROJECT_NAME="$project" IMAGE_TAG="$project"
secret() { node -p "require('node:crypto').randomBytes(24).toString('hex')"; }
export POSTGRES_PASSWORD="$(secret)" CUSTOMERS_PASSWORD="$(secret)" VETS_PASSWORD="$(secret)"
export VISITS_PASSWORD="$(secret)" ADMIN_TOKEN="$(secret)" GRAFANA_PASSWORD="$(secret)"
export GATEWAY_PORT=0 ZIPKIN_PORT=0 PROMETHEUS_PORT=0 GRAFANA_PORT=0
unset OPENAI_API_KEY AZURE_OPENAI_KEY
export OPENAI_API_KEY='' AZURE_OPENAI_KEY='' AI_PROVIDER=openai
cleanup() {
  docker compose down --volumes --remove-orphans
  for image in "petclinic/web:$project" "petclinic/backend:$project"; do
    if docker image inspect "$image" >/dev/null 2>&1; then docker image rm "$image"; fi
  done
}
trap cleanup EXIT
docker compose config --quiet
docker compose build
docker compose up --no-build --wait --wait-timeout 180
gateway="http://$(docker compose port api-gateway 8080)"
prometheus="http://$(docker compose port prometheus-server 9090)"
grafana="http://$(docker compose port grafana-server 3000)"
zipkin="http://$(docker compose port tracing-server 9411)"
node scripts/smoke-http.cjs "$gateway" "$prometheus" "$grafana" "$zipkin"
platform=$(docker version --format '{{.Server.Os}}/{{.Server.Arch}}')
for image in "petclinic/web:$project" "petclinic/backend:$project"; do
  image_platform=$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image")
  test "$image_platform" = "${DOCKER_DEFAULT_PLATFORM:-$platform}"
  printf '%s %s\n' "$image" "$image_platform"
done
