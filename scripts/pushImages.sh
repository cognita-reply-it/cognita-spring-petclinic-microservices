#!/bin/sh
set -eu
: "${REPOSITORY_PREFIX:?Set the ECR account and registry host}"
: "${VERSION:?Set the image version}"
docker push "${REPOSITORY_PREFIX}/petclinic:${VERSION}"
docker push "${REPOSITORY_PREFIX}/petclinic-clinical:${VERSION}"
