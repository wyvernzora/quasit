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

## Packaged compatibility suite

The same `bash integrations/n8n/test/images/run.sh` command runs these scenarios on every image build in CI. To test custom local tags, pass the worker and extension image names as the first and second arguments. Use disposable images only. The suite creates an owner, credential, workflows and a table in a fresh n8n container and destroys them on exit. It needs no provider account. Neither the scripted provider nor workflow fixtures enter the images. Logs report assertion names and counts. Do not dump workflow execution data or provider requests for diagnosis.

### Real Quasit workflows

A webhook starts each execution. Split Out creates items, Quasit processes them, then Edit Fields evaluates `$("Items").item.json.key`, `$json.output` and the four usage expressions. Reference results include the following.

| Case                                | Expected observation                                                                                                                                                                                                                                                                                                           |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Continue with a failing middle item | Item 0 returns `first` with 10 input, 5 output and 15 total tokens. Item 1 has only a sanitized provider error. Item 2 returns `second` with 20 input, 10 output and 30 total. Pairing survives the failure.                                                                                                                   |
| Stop on error                       | The execution records index 1, never dispatches the last prompt and never runs Edit Fields.                                                                                                                                                                                                                                    |
| Usage                               | A 503 followed by success makes two provider attempts. Only the successful response supplies counts. Pi maps an omitted Responses usage block to complete zero counts. Invalid counters exercise partial usage without fabricated output or total counts. A genuinely absent SDK summary is covered in the adapter unit tests. |
| Long input                          | A 900,000-byte prompt reaches inference. A 1 MiB prompt exceeds the framed RPC limit and never reaches inference.                                                                                                                                                                                                              |
| Concurrency                         | Two blocked webhook requests must overlap in the worker. Each receives only its own answer.                                                                                                                                                                                                                                    |
| Interruption                        | Stopping a running execution through n8n aborts active inference and stops the batch even in continue mode. A one-second item deadline aborts inference and lets the next item complete.                                                                                                                                       |

### Structured Quasit workflows

The suite uses the same manual schema in the node and in n8n's Structured Output Parser v1.3. It checks nested arrays containing nulls, a submitted object with its own `output` and `usage` fields, and a parser transformation that drops an undeclared field while retaining the sole `output` property. Edit Fields checks pairing and reads the structured value at `$json.output`. Invalid submissions must be corrected in the original session. Repeated invalid submissions and JSON returned only as text exhaust the correction budget.

To trigger a real parser failure, the provider corrects an overlong string to `📦`. This is one Unicode code point for the worker's `maxLength: 1` constraint and two UTF-16 units for the pinned parser. With Auto-Fix Format off, the item fails. Continue preserves pairing and Stop records the failed index without running the next item. With it on, n8n's OpenAI Chat Model uses a synthetic credential pointing to a loopback Chat Completions fixture. The fixture receives only the repair request. No model account is needed.

The repaired item has `$json.output.output` equal to `R`, 30 worker tokens in `$json.usage.totalTokens` across two attempts and 17 separate tokens in `$json.repairUsage.totalTokens`. A missing repair report yields `{ "complete": false }`. The suite checks that unneeded repairs never run, incompatible prompts fail before inference and invalid repairs return sanitized errors. Stopping a running workflow and reaching the item deadline must each close a blocked repair request. Exact worker session, provider attempt and repair request counts detect replay.

### Packaged SDK and standalone action fixtures

The suite imports the public client from the installed extension inside the editor container. An explicit schema rejects a string count and accepts exactly `{"count":7}` on correction, with usage covering both attempts. Repeated invalid submissions exhaust the correction budget. Same-name callbacks overlap on one connection. Separate fixtures cancel during dispatch, deliver a late result and reject a 256 KiB tool result after serialization.

For the disconnect case an SDK callback triggers a second n8n webhook. The real MCP Client reads a loopback fixture, Data Table upserts its value, and a read returns the single expected row. The SDK disconnects before replying to the worker. The suite requires a disconnect error and one callback and MCP read. It checks worker session counts and disposal failures across the suite.

### Directly connected tools

The suite also connects tools to Quasit through n8n's `ai_tool` inputs. The scripted provider checks the advertised names. The test checks actual calls at the destination and evaluates downstream output, pairing and worker usage. Each case checks the number of worker sessions and provider attempts, then waits for zero active sessions.

- **MCP Client Tool v1.2 and v1.3** each run with full and selected lists. In selected mode item 0 can read and item 1 can write. A separate attempt to write with only read permission must never reach the server. Two workflows block inside identically named calls on separate loopback servers. Releasing one before the other verifies that each receives its own answer.
- **Interruption and limits** cover cancellation during a pending MCP call and an oversized tool result. After cancellation or disconnection, the fixture waits for the HTTP response to close and reports whether it flushed or the client closed early. It then checks provider attempts, sessions and cleanup failures. A server flush alone cannot confirm client receipt. A separate loopback relay passes the TLS connection through to the worker. It disconnects after the MCP fixture records a simulated write, before the reply. The workflow must report an uncertain outcome with exactly one write and one connection.
- **Data Table Tool v1.1** uses static editor-generated `$fromAI` placeholders. Two items each upsert and read their own label. Replacing a write parameter with a `$json` expression must block both items before any session or write. A batch combining an upsert and `submit_response` must cause zero writes before the corrected submission.
- **Repair after a write** uses the connected parser and loopback Chat Model described above. The workflow must record one upsert, one repair and separate worker and repair usage. The suite counts individual Data Table subnode executions as well as inspecting persisted rows, since replaying an upsert could leave the same row count.

ACP Agent is installed for coexistence. The synthetic workflow expectations describe its v1-style output and pairing contract. No ACP inference service is started.
