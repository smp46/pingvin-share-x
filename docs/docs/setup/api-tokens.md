---
id: api-tokens
---

# API tokens

API tokens let scripts and tools use your account without a browser session. They are personal,
scoped and revocable.

## Creating a token

Open **Account → API tokens → Create token**, pick a name, the scopes it needs and optionally an
expiry in days. The secret (`pvx_…`) is shown once — store it right away, it cannot be recovered.
Only a hash is kept in the database.

| Scope          | Grants                                                    |
| -------------- | --------------------------------------------------------- |
| `shares:read`  | List your shares and download their files                 |
| `shares:write` | Create, modify and delete shares, upload files            |
| `admin`        | Admin-only endpoints (requires an admin account)          |

Revoking a token takes effect immediately.

## Using a token

Send it as a bearer token:

```bash
curl -H "Authorization: Bearer $TOKEN" https://your-host/api/users/me
```

Cookie sessions keep working as before, so a request with both is fine.

## Uploading a file

```bash
API=https://your-host/api
AUTH="Authorization: Bearer $TOKEN"

# 1. create the share (id must be base64-safe, size is in bytes)
curl -X POST -H "$AUTH" -H "Content-Type: application/json" \
  -d '{"id":"backup01","expiration":"7-days","size":1048576,"recipients":[]}' \
  "$API/shares"

# 2. reserve the file (the id must be a UUID)
FILE_ID=$(uuidgen)
curl -X POST -H "$AUTH" -H "Content-Type: application/json" \
  -d "{\"id\":\"$FILE_ID\",\"name\":\"backup.tar.gz\",\"totalChunks\":1}" \
  "$API/shares/backup01/files/upload-init"

# 3. send the chunks in order (chunk size comes from GET $API/configs)
curl -X POST -H "$AUTH" -H "Content-Type: application/octet-stream" \
  --data-binary @backup.tar.gz \
  "$API/shares/backup01/files?id=$FILE_ID&name=backup.tar.gz&chunkIndex=0&totalChunks=1"

# 4. finish
curl -X POST -H "$AUTH" "$API/shares/backup01/complete"
```

Downloading a file: `GET $API/shares/:shareId/files/:fileId`.

## OpenAPI

Swagger UI is not mounted by default. Set `ENABLE_SWAGGER=true` to expose it at `/api/swagger`; the
Bearer auth scheme is available there to try endpoints out.
