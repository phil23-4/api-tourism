# Privacy, Consent, and Data Subject Rights

**Status:** Technical privacy controls and operator procedures implemented in
Bundle E (2027-01-01, PR #107). Formal legal review, Data Protection Officer sign-off,
controller registration/licensing, processor agreements, and publication of a
public privacy notice remain operator/counsel actions. This document is
engineering and operational guidance, not legal advice.

**Primary legal framework:** Zimbabwe's Cyber and Data Protection Act
[Chapter 12:07] (Act No. 5 of 2021, commenced 3 December 2021, re-gazetted
11 March 2022) and the Postal and Telecommunications Regulatory Authority of
Zimbabwe (POTRAZ) consent guideline CDPG 4 of 2024. See
[External legal sources](#external-legal-sources).

Related documents: [SECURITY_REVIEW.md](./SECURITY_REVIEW.md),
[CONFIGURATION.md](./CONFIGURATION.md), [OPERATIONS.md](./OPERATIONS.md),
[API.md](./API.md), and [PRODUCTION_READINESS.md](./PRODUCTION_READINESS.md).

## 1. Roles and accountability

The organisation deploying this API is the **data controller** for the personal
information it processes. The repository supplies the technical controls,
retention configuration, audit trail, and DSAR tooling; the controller must:

- publish a clear privacy notice describing the processing in this document,
  the identity and contact details of the controller/DPO, and how to exercise
  rights;
- determine whether controller registration/licensing or DPO appointment is
  required under the Act and the 2024 regulations, and complete it before
  launch;
- put written data-processing agreements in place with the processors listed
  in [Processors and cross-border processing](#processors-and-cross-border-processing);
- complete a data protection impact assessment for any new high-risk
  processing, and review this document with legal counsel;
- operate the data-subject request queue and record decisions, legal holds,
  and exceptions.

The software applies least-privilege authorization, audit events, encryption
in transit, managed secret injection, and the retention controls below. Audit
events support accountability (Act s.24); the public openness obligation
(s.23) is satisfied by the controller's published privacy notice.

## 2. Personal data inventory

| Category | Examples held by the API | Purpose / basis | Where stored | Retention and erasure behaviour |
| --- | --- | --- | --- | --- |
| Account identity | username, email, bcrypt password hash, role, email verification, timestamps, notification preferences | Service contract, account security, legal/audit obligations | `users` | Active for the account lifecycle; normal delete is soft-delete for `DELETED_RETENTION_DAYS` (default 90), then purge. Approved DSAR erasure skips the waiting period. |
| Profile and contacts | first/last name, age, phone/email contacts, social handles, emergency contacts, profile photo | Service delivery and user-provided profile | `profiles`, Cloudinary | Purged with the account; Cloudinary assets removed by the purge. Export includes the profile data. |
| Bookings and financial records | bookings, departure/party details, notes, payments, refunds, invoices, credit notes, payouts, payout accounts, ledger links | Contract performance, payment processing, accounting/tax and dispute obligations | `bookings`, `payments`, `refunds`, `invoices`, `creditnotes`, `payouts`, `payoutaccounts`, `ledgerentries` | Retained after erasure where required for accounting, tax, fraud prevention, or legal claims; account identity is anonymized. Confirm the statutory period with counsel. |
| Reviews and reports | review text/rating, author snapshot, moderation state, reports made by the user | Service/review integrity and moderation | `reviews`, `reviewreports` | Reviews may be retained with anonymous "Deleted user" attribution after DSAR erasure; reports made by the user are removed on erasure. |
| Saved discovery | favourites, wishlists, itineraries, recently viewed history, guide profile | User-requested personalization or guide self-service | `favourites`, `wishlists`, `itineraries`, `recentlyviewed`, `guideprofiles` | Deleted on approved DSAR erasure. |
| Marketing consents | purpose, status, policy version, source, grant/withdraw timestamps, history | Consent and compliance evidence (Act s.17 and consent guideline) | `consentrecords` | Current record plus full history are retained as evidence of consent/withdrawal; no automatic TTL. |
| Privacy requests | request type/status, timestamps, due date, reason, decision, decision note, processor, outcome | Legal compliance and accountability | `privacyrequests` | TTL on `expireAt`: `PRIVACY_REQUEST_RETENTION_DAYS` (default 1,095 days). |
| Notifications and outbox | recipient email/phone, rendered payload data, delivery status, retry metadata | Transactional delivery or consented marketing | `notifications`, `announcementdeliveries` | Deleted on approved DSAR erasure; operational retries are driven by the notification worker. Operators should include any remaining delivered outbox rows in their periodic disposal schedule. |
| Support communications | requester name/email/phone, subject/body, customer-visible messages, internal support notes | Customer service and legal-claims handling | `supporttickets`, `supportmessages` | Linked tickets and messages are deleted on approved DSAR erasure unless a legal hold is recorded and the request is rejected/deferred. Internal-only messages are not included in the access export. |
| Audit and security records | actor id/role, action, resource id, request id, metadata, IP-related security events; hashed throttle/rate-limit keys, session user-agent/IP metadata | Security, abuse prevention, accountability | `auditevents`, `auththrottles`, `ratelimitcounters`, `tokens`, `mfacredentials` | Audit TTL is `AUDIT_RETENTION_DAYS` (default 365). Sessions, MFA secrets, and challenges are removed on erasure. Audit events are retained, with the actor id becoming pseudonymous after anonymization. |
| Operational exports | generated export files and metadata | Operator reporting | `exportjobs`, GridFS `exports` | Files expire after `EXPORT_RETENTION_DAYS` (default 7); DSAR access exports are returned directly and are not stored as a bundle. |
| Webhook records | provider event ids, payloads, delivery attempts, receiver URLs | Payment integrity and integration delivery/retries | `webhookevents`, `outboundwebhooks`, `outboundwebhookdeliveries` | Provider id retention is `PAYMENT_WEBHOOK_RETENTION_DAYS` (default 90); outbound delivery retention is `OUTBOUND_WEBHOOK_RETENTION_DAYS` (default 90). Receivers are separate controllers/processors and need their own retention. |
| Backups | encrypted MongoDB archives and PITR history | Disaster recovery and business continuity | Backup storage per deployment | Governed by the backup policy in [OPERATIONS.md](./OPERATIONS.md#backups-and-disaster-recovery); backups age out on the operator's retention schedule. If a restore is required, reapply erasure/consent state before serving traffic. |

Passwords, bearer/refresh tokens, MFA secrets and recovery-code hashes,
idempotency keys, provider authorization codes, and other users' records are
excluded from the DSAR access export. The export is deliberately allow-listed
in `privacy.service.js`.

## 3. Consent records

The API records consent per user and purpose in `consentrecords` with a unique
`{user, purpose}` record and an append-only `history` array containing the
status, policy version, source, and timestamp. The current policy version is
`2027-01-01` (`src/config/privacy.js`). Consent changes also write
`consent.granted` / `consent.withdrawn` audit events.

Supported purposes:

- `marketing_email` — promotional email/announcements. This is the active
  marketing channel and is mirrored into `notificationPreferences.marketing`,
  which is the audience predicate used by announcement campaigns.
- `marketing_sms` and `marketing_whatsapp` — reserved consent purposes for
  those marketing channels. The API records and withdraws them, but no
  marketing SMS/WhatsApp campaign currently sends to them. Transactional
  booking messages remain governed by the service/contract basis and channel
  preferences.

Sources are server-controlled: `account_settings` (privacy consent API),
`notification_preferences` (PATCH notification preferences),
`unsubscribe_link` (signed one-time unsubscribe), `erasure` (approved erasure),
`legacy_opt_in` (pre-ledger opt-ins), and `admin`.

Endpoints (all require bearer authentication and are rate-limited):

| Method and path | Behaviour |
| --- | --- |
| `GET /v1/privacy/consents` | Returns the current state and history for every purpose, plus the policy version. A legacy marketing opt-in with no ledger record is shown as `legacy_opt_in` evidence until the backfill migration has run. |
| `PUT /v1/privacy/consents/:purpose` | Body `{ "granted": true \| false }`. Idempotent when the status is unchanged; otherwise records a history entry, mirrors `marketing_email` into notification preferences, and audits the change. |

Consent can be withdrawn at any time without affecting the lawfulness of prior
processing. Withdrawing `marketing_email` removes the user from future
announcement audiences; it does not stop transactional messages necessary to
perform the booking contract. A signed unsubscribe link for the `marketing`
scope records the same withdrawal with source `unsubscribe_link`; the `all`
scope withdraws all three marketing purposes.

Legacy users who opted in before this ledger existed are backfilled by
`migrations/20270101000100-backfill-marketing-consent.js`. It is idempotent and
never overwrites an existing consent record. Deploy order: apply the tracked
migration (`yarn migrate up`) with the release; announcement sending remains
compatible both before and after the backfill because it reads the mirrored
preference.

## 4. Data-subject rights and DSAR procedure

The API supports the following rights. A request made outside the API (email,
phone, or support ticket) must be verified by the operator and handled within
the same procedure; do not rely on an unauthenticated caller's claim of
identity.

| Right | Route / mechanism | Notes |
| --- | --- | --- |
| Access and portability | `POST /v1/privacy/access-requests` | Authenticated subject receives a machine-readable JSON bundle (`formatVersion: "1.0"`) and a completed `access` request record. Response is `Cache-Control: private, no-store` with an attachment filename. |
| Rectification | `PATCH /v1/profiles/...`, `PATCH /v1/users/...`, or an admin correction | Profile/account data can be corrected through the existing profile and user endpoints; audit events record administrative changes. |
| Erasure | `POST /v1/privacy/erasure-requests` then an admin decision | Requires the current password and an MFA code when MFA is enabled, plus `confirm: true`. One pending erasure request per account. An admin with `privacy.manage` approves or rejects it. |
| Withdraw consent / object to marketing | `PUT /v1/privacy/consents/:purpose`, notification preferences, or a signed unsubscribe link | Takes effect for future marketing sends immediately. |
| Restriction / other requests | Contact the controller's DPO/privacy channel | No separate automated restriction flag exists in this release; the controller must assess and record the response. |
| Complaint | POTRAZ (the Data Protection Authority) | The controller's privacy notice should publish the DPO and complaint route. |

### Access export

`POST /v1/privacy/access-requests` builds the bundle synchronously from the
caller's own records, writes a completed `privacyrequests` row with
`exportFormatVersion`, records the `privacy.access_requested` audit event, and
returns:

```json
{
  "status": "success",
  "request": { "id": "…", "type": "access", "status": "completed", "dueAt": "…", "expireAt": "…" },
  "data": {
    "generatedAt": "…",
    "formatVersion": "1.0",
    "subjectId": "…",
    "account": {},
    "profile": {},
    "bookings": [],
    "payments": [],
    "refunds": [],
    "invoices": [],
    "creditNotes": [],
    "payouts": [],
    "payoutAccounts": [],
    "reviews": [],
    "reviewReports": [],
    "favourites": [],
    "wishlists": [],
    "itineraries": [],
    "recentlyViewed": [],
    "guideProfile": null,
    "notifications": [],
    "announcementDeliveries": [],
    "depositSchedules": [],
    "promoRedemptions": [],
    "approvalRequests": [],
    "supportTickets": [],
    "supportMessages": [],
    "consents": { "policyVersion": "2027-01-01", "consents": [] },
    "privacyRequests": [],
    "sessions": [],
    "mfa": null,
    "auditEvents": []
  }
}
```

`sessions` contains only metadata (user agent, IP, timestamps, expiry) and
never token values. `auditEvents` is capped at the latest 500 events where the
subject was the actor or the event's resource is the user. The current access
request is recorded after the bundle is assembled and appears in later
requests' `privacyRequests` lists; its id is returned in the response.

The export is not an asynchronous operator export and does not create a
downloadable GridFS file, so there is no retained export bundle to expire.
Internal-only support messages and other users' data are excluded.

### Erasure request workflow

1. The authenticated subject calls `POST /v1/privacy/erasure-requests` with
   `{ "currentPassword": "…", "mfaCode": "…", "confirm": true, "reason": "…" }`.
   The API reauthenticates the password (and MFA when enrolled), rejects
   duplicate pending erasure requests (`409 PRIVACY_REQUEST_PENDING`), and
   records a pending request with a `dueAt` target based on
   `PRIVACY_REQUEST_DUE_DAYS` (default 30 days).
2. The subject can list their own requests (`GET /v1/privacy/requests`), read
   one (`GET /v1/privacy/requests/:requestId`), or cancel a pending request
   (`POST /v1/privacy/requests/:requestId/cancel`). Ownership is enforced by
   user id; another user sees `404 PRIVACY_REQUEST_NOT_FOUND`.
3. An operator with `privacy.read` reviews requests through
   `GET /v1/admin/privacy/requests` and
   `GET /v1/admin/privacy/requests/:requestId`. An operator with
   `privacy.manage` calls
   `POST /v1/admin/privacy/requests/:requestId/decision` with
   `{ "decision": "approve" | "reject", "note": "…" }`.
   Approval is final and performs erasure; rejection keeps the account and
   records the reason. Reject/defer where a legal hold, open payment dispute,
   or other statutory retention duty applies, and record that basis in the
   note.
4. Approval runs the existing deletion guards:
   - a user with reviews is soft-deleted and immediately purged/anonymized;
     the username/email/password are replaced and the profile is removed;
   - a user with no reviews has the user and profile removed;
   - sessions, MFA credentials/challenges, unsubscribe tokens, notifications,
     favourites, wishlists, itineraries, recently viewed, guide profile,
     submitted review reports, support tickets, and customer support messages
     for the account are removed;
   - review author snapshots attributed to the account become
     `"Deleted user"`;
   - all marketing consents are withdrawn with source `erasure`;
   - financial/accounting records, review content, audit events, and the
     privacy request record are retained under the retention exceptions in
     [Retention schedule](#5-retention-schedule). Account identifiers are
     removed or anonymized, but retained invoices and free-text notes may still
     contain billing/contact details required for accounting or dispute
     handling; apply the legal basis and data-minimisation review to those
     fields.
   - if the subject is the last active role manager, the existing role-manager
     guard rejects the request; the operator must transfer that role first.
5. The request is marked `completed` with `decision: "approved"`, the
   processing admin, timestamps, and an `outcome` such as
   `{ "anonymized": true, "purgedCount": 1, "deletionBatchId": "…" }`.
   `privacy.request_approved` and `privacy.erasure_completed` audit events
   record the outcome. A rejected request records `privacy.request_rejected`;
   a user cancellation records `privacy.request_cancelled`.

Normal self-service deletion retains the restorable soft-delete period for
`DELETED_RETENTION_DAYS`; an approved DSAR erasure intentionally uses
`retentionDays: 0` for the purge. Backups are not rewritten in place: the
operator must prevent a restore from resurrecting an erased account, or
reapply the erasure after a restore, and document that in the restore record.

## 5. Retention schedule

Configuration is validated in `src/config/config.js`; defaults are shown in
[CONFIGURATION.md](./CONFIGURATION.md). Retention is enforced by TTL indexes,
the worker jobs, and on-request erasure:

| Data or record | Setting (default) | Enforcement |
| --- | --- | --- |
| Soft-deleted users/content | `DELETED_RETENTION_DAYS` (90) | `purge-deleted` worker job; approved DSAR erasure bypasses this wait. |
| Audit events | `AUDIT_RETENTION_DAYS` (365) | `expireAt` TTL index on `auditevents`; policy updates recalculate expiry. |
| Privacy request records | `PRIVACY_REQUEST_RETENTION_DAYS` (1095) | `expireAt` TTL index on `privacyrequests`. |
| DSAR response target | `PRIVACY_REQUEST_DUE_DAYS` (30) | `dueAt` on each request; operators monitor the admin queue. |
| Operational export files | `EXPORT_RETENTION_DAYS` (7) | Export worker/expiry handling. |
| Payment webhook replay records | `PAYMENT_WEBHOOK_RETENTION_DAYS` (90) | TTL on `webhookevents` and webhook job cleanup. |
| Outbound webhook deliveries | `OUTBOUND_WEBHOOK_RETENTION_DAYS` (90) | Delivery retention handling in the outbound-webhook worker. |
| Unsubscribe links | `UNSUBSCRIBE_TOKEN_MINUTES` (60) | Single-use, short-lived signed tokens and TTL on `unsubscribetokens`. |
| Auth throttles and rate-limit counters | Policy/limiter windows | TTL fields (`auththrottles.expiresAt`, `ratelimitcounters.resetAt`). |
| Consent records | No automatic TTL | Kept as evidence while the controller needs to demonstrate consent; withdraw/tombstone on erasure. |
| Financial records | Statutory period (counsel to confirm) | Retained after erasure for legal/tax/dispute obligations; no automatic TTL. |
| Support communications | No automatic TTL | Deleted on approved erasure unless a recorded legal hold/deferral applies; operator should schedule disposal of non-hold records. |
| Profile media and other Cloudinary assets | `MEDIA_ORPHAN_GRACE_HOURS` (24) for unreferenced assets | Profile assets are removed on purge; orphan media cleanup deletes unreferenced assets after the grace period. |
| Backups and PITR | Operator backup policy | Encrypted archives and PITR age out per the backup retention schedule; reapply erasure after any restore. |

The controller must confirm legal retention periods (especially tax,
accounting, and dispute limitation periods) with counsel and update this
table if a different period applies. Consent evidence, audit records, and
financial records are deliberately retained where the Act permits processing
for legal compliance and the establishment, exercise, or defence of legal
claims.

## 6. Security safeguards and breach response

- The repository-level controls are reviewed in
  [SECURITY_REVIEW.md](./SECURITY_REVIEW.md): bearer-only JWT auth, rotating
  refresh sessions, MFA for admins in production, bcrypt password hashing,
  least-privilege permissions, rate limits, upload byte validation, CORS
  allowlists, trusted-proxy checks, TLS/ALB hardening, secret-store
  injection, and audit logging.
- Personal data is encrypted in transit by the managed HTTPS edge and at rest
  by the managed MongoDB/storage platform. Backups are AES-256-GCM encrypted
  per the backup policy. Cloudinary and payment/messaging providers are
  external processors and must be covered by written agreements and their own
  security terms.
- Monitor `/ready`, `/metrics`, job heartbeats, and Alertmanager as described
  in [OPERATIONS.md](./OPERATIONS.md). On a suspected personal-data breach:
  1. contain and preserve evidence; do not delete logs or rotate evidence away;
  2. assess the risk to data subjects and record the facts, affected data,
     likely consequences, and remedial actions;
  3. notify the Data Protection Authority (POTRAZ) and affected data subjects
     without undue delay where the Act requires it (s.19–20), following
     counsel's advice on the statutory timing and content;
  4. rotate compromised credentials per the credential rotation runbook, fix
     the cause, and record the post-incident review.
- The controller must keep an incident/breach register and identify the DPO
  or accountable owner and the Authority notification contact before launch.

## 7. Processors and cross-border processing

The deployment may send personal data to the following processors/recipients.
The controller must verify the actual subprocessors enabled in its
environment, sign the required data-processing terms, and assess cross-border
transfer safeguards under the Act:

| Recipient | Data / purpose | When enabled |
| --- | --- | --- |
| Managed MongoDB host and backup storage (e.g. AWS Atlas/S3) | account, transaction, audit and backup data | Always in production |
| Cloudinary | profile and content images | When uploads are enabled |
| Stripe / Paynow | payment, refund, payout and billing data | When payment rails are enabled |
| SMTP/Mailtrap, Twilio, Meta WhatsApp | email/SMS/WhatsApp delivery content and recipient contact data | When each channel is enabled |
| Sentry, OpenTelemetry collector | application errors/traces and correlated identifiers | When observability is enabled |
| Redis, if configured | rate-limit/cache/session-listing data | When `REDIS_URL` is set |

Production configuration validates that mock providers are disabled and that
secrets come from the managed secret store. Do not enable a processor or add
a new data field without reviewing this inventory, the processor agreement,
the retention schedule, and any cross-border transfer requirement.

## 8. Compliance mapping (technical evidence)

This table maps the Act's duties and rights to repository controls; it is not
a legal opinion and does not replace the controller's own compliance review.

| CDPA provision | Technical control / evidence |
| --- | --- |
| s.13 duties: lawfulness, fairness, transparency, purpose limitation, minimisation, accuracy, storage limitation, security | Data inventory and retention schedule above; allow-listed DSAR export; validated input schemas; admin/profile rectification; TTL/purge jobs; [SECURITY_REVIEW.md](./SECURITY_REVIEW.md). |
| s.14 data-subject rights | Access export, erasure request/decision workflow, consent withdrawal, profile rectification, ownership checks, audit events; `tests/integration/privacy.test.js`. |
| s.15–16 disclosures | Controller privacy notice (operator action); this document supplies the processing inventory, recipients, and retention facts to include. |
| s.17 authority to process | Consent ledger with policy version/source/history and withdrawal; contract/legal-basis sections in the inventory; mock/placeholder production guards. |
| s.18 security | Auth/session/MFA controls, RBAC, rate limits, upload validation, TLS/proxy hardening, secret management, encrypted backups; see [SECURITY_REVIEW.md](./SECURITY_REVIEW.md). |
| s.19–20 breach notification | Monitoring/alerting and the breach-response steps above; controller incident register and DPO/contact details remain operator tasks. |
| s.23 openness | Controller's published privacy notice; [PRIVACY.md](./PRIVACY.md) provides the source material. |
| s.24 accountability | Audit trail, consent evidence, privacy-request records and decisions, DSAR test coverage, and this documentation. |
| Consent guideline CDPG 4 of 2024 | Explicit per-purpose consent, server-controlled sources, idempotent changes, policy versioning, complete history, and easy withdrawal; the controller must ensure its public consent wording is specific, informed, and unambiguous. |

Operator/legal open items before launch:

- [ ] Publish the public privacy notice and DPO/privacy contact channel.
- [ ] Confirm controller registration/licensing and DPO-appointment duties.
- [ ] Execute processor agreements and complete the cross-border assessment.
- [ ] Confirm statutory financial/support/audit retention periods with counsel.
- [ ] Define the breach-notification contact, register, and decision owner.
- [ ] Review children's-data, cookies, analytics, and new-product processing
      with counsel before enabling them.
- [ ] Record the legal/DPO sign-off in the launch decision.

## 9. Verification

The privacy implementation is covered by
`tests/integration/privacy.test.js` (consent APIs/history/sync/unsubscribe,
legacy-opt-in backfill, access export minimization, ownership and permission
checks, cancellation/rejection/approval flows, anonymization, retained
financial records, and cleanup). Configuration/template drift is guarded by
`tests/unit/config/docsConfiguration.test.js` and backup collection coverage by
`tests/unit/config/backupPolicy.test.js`. The full Jest suite and CI gates are
recorded in the Bundle E pull request.

## External legal sources

- [Cyber and Data Protection Act [Chapter 12:07] — POTRAZ PDF](https://www.potraz.gov.zw/wp-content/uploads/2026/02/ACT-CDPA.pdf)
- [Cyber and Data Protection Act, 2021 — ZimLII](https://zimlii.org/akn/zw/act/2021/5)
- [POTRAZ consent guideline CDPG 4 of 2024](https://veritaszim.net/sites/veritas_d/files/04%20Consent%20Guideline.pdf)

Legal provisions cited here are for engineering orientation; the controller
and its counsel must confirm the current, applicable legal requirements.
