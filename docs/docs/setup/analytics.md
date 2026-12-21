---
id: analytics
---

# Usage analytics

Pingvin Share X can send one anonymous report per day to a collector run by the maintainer. It is **off by default**. Nothing leaves your server until an admin turns it on.

I added it to answer two questions I can't answer today: how many instances are actually running, and which options people use. The answers decide what gets tested and which settings are safe to rework.

## Turning it on or off

The admin is asked once, with "Enable" and "No thanks" given equal weight:

- On a fresh install, the admin intro page shows a consent card.
- On an existing instance, the admin sees a one-time notice with the same card. Dismissing it counts as "No thanks".
- At any time, go to `/admin/config/analytics` and flip the toggle. The same page has a preview button and shows when the last report was sent.
- With a `config.yaml`, set `analytics.enabled: true` (or `false`). If the key is missing from the file, analytics stays off. Removing the key later turns it off again.

```yaml
analytics:
  enabled: true
```

When you use a `config.yaml`, the consent card and the toggle are read-only and tell you to edit the file.

Turning analytics off deletes the random instance ID. Turning it on again creates a new one, so the collector can't link the two periods.

## What is sent

The report is JSON, sent by the backend to the collector. Your browser never contacts the collector. These are the fixed fields:

| Field                   | Values                                                    | Meaning                                                                               |
| :---------------------- | :-------------------------------------------------------- | :------------------------------------------------------------------------------------ |
| `uuid`                  | random UUIDv4                                             | Instance ID. Generated when you enable analytics. Not derived from anything on your machine. |
| `schema`                | `1`                                                       | Version of this report format.                                                        |
| `consent`               | `1`                                                       | Version of the consent you agreed to. It only changes when a new kind of data is added, and you are asked again. |
| `version`               | for example `2.4.0`, or `0.0.0-unknown`                   | Pingvin Share X version. Falls back to `0.0.0-unknown` if the version can't be read.  |
| `install`               | `docker`, `other`                                         | Whether you run the Docker image.                                                     |
| `arch`                  | `x64`, `arm64`, `other`                                   | CPU architecture.                                                                     |
| `database`              | `sqlite`, `postgres`                                      | Database type, taken from the scheme of `DATABASE_URL`. The URL itself is never sent. |
| `config_source`         | `ui`, `yaml`                                              | Whether settings come from the admin UI or a `config.yaml`.                           |
| `clamav`                | `true`, `false`                                           | Whether a ClamAV server was reachable.                                                |
| `config`                | object of `"<category>.<name>": true/false`               | See [Config map](#config-map).                                                        |
| `users`                 | count bucket                                              | Number of users.                                                                      |
| `totp_users`            | count bucket                                              | Number of users with two-factor authentication.                                       |
| `active_shares`         | count bucket                                              | Shares that haven't expired, including shares set to never expire.                    |
| `active_reverse_shares` | count bucket                                              | Reverse share links that haven't expired and still have uses left.                    |
| `storage_used`          | `<1GB`, `1-10GB`, `10-100GB`, `100GB-1TB`, `>1TB`        | Total size of stored files.                                                           |

Count buckets are `0`, `1`, `2-5`, `6-10`, `11-50`, `51-200`, `201-1000` and `1000+`. Exact counts are never sent.

The report contains no hostnames, URLs, email addresses, usernames, file names, file types or share contents.

### Config map

`config` holds one entry for each setting on the configuration page, except the child settings described below. The value is `true` when the setting differs from its default and `false` when it doesn't. The value you set is never sent, only the fact that you changed it.

Child settings of a feature are never sent, only whether the feature is turned on. This covers S3, SMTP, LDAP, each OAuth provider, legal, Redis and the custom password policy. Email templates are never sent either, but two behaviour toggles are kept: `email.sendHtmlEmails` and `email.shareRecipientsReplyToCreator`. So `smtp.enabled: true` shows that SMTP is on, and the host, port, username and password are not in the report. `cache.redis-url`, the password rules such as `security.minLength` and the `oauth.*` options outside the provider toggles are left out the same way.

Toggles like `s3.enabled`, `smtp.enabled`, `ldap.enabled`, `legal.enabled` and `oauth.github-enabled` show which features are in use. `appearance.customCss` is a plain true or false, and the CSS is never sent.

Three categories are left out of the map: `internal` (it holds a random signing secret), `initUser` (the first admin account) and `analytics`.

New settings in future releases appear in the map without a schema change.

### Example

This is a shortened example. The real `config` object lists every setting.

```json
{
  "uuid": "3f0c8a52-9d1e-4b7a-8c64-2e5b1a9f7d30",
  "schema": 1,
  "consent": 1,
  "version": "2.4.0",
  "install": "docker",
  "arch": "arm64",
  "database": "sqlite",
  "config_source": "ui",
  "clamav": false,
  "config": {
    "general.appName": true,
    "general.defaultLanguage": false,
    "security.allowRegistration": false,
    "appearance.customCss": false,
    "smtp.enabled": true,
    "s3.enabled": false,
    "oauth.github-enabled": false
  },
  "users": "2-5",
  "totp_users": "1",
  "active_shares": "6-10",
  "active_reverse_shares": "0",
  "storage_used": "<1GB"
}
```

## Preview the exact report

The consent card and the analytics config page both have a "Show exactly what is sent" button. It shows the JSON the server would send right now, with a placeholder UUID if you haven't enabled analytics yet.

## When it sends

- At most once a day, from the backend.
- Each instance gets a random time of day when it's enabled, rounded to a 15 minute mark, so reports don't all arrive at once.
- There is no report on startup, and no retry. If a send fails, the instance waits for the next day.
- Failures are logged at `debug` level only.

## Environment switches

These work on every install, even when an admin has enabled analytics.

| Variable                | Effect                                                                                           |
| :---------------------- | :----------------------------------------------------------------------------------------------- |
| `PV_DISABLE_ANALYTICS`  | Set to `true` to stop all reports, including the first. The admin UI shows "Disabled by environment". |
| `DO_NOT_TRACK`          | Set to `1` for the same effect as `PV_DISABLE_ANALYTICS`.                                        |
| `PV_ANALYTICS_LOG_ONLY` | Set to `true` to write each report to the backend log instead of sending it.                     |
| `PV_ANALYTICS_URL`      | Overrides the collector URL. Useful for testing your own collector.                              |

See [Environment variables](configuration.md#environment-variables).

## What the collector stores

Reports go to `https://analytics.pingvinsharex.org/v1/report`, which is a small Cloudflare Worker.

- It doesn't store your IP address and doesn't log requests.
- It records the country of the request, as reported by Cloudflare.
- It rejects reports that don't match the format above.
- It deletes an instance's entry 60 days after its last report.
- Only aggregates are public. Any group with fewer than 5 instances is shown as `<5`.

The public dashboard is at `https://analytics.pingvinsharex.org`. The collector source is at <!-- TODO: collector repo -->. It is derived from the [Home Assistant analytics collector](https://github.com/home-assistant/analytics.home-assistant.io) (Apache-2.0).

The numbers only cover instances that opted in, so read them as "of the instances that report".
