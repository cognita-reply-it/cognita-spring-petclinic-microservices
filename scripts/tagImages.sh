#!/bin/sh
set -eu
: "${REPOSITORY_PREFIX:?Set the ECR account and registry host}"
: "${VERSION:?Set the image version}"
docker tag petclinic:local "${REPOSITORY_PREFIX}/petclinic:${VERSION}"
docker tag petclinic-clinical:local "${REPOSITORY_PREFIX}/petclinic-clinical:${VERSION}"
