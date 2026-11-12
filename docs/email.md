# Account email delivery

GedFlow can send account verification, password-reset and email-change messages
through SMTP (including Plesk mailboxes) or a configurable HTTP email endpoint.
Better Auth creates and validates the tokens; the transport only delivers the
message. No database migration is needed.

## Configure the server

Set these variables in the server environment or the ignored
`apps/server/.env`. See [the example](../apps/server/.env.example).

| Variable                             | Purpose                                                                                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `GEDFLOW_EMAIL_ENDPOINT`             | Absolute URL accepting a JSON POST. HTTPS is required when `NODE_ENV=production`.                                                          |
| `GEDFLOW_EMAIL_FROM`                 | Sender email address authorized by the delivery provider, for example `accounts@example.com`. Required for SMTP and HTTP delivery.         |
| `GEDFLOW_EMAIL_API_KEY`              | Optional server-side bearer credential sent in the Authorization header.                                                                   |
| `GEDFLOW_EMAIL_REQUIRE_VERIFICATION` | `true` requires verification before sign-in. Defaults to `false`, preserving access for existing accounts. Requires configured delivery. |

Restart the API after changing the configuration. Set `BETTER_AUTH_URL` to the
public API origin and `CORS_ORIGIN` to the public web origin; generated links and
allowed return addresses use these settings. Never put delivery credentials into
`VITE_*` variables or commit a populated environment file.

Without configured delivery, normal password login remains available.
Password-reset delivery, verification actions and email changes are disabled.
Partial configuration, or required verification without delivery, stops startup
with a configuration error rather than locking users out silently.

## SMTP with Plesk

Use the outgoing mail server hostname shown in Plesk, the **full email address**
as username and that **mailbox's password**, rather than your Plesk administrator
login. See [Plesk's mail account guide](https://docs.plesk.com/en-US/obsidian/quick-start-guide/plesk-functionality-explained/managing-mail-accounts.74403/).

```dotenv
GEDFLOW_EMAIL_FROM=accounts@example.com
GEDFLOW_SMTP_HOST=mail.example.com
GEDFLOW_SMTP_PORT=587
GEDFLOW_SMTP_SECURITY=starttls
GEDFLOW_SMTP_USER=accounts@example.com
GEDFLOW_SMTP_PASSWORD="replace-with-your-mailbox-password"
GEDFLOW_EMAIL_REQUIRE_VERIFICATION=false
```

Replace the example hostname with your actual mail server. Port 587 requires
STARTTLS and must be enabled for submission in Plesk and reachable through the
firewall. Alternatively, set port `465` and security `tls` for encryption from
the start. See [Plesk's SMTP connection settings](https://support.plesk.com/hc/en-us/articles/12389288294551-Unable-to-connect-or-to-send-emails-from-an-email-account-hosted-in-Plesk-check-the-outgoing-SMTP-server-settings-and-try-again).

| Variable | Purpose |
| --- | --- |
| `GEDFLOW_SMTP_HOST` | Mail server hostname, without a URL scheme or credentials. |
| `GEDFLOW_SMTP_PORT` | SMTP port. Defaults to 587 for STARTTLS or 465 for TLS. |
| `GEDFLOW_SMTP_SECURITY` | `starttls` or `tls`. Defaults to TLS for port 465, STARTTLS otherwise. |
| `GEDFLOW_SMTP_USER` | Mailbox username; use the complete email address for Plesk. |
| `GEDFLOW_SMTP_PASSWORD` | Mailbox password, kept in the server environment only. |

Leave `GEDFLOW_EMAIL_ENDPOINT` unset when using SMTP. Configuring both transports
or incomplete SMTP credentials stops startup with a configuration error. Use a
mail hostname with a valid TLS certificate; certificate validation stays enabled.
SMTP connections and socket inactivity time out after ten seconds. Credentials,
message contents and authentication links are not logged by the SMTP transport.
SMTP acceptance confirms handoff to the mail server, not arrival in the inbox.

## HTTP endpoint contract

For HTTP delivery, set `GEDFLOW_EMAIL_ENDPOINT`, `GEDFLOW_EMAIL_FROM` and optionally
`GEDFLOW_EMAIL_API_KEY`. Leave all `GEDFLOW_SMTP_*` variables unset.

The server sends `Content-Type: application/json` and, when a key is configured,
`Authorization: Bearer <key>`:

```json
{
  "from": "accounts@example.com",
  "to": "recipient@example.com",
  "subject": "Verify your email address - GedFlow",
  "text": "Plain-text message including the authentication link",
  "html": "HTML message including the authentication link"
}
```

Any 2xx response means the message was accepted for delivery. The response body
is ignored. Redirects are rejected, requests time out after ten seconds, and
failed requests are not automatically retried to avoid duplicate messages.
Provider response bodies, credentials and authentication URLs are not included
in delivery errors. The endpoint should also avoid logging tokens from message
bodies. Providers with different payloads need an adapter implementing this contract.

The payload also includes an `attachments` array for the embedded logo. HTTP
adapters must forward these entries as inline attachments, preserving `filename`,
`contentType`, `cid`, `contentDisposition: "inline"`, `encoding: "base64"` and
the base64 `content`. The HTML references the logo as `cid:gedflow-logo@gedflow`.
SMTP delivery handles this directly through Nodemailer.

## User flows

Account messages use the GedFlow homepage palette, a responsive HTML layout with
inline styles, a prominent action button, a copyable fallback link and a plain-text
alternative. The green GedFlow logo is an embedded PNG with a Content-ID reference,
so no remote images or fonts are loaded. They show the one-hour link lifetime.

- New accounts receive a verification link when delivery is enabled. Users can
  resend it from Account; unverified users blocked at sign-in can request another
  using their email address. Existing sessions are not forcibly removed by
  enabling required verification; future sign-ins require it.
- **Forgot password?** opens `/reset-password`. Requests receive the same
  acknowledgement whether an address exists or not. The email opens a form for
  entering and confirming a new password. Reset links expire after one hour and
  cannot be reused. Successful reset revokes existing sessions.
- Account email edits send a confirmation link to the new address. The current
  address stays active until the link is confirmed. This does not bypass Better
  Auth's recent-session requirement for sensitive actions.
- Verification links also expire after one hour. Users can request a new one if
  needed. Email verification does not automatically sign a user in.

`GET /api/auth-capabilities` exposes only four booleans so the UI can show the
available actions. It never returns the endpoint, sender, credential or tokens.

## Verify a deployment

First configure delivery to a test mailbox or local development receiver. Create
a synthetic account and check verification, password reset, confirmation of a
new email address and the provider's delivery status. Do not enable required
verification until delivery works. A 2xx response from the endpoint confirms
acceptance, not arrival in the recipient's inbox.

Automated checks use simulated SMTP and HTTP transports and an isolated test database;
they never contact a real mail server:

```sh
bun test apps/server/tests/auth-email.test.ts apps/server/tests/auth-email-flows.test.ts --timeout 30000
```
