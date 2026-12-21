---
id: configuration
---

# Configuration

## General configuration

There are plenty of settings you can adjust to your needs. Pingvin Share X can be configured in two ways:

### UI

You can change the settings in the UI (`/admin/config`)

### YAML file

You can set the configuration via a YAML file. If you choose this way, you won't be able to change the settings in the UI.

If you use Docker you can create a `config.yml` file based on the [`config.example.yaml`](https://github.com/smp46/pingvin-share-x/blob/main/config.example.yaml) and mount it to `/opt/app/config.yaml` in the container.

If you run Pingvin Share X without Docker, you can create a `config.yml` file based on the [`config.example.yaml`](https://github.com/smp46/pingvin-share-x/blob/main/config.example.yaml) in the root directory of the project.

---

### Environment variables

For installation specific configuration, you can use environment variables. The following variables are available:

#### Backend

| Variable                        | Default Value                                      | Description                                                                                                                                                        |
| ------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `BACKEND_PORT`                  | `8080`                                             | The port on which the backend listens.                                                                                                                             |
| `DATABASE_URL`                  | `file:../data/pingvin-share.db?connection_limit=1` | The URL of the database. See [Database](#database).                                                                                                                |
| `DIRECT_DATABASE_URL`           | `-`                                                | PostgreSQL only. Used for migrations and the seed instead of `DATABASE_URL`, e.g. when `DATABASE_URL` goes through a connection pooler. See [Database](#database). |
| `DATA_DIRECTORY`                | `./data`                                           | The directory where data is stored.                                                                                                                                |
| `CONFIG_FILE`                   | `../config.yaml`                                   | Path to the configuration file                                                                                                                                     |
| `CLAMAV_HOST`                   | `127.0.0.1` or `clamav` when running with Docker   | The IP address of the ClamAV server. See the [ClamAV docs](integrations.md#clamav) for more information.                                                           |
| `CLAMAV_PORT`                   | `3310`                                             | The port number of the ClamAV server.                                                                                                                              |
| `ALLOW_EXISTING_DATA_DIRECTORY` | `false`                                            | With PostgreSQL, start even if an empty database finds SQLite-era data in `DATA_DIRECTORY`. See [Database](#database).                                             |

#### Database

SQLite is used by default. To use PostgreSQL, set `DATABASE_URL` to a PostgreSQL URL, for example `postgresql://user:password@host:5432/pingvin-share`. Existing data is not moved to the new database. On a fresh PostgreSQL database, the backend refuses to start if `DATA_DIRECTORY` holds a SQLite database (`pingvin-share.db`) or share folders (`uploads/shares`); use an empty data directory, or set `ALLOW_EXISTING_DATA_DIRECTORY=true` to start anyway. Running several instances of Pingvin Share X against the same database is not supported.

If `DATABASE_URL` goes through PgBouncer in transaction pooling mode, add `pgbouncer=true` to it, e.g. `postgresql://user:password@pgbouncer:6432/pingvin-share?pgbouncer=true&connection_limit=10`. Without it Prisma's prepared statements clash and the backend won't start. Keep `connection_limit` at or below the PgBouncer pool size. Migrations shouldn't go through PgBouncer either, so set `DIRECT_DATABASE_URL` to the PostgreSQL server itself (without Docker, just run the migrate command against it). Session pooling works as is.

Without Docker, also run `npx prisma generate --schema prisma/postgresql/schema.prisma` after `npm install`, and start the backend with `npx prisma migrate deploy --schema prisma/postgresql/schema.prisma && npx prisma db seed && node dist/src/main`.

#### Frontend

| Variable  | Default Value           | Description                              |
| --------- | ----------------------- | ---------------------------------------- |
| `PORT`    | `3000`                  | The port on which the frontend listens.  |
| `API_URL` | `http://localhost:8080` | The URL of the backend for the frontend. |

#### Docker specific

Environment variables that are only available when running Pingvin Share X with Docker.

| Variable          | Default Value | Description                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TRUST_PROXY`     | `false`       | Whether Pingvin Share X is behind a reverse proxy. If set to `true`, the `X-Forwarded-For` header is trusted.                                                                                                                                                                                                                                                                   |
| `CADDY_DISABLED`  | `false`       | Configures if Pingvin Share X is starting built-in Caddy. If set to `true`, Caddy will not be started. If disabled, you must configure your reverse proxy to correctly map all paths. Refer to the [official Caddyfile](https://github.com/smp46/pingvin-share-x/blob/main/reverse-proxy/Caddyfile) for guidance.                                                               |
| `PUID` and `PGID` | `1000`        | The user and group ID of the user who should run Pingvin Share X inside the Docker container and owns the files that are mounted with the volume. You can get the `PUID` and `GUID` of your user on your host machine by using the command `id`. For more information see [this article](https://docs.linuxserver.io/general/understanding-puid-and-pgid/#using-the-variables). |
