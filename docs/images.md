# Container images

Build both targets from the repository root with a recent Docker Engine (25+) and BuildKit.

```sh
docker build --target worker -t quasit-worker:local .
docker build --target extension -t quasit-extension:local .
bash integrations/n8n/test/images/run.sh
```

The smoke requires Bash and OpenSSL with `-addext`. It pulls digest-pinned ACP Agent and n8n 2.44.4 fixtures and uses an internal Docker network with no published ports. It installs Quasit twice, checks the ACP file hashes, resolves n8n's own workflow peer, checks both node and credential catalogs, and loads workers through a saved credential. A webhook runs a text job against the packaged CLI over TLS. Only the disposable worker loads the scripted HTTP provider and synthetic auth volume. The smoke checks session cleanup and SIGTERM exit status, then removes its containers, network and volumes.

## Worker

Create a private Docker network and prepare a server certificate for the DNS name `worker`. Set `TLS_DIR` to a directory containing `cert.pem` and `key.pem` readable by UID 1000. Set `QUASIT_TOKEN`, `QUASIT_MODELS` and the selected provider's credentials in the shell. This example uses the OpenAI provider.

```sh
docker network create quasit
docker run --name worker --network quasit -d \
  -e QUASIT_TOKEN -e QUASIT_MODELS -e OPENAI_API_KEY \
  -e QUASIT_HOST=0.0.0.0 -e QUASIT_TLS_CERT=/tls/cert.pem -e QUASIT_TLS_KEY=/tls/key.pem \
  -v "$TLS_DIR:/tls:ro" quasit-worker:local
docker inspect -f '{{.State.Health.Status}}' worker
```

The health check probes the RPC listener after startup validation. It cannot confirm account access. Use `docker stop -t 60 worker` for graceful shutdown and allow extra time for slow credential refreshes. For persistent Pi credentials, replace the provider key option with `-v "$AUTH_DIR:/auth" -e QUASIT_AUTH_PATH=/auth/auth.json`. Mount the whole dedicated directory writable by UID 1000 so Pi can lock and rotate the file. Keep provider keys, TLS material and auth directories outside the checkout and off n8n. No session volume is needed.

## Extension installer

Use a trusted volume shared with the n8n process. Stop n8n before installing or upgrading and run one installer at a time. The installer replaces only `n8n-nodes-quasit` under the mount. It leaves sibling packages such as `n8n-nodes-acp` intact.

```sh
docker volume create custom
docker run --rm --network none -v custom:/opt/n8n/custom quasit-extension:local
docker run --rm --network quasit -p 127.0.0.1:5678:5678 \
  -v custom:/opt/n8n/custom:ro -e N8N_CUSTOM_EXTENSIONS=/opt/n8n/custom \
  n8nio/n8n:2.44.4
```

The last command starts a disposable editor. The package links the workflow peer at `/usr/local/lib/node_modules/n8n/node_modules/n8n-workflow` in the official image. Configure a Quasit API credential for `worker:7421`, enable TLS and supply the CA for private issuers. Verify the saved credential by opening the **Worker** dropdown. In 2.44.4 the custom directory loader omits the node association used by the credential **Test** button, which can report “No testing function found” even when discovery works.

## Release policy

PR and main CI build and smoke both targets without registry write permission. The separate **Release images** workflow requires a maintainer dispatch on `wyvernzora/quasit` main with an existing stable `vX.Y.Z` tag pointing at that main commit. It reruns the smoke before registry login and pushes only those tested linux/amd64 images as `ghcr.io/wyvernzora/quasit/worker:vX.Y.Z` and `ghcr.io/wyvernzora/quasit/extension:vX.Y.Z`. It never creates a release or moves a floating tag.
