# Caddy with the layer4 module, so port 443 carries both HTTPS and TURN over TLS.
FROM caddy:2.11.9-builder AS build
RUN xcaddy build v2.11.9 --with github.com/mholt/caddy-l4@v0.1.3

FROM caddy:2.11.9
COPY --from=build /usr/bin/caddy /usr/bin/caddy
