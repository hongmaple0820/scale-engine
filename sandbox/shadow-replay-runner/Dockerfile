# Pin the Docker Official Image multi-platform index digest so rebuilds cannot
# silently resolve a newer Python/Alpine base. Refresh this digest deliberately.
FROM python:3.13-alpine@sha256:9ef1a599f863231c3d91e941389bfdc4a2d6070557243d54df1a4e57015b960e

LABEL org.opencontainers.image.base.name="docker.io/library/python:3.13-alpine" \
      org.opencontainers.image.base.digest="sha256:9ef1a599f863231c3d91e941389bfdc4a2d6070557243d54df1a4e57015b960e"

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN addgroup -S -g 65532 runner \
    && adduser -S -D -H -u 65532 -G runner runner \
    && mkdir -p /inputs \
    && chown 65532:65532 /inputs

COPY --chown=65532:65532 runner.py /usr/local/bin/scale-shadow-replay
RUN chmod 0555 /usr/local/bin/scale-shadow-replay

USER 65532:65532
WORKDIR /tmp
ENTRYPOINT ["/usr/local/bin/scale-shadow-replay"]
