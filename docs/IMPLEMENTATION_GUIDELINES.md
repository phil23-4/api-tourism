# Implementation guideline: public and operational surfaces

Status: proposed plan (2026-12-20). This document describes how to add the next
set of public and administrative features without creating new permission,
privacy, money, or reporting drift. It is a delivery guideline, not an API
contract; exact payloads still need to be captured in OpenAPI and
[API.md](./API.md) before implementation.

## Scope and assumptions

- **Public** means unauthenticated, or self-service for the signed-in owner. It
  never means unrestricted access to an administrative collection. Every public
  read is either owner-scoped or addressed by a high-entropy, revocable
  capability.
- Prices and balances stay in integer minor units with the existing `USD` and
  `ZiG` currencies. No report adds different currencies together.
- SSO starts with OpenID Connect. SAML can use the same identity and session
  boundary later but is not needed to make the first provider endpoint useful.
- Saved views are private to their owner in the first release. Team sharing is a
  separate access-control feature, not a visibility flag added later.
- A public gift-card purchase is a separate money flow from booking payments.
  Representing it as a booking or as an already-active gift card hides
  important liability and refund rules.

## Rules shared by every feature

1. **Reuse the enforcement path for visibility.** If a response says a user can
   do something, that answer must come from the same role resolver and the same
   permission names used by the route. Do not recreate a permission list in a
   controller, frontend, report catalogue, or saved-view record.
2. **Keep mutable authority server-side.** Clients may name a report, saved
   view, ticket, invoice, or operation, but never a role, owner, status,
   permission, approval decision, price, or ledger posting. Those come from the
   authenticated principal or a service decision.
3. **Use explicit response models.** Public, self-service, and export responses
   need allow-listed fields. Returning a whole Mongoose document is not
   sufficient even if `toJSON` removes `_id`: later schema additions would
   silently become public. In particular, exclude auth tokens and MFA data,
   internal support messages, staff identifiers, provider payloads, billing
   metadata, and raw audit metadata.
4. **Make every retryable write idempotent.** Public submissions, checkout
   fulfilment, and imports need both a request idempotency mechanism and a
   domain key. An idempotency key alone is not enough when two requests or jobs
   act on one ticket, order, or file. Use conditional state transitions and
   unique indexes. This codebase does not rely on multi-document transactions,
   so a worker or reconciliation pass must be able to finish an interrupted
   operation safely.
5. **Bound and index every new list or aggregate.** Use stable ordering, a
   maximum page or row count, and an index matching the filter. Date ranges are
   validated and normally half-open: `from <= occurredAt < to`. Keep currency
   and timezone explicit; defaulting must not depend on the process timezone.
6. **Use registries as the source of truth.** Audit actions, permission names,
   bulk actions, exporters, and report schemas should be declared once and read
   by validation, authorization, discovery endpoints, OpenAPI generation, and
   tests. Adding a new literal in a Joi schema only is how the current audit
   filter drift occurred.

These shared pieces should land before the feature routes that depend on them:
the audit taxonomy exports, the effective-permission resolver, the permission
additions below, the bulk-action and exporter descriptor interfaces, and a small
report-definition registry.

## 1. Audit filter validation for the expanded taxonomy

Today `action` accepts any string while `resourceType` validates a short,
hard-coded list that is already behind `src/config/audit.js`. New audit actions
therefore cannot be filtered and typos silently return an empty page.

- Export immutable `auditActions` and `auditResourceTypes` arrays from
  [src/config/audit.js](../src/config/audit.js), and use those same arrays in
  the model enum and in [auditEvent.validation.js](../src/validations/auditEvent.validation.js).
  Validate both filter fields for membership, not with a regex or a prefix.
  Keep the existing optional filters and reject an unknown value with the
  normal `VALIDATION_ERROR`, rather than returning `200` with no results.
- Add the resource types required by this plan before any writer uses them.
  Likely additions include `announcement_delivery`, `sso_identity`,
  `gift_card_order`, `invoice_share_link`, and `saved_report_view`. Add new
  action names for features that create durable state: for example
  `auth.sso_login_succeeded`, `auth.sso_login_failed`,
  `gift_card.purchase_started`, `gift_card.purchased`,
  `report_view.created/updated/deleted`, and public-link
  `invoice.share_created/share_revoked`. Read events such as opening an inbox
  item or downloading an owner invoice should not be audited just because they
  are reads; download of an administrative export already has an audit event.
- Treat the taxonomy as append-only. Do not rename or remove an old action to
  make a filter nicer: retained audit rows still contain it. If a display label
  changes, keep the stored identifier and add presentation metadata.
- A response may include the action and resource type and a non-sensitive
  summary; audit metadata can contain PII and must not become part of a public
  ticket or report DTO. Existing retention still applies; removing an action
  from the enum would make those retained rows unfilterable.

Tests should generate representative cases from both exported arrays, verify the
model and query validation agree, and cover an old action and a typo. Do not
assert that every action/resource pair is meaningful: that would make adding a
new consumer of an existing action require a taxonomy change.

## 2. Effective permissions on the signed-in user

Add `GET /v1/users/me/permissions` (authenticated only; no permission is needed
to read one's own authorization). It returns a sorted, deduplicated
representation of what the next protected request will actually check:

```
{
  subjectId,
  role,
  permissions: ["analytics.read", "support.read", ...],
  rights: ["manageUser", ...]
}
```

`permissions` contains known granular catalogue keys; `rights` contains known
legacy route rights. Do not present only the role document's `permissions`: the
effective set is the union of built-in role defaults and stored custom-role
permissions that [role.service.js](../src/services/role.service.js) already
resolves. Unknown/stale strings should be filtered because they authorize
nothing; they must not be described as effective. Return the result from that
resolver rather than reimplementing the union. A role change should show on the
next request. Mark the response `Cache-Control: no-store`; do not add a
long-lived browser cache or permission claims to the access token.

Keep this endpoint self-only. An administrator needing another user's effective
access should get it from a separately permissioned diagnostic endpoint, not by
adding a `userId` query parameter here. Add tests for each built-in role and a
custom role, including a permission removed from a custom role, a built-in
default that remains granted when only its stored copy is deleted, an unknown
stored value, and a legacy right. A UI can use this response to hide irrelevant
controls, but the server remains the authority after every role change and
token refresh.

## 3. Public support intake and ticket workflow

Treat this as a small, privacy-sensitive support desk, not as public access to
the existing administrative ticket list.

- **Intake:** `POST /v1/support/tickets` accepts a subject, category, message,
  and requester contact details. A signed-in caller links through the session.
  Do not accept `user`, `booking`, `assignee`, `status`, `priority`, `tags`, or
  an arbitrary `metadata` object from an anonymous body. If a booking or tour is
  offered as context, verify that the caller owns it; otherwise accept only a
  free-text reference. Store the first inbound message with the ticket and
  return a reference plus a success response that does not reveal whether an
  email address already has tickets.
- **Requester access:** issue a high-entropy, hashed-at-rest access token for
  guest tickets. It must be scoped to that ticket, expire, and be accepted only
  from a header or a one-time link exchange, not treated as a ticket reference.
  Signed-in owners use normal authentication and an owner check. Add read and
  reply routes for the requester that return only that ticket's public timeline.
  Never serialize internal notes, assignee identity, internal tags, or all
  requester records.
- **Staff workflow:** extend the existing admin support routes with assign,
  unassign, set priority, and transition status, all behind existing
  `support.read` / `support.reply` / `support.manage` permissions. Keep one
  transition table in the service (for example new to open, open to pending or
  resolved, pending to open or resolved, resolved back to open, closed as a
  terminal state or an explicitly audited reopen). Updates should carry the
  expected status or use an atomic conditional update; a stale concurrent update
  gets `409`, not a silent overwrite. A customer reply may reopen a resolved
  ticket, but must not reopen a closed one implicitly.
- **Messages and notifications:** a staff reply creates the outbound message and
  queues its notification in one recoverable flow. Do not mark a reply sent
  until its delivery attempt is queued, and do not expose a failed delivery as a
  successfully delivered reply. Existing `lastInboundAt`, `firstResponseAt`, and
  notification outbox fields should be updated by this flow rather than
  recalculated differently in the admin read service. Attachments are out of
  scope for the first cut.
- **Abuse controls:** rate-limit by both IP and normalized email, cap open
  tickets per requester, validate length and content type, and avoid logging
  message bodies. Retain requester data only for the documented support period.
  Audit creation, assignment, state changes, and staff replies with actor IDs
  where one exists; an anonymous actor is represented as no actor, not a
  synthetic administrator. Do not copy message bodies into audit metadata.

## 4. Public invoices for travellers

Invoices contain identity and billing data and must not get a public collection
keyed by a predictable invoice number.

- Add owner-scoped read endpoints, for example `GET /v1/users/me/invoices` and
  `GET /v1/users/me/invoices/:invoiceId`, using the invoice's `user` field and
  the authenticated subject. Support lookups by booking only if booking
  ownership is checked. Keep the existing administrator endpoints separate.
  Return a billing DTO built from the stored invoice snapshot, not by
  recalculating totals from the mutable booking: issue number, dates, status,
  currency, line descriptions/totals, discounts, credits, paid amount, balance,
  and the seller/buyer details that belong on the document.
- For a genuinely shareable link, add a separate `InvoiceShareLink` record that
  stores only a hash of a random token, its invoice, expiry, revocation time,
  and creator. The token is shown once. Offer create/revoke endpoints to the
  owner and a token-addressed read endpoint under a public namespace. Never use
  the invoice ID or invoice number as the capability. The public DTO omits
  internal IDs, creator, payment provider references, audit metadata, and any
  staff-only notes; mask or omit contact details not needed to render the
  document. Revoke links on owner request and consider expiry on invoice
  closure; a viewer must still be able to see that the invoice is void.
- Set `Cache-Control: private, no-store` for owner responses and `no-store` for
  token responses, avoid exposing tokens in query strings or referrers, and
  redact them from request logs. A bearer link is access to sensitive data, so
  it should expire and be revocable even though the invoice itself is immutable.
- Tests should cover another user's invoice, another user's booking, a wrong or
  expired token, a revoked link, and a void invoice. Snapshot a golden response
  to catch accidental addition of private fields. PDF rendering is not required
  for this change; if added, it must use the same snapshot and access check.

## 5. Public gift-card purchase and balance operations

This is the highest-risk feature in the set. A purchase creates a stored-value
liability and a balance endpoint is an oracle over bearer credentials.

- **Separate the order.** Booking payments require a booking and a user, so do
  not fake either. Add a `GiftCardOrder` (or similarly named) aggregate with a
  public order reference, amount and currency, purchaser/recipient details,
  provider payment reference, and an explicit state machine such as pending,
  paid, fulfilled, failed, cancelled, and expired. The checkout provider's
  intent/client secret belongs to that order. A public order lookup must use an
  opaque receipt token or the authenticated purchaser, not a sequential ID.
- **Purchase flow:** a public product/terms endpoint supplies allowed amounts
  and currency. `POST /v1/gift-cards/orders` validates those server-side, is
  idempotent, and returns checkout details but never a card code. The signed
  provider webhook is the authority for payment success; a browser redirect is
  only a signal to show status. On success, atomically claim the order, issue the
  card through an idempotent fulfilment key, record the transaction, notify the
  recipient, and make a recovery job able to finish an interrupted fulfilment.
  A duplicate or out-of-order webhook must not issue two cards. Late payment,
  refund, chargeback, and expiry after issuance need explicit state rules: an
  unspent card may be voided, while a spent card becomes a recorded exception or
  debt rather than a negative balance.
- **Codes and balance:** codes for publicly purchased cards need at least 128
  bits of CSPRNG entropy (the current short code generator must not be reused
  for this flow). Use `POST /v1/gift-cards/balance` with the code and a claim
  secret (for example the recipient/purchaser email or a PIN established during
  claim), never a GET endpoint that puts the code in URL logs. Return only
  balance, currency, status, and expiry, with a uniform invalid response. Claim
  by an emailed one-time link before showing transaction history; redemption
  keeps its existing authenticated booking path. Store only a hash of a PIN or
  claim token, throttle by IP and credential, and never log the code or return
  it in a list.
- **Accounting:** a sale is cash received **and** a liability issued. Add an
  explicit `gift_card_purchase` cash-in movement for the order and keep
  `gift_card_issue` as the liability movement; do not use a booking charge.
  Redemption settles a
  liability and is not new revenue. The gift-card balance and the ledger
  liability roll-forward must be checked against each other by an operational
  report so drift is visible.
- Required tests use a fake provider: no card before verified settlement,
  concurrent webhook delivery, duplicate fulfilment retry, provider success
  arriving before the browser returns, unknown order, currency mismatch, refund
  or chargeback, expired card, wrong claim secret, and redaction in logs. Public
  checkout and balance routes need dedicated rate limits and a feature flag for
  staged rollout.

## 6. Announcement inbox endpoint

Email delivery is not an inbox. Add a per-recipient delivery record rather than
assuming a sent email was read or even successfully sent.

- Add an `AnnouncementDelivery` (receipt) with unique `(announcement, user)` and
  delivery/read timestamps. Materialize receipts when an announcement is sent,
  using the same audience snapshot and consent rule as the email queue. Create
  them independently of email success: an SMTP failure must not remove the
  in-app message, and retrying the worker must not duplicate it. In the first
  release, only announcements sent after the feature starts get receipts; do
  not invent historical inbox items from old notification rows.
- Add authenticated self-service routes such as
  `GET /v1/users/me/announcements` (cursor pagination over delivery time),
  `POST /v1/users/me/announcements/:announcementId/read`, and a small unread
  count in the list metadata or a dedicated count route. Every query includes
  the authenticated recipient. A receipt can be visible only after the send is
  committed, and its title/body should be the content that was actually sent,
  not whatever an administrator later puts on the announcement. Prevent edits
  from changing already-delivered content or snapshot it on the delivery.
- Mark-read is idempotent and returns the resulting unread count. Dismissal is
  distinct from read state if the product needs it. Cancelling a not-yet-sent
  announcement creates no receipts; an announcement cancelled part-way through
  sending may leave already-delivered items visible, which is correct. Use a
  compound index for recipient, visibility time, and ID; do not load all
  announcements into memory and filter audience membership at read time.

Test a user whose role matched at send time but changed afterwards (the receipt
still exists), marketing opt-out, a user outside both role and ID restrictions,
duplicate worker runs, cancellation before and during sending, and another
user's receipt. Do not record every read in the audit trail.

## 7. SSO identity and provider endpoints

The authentication account and external identity must remain separate. Never
associate an SSO login with a local account solely because the provider reports
the same email address.

- Add an `SsoIdentity` keyed by issuer/provider and immutable subject, with a
  unique user constraint per provider. Store the subject, issuer/provider key,
  linked/last-login times, and non-secret metadata; do not store provider access
  or refresh tokens. Provider settings and client secrets remain deployment
  configuration (with secret storage as for other credentials), not public
  records. A first release can expose enabled providers from a validated
  registry; administrative provider editing can be added later with its own
  permissions and audit actions.
- Expose public `GET /v1/auth/sso/providers` with only a key, display name, and
  whether account linking is supported. Expose an authorize/start endpoint that
  returns or redirects to the provider, a callback endpoint, and authenticated
  identity routes for `GET /v1/users/me/sso-identities`, start-link, and unlink.
  Callback is a browser navigation, so state, nonce, and PKCE verifier belong in
  an encrypted, short-lived, HttpOnly, SameSite cookie or server-side login
  transaction, not in a client-storage token. Bind linking state to the signed-in
  subject and session; a login callback must never confer ownership on an
  arbitrary account. Restrict return URLs to an allow-list.
- Use the provider's authorization-code flow with PKCE, validate signature via
  JWKS, and check issuer, audience, expiration, nonce, and state. Do not trust an
  email claim unless the provider establishes it as verified. Unknown identities
  get an explicit link-required result instead of automatic account creation;
  optional just-in-time provisioning, if wanted later, must be per provider and
  require a verified domain and a restricted default role. An identity collision
  requires an explicit authenticated link, ideally after password/MFA step-up.
- Unlink only when another usable sign-in method remains. Revoke sessions
  associated with the unlinked identity (or all sessions for a conservative
  first cut). SSO must not bypass an administrator's required-MFA policy: either
  require a provider assurance that satisfies it or complete the existing local
  MFA challenge before issuing a normal session. Issued sessions use the existing
  token/session service and rotation rules, not a second JWT format.
- Add `auth.sso_login_succeeded` and `auth.sso_login_failed` audit actions (the
  existing identity create/delete actions cover linking). Never put authorization
  codes, assertions, or tokens in logs/audit. Test valid and invalid issuer,
  audience, signature, nonce, state, PKCE, replayed callbacks, unverified email,
  duplicate subject, link collision, last-credential unlink, open redirect, and
  MFA-required roles. SAML support, if added, must end at the same identity and
  session boundary.

## 8. Bulk action catalogue

The action registry exists in the service layer but clients currently cannot
discover which actions they may request or what selection they accept. Add
`GET /v1/admin/bulk-operations/actions` (subject to the existing
`operations.read`).

- Return a sorted, permission-filtered list of descriptors generated from the
  registered action, not a second handwritten list. Each descriptor needs a
  stable key, label/description, resource type, required permission(s), maximum
  item count, dry-run support, approval policy, and machine-readable selection
  and options schemas. Conditional approval should be reported as conditional,
  not as a boolean that promises no approval for every selection. Do not
  serialize resolver or execute functions.
- Build the JSON schema from the same Joi validators used to accept the
  operation. If conversion is lossy, declare the small public descriptor beside
  the validator and add parity tests; do not hand-maintain an unrelated schema.
  A caller must not see an action for which it lacks a required permission, and
  a schema shown as acceptable must be accepted by create.
- The response is identity-specific, so mark it `private, no-store`. The same
  check should be applied when an operation is created; hiding an action in the
  catalogue is not authorization. Test custom-role filtering, conditional
  approval descriptors, dry-run capability, and that every registered action has
  a serializable descriptor. If the catalogue grows large later, add a resource
  filter rather than loading unrestricted data into the browser.

## 9. More operational exporters

Add exporters for bookings, payments, payouts, people, and reviews, following the
registry and streaming serializer in [export.service.js](../src/services/export.service.js),
but do not grant them through a generic export permission alone.

- Register, for example, `operations.bookings`, `operations.payments`,
  `operations.payouts`, `operations.people`, and `operations.reviews`. Add a
  domain read permission for each (`bookings.read`, `payments.read`,
  `payouts.read`, `people.read`, `reviews.read`) and make both the exporter's
  domain permission and the generic export permission part of creation. Expose
  a permission-filtered catalogue endpoint for the generic export UI; do not
  require the accounting-only route for operational kinds.
- A job is not a permanent grant. Enforce the exporter's domain permission on
  job listing, metadata reads, and download as well as creation. A caller should
  see only jobs for kinds it may export unless it has an explicit cross-domain
  export-admin right. The current generic download path must not let a holder of
  only `exports.download` retrieve another domain's rows. Store the kind and
  required permission on the job, but resolve the exporter again for access; an
  unregistered kind is denied, not treated as public. Permission revocation must
  deny a later download of an already-completed file.
- Give each exporter an explicit column allow-list and validated filters for
  date windows, statuses, currency/provider, and relevant resource IDs. Avoid
  arbitrary regex and free-text searches that require a collection scan. Sort by
  a stable key (normally creation time plus `_id`) and keep the existing row limit
  and streaming behavior. Do not include password hashes, MFA secrets, reset or
  session tokens, provider credentials, raw webhook bodies, internal support
  notes, or unmasked bank/account details. People exports should use a narrower
  permission and purpose than an ordinary user list; reviews should not expose
  moderation reports unless a separate field is approved.
- Reuse the existing CSV serializer, including formula-prefix protection and
  correct quoting, and keep JSONL support. Add a schema/version note to the
  export documentation so consumers know what a file means. Tests should
  snapshot the allowed columns, reject unlisted filters and cross-domain
  access, prove permission revocation blocks download, and cover the row limit
  and CSV cells beginning with spreadsheet formula characters.

## 10. Ledger summary and analytics including promotions and gift cards

Do not fix this by adding every ledger type to `netMinor`. The existing
`netMinor` and `getBalance()` feed payout behavior; gift-card cash is held
against a liability and must not become operator-spendable cash. Promotional
discounts are a non-cash contra-revenue memo.

- Freeze and document a small movement dictionary before writing queries. A
  sale is cash-in (platform cash) **and** a liability issued; a gift-card
  purchase produces both effects. A redemption settles a liability and is a
  tender, not new revenue or new cash. A void reduces the liability. Promo
  discounts reduce booking value but do not move cash. A refund is cash out;
  a payout is a distribution, not revenue.
- Add an explicit summary/analytics contract with separate, clearly named
  buckets: legacy operating cash movements, gift-card sales cash received,
  liability issued/redeemed/voided and an ending gift-card liability snapshot,
  promo discount total and count, and revenue calculated only from its stated
  basis. Preserve the existing `revenueMinor`/`netMinor` meaning and response
  fields for current clients; publish the new fields alongside them or under a
  versioned report key. If a new definition is needed, name it for what it is
  (`operatingCashNetMinor`, `giftCardLiabilityOutstandingMinor`) rather than
  changing the meaning of an old field.
- Keep totals per currency. Match analytics date filtering to ledger date
  filtering, document the half-open period and timezone, and aggregate by type,
  direction, and account rather than deriving meaning from direction alone.
  Gift-card liability is not the sum of all `in` entries: existing redemption
  entries are in platform cash. Reconcile the liability roll-forward to the sum
  of current `GiftCard.balanceMinor` and surface differences as a report or
  exception; do not silently overwrite an immutable ledger entry.
- Add matching compound indexes for account/type/date filters, avoid unbounded
  date ranges, and use the existing streamed export for detail. The dashboard
  should show both the cash view and the liability/lookback view so a large
  gift-card sale is not mistaken for profit. Test a booking paid partly by card
  and partly by gift card, a sale that is never redeemed, a redemption, a void,
  a discount, refunds, multiple currencies, and liability drift. Assert the
  legacy fields stay unchanged for a fixture without the new movement types.

## 11. Admin overview counters for approvals, support, webhooks, exports, and jobs

Add a dedicated overview endpoint instead of expanding the broad current
summary response, whose authorization is the legacy `manageUsers` check.

- Define named counts from the state transitions the workers use: pending and
  expiring approvals; support tickets that are new/unassigned and open by status;
  failed webhook events and processing records older than the retry threshold;
  queued, failed, and stale-processing exports; current locks and stale/failed
  job heartbeats. Reuse the status constants and threshold configuration rather
  than copying strings and timeouts. A "stale" count must mean the same thing to
  the overview and the recovery job.
- Return facets only when the caller has the existing read permission for that
  domain (`approvals.read`, `support.read`, `webhooks.read`, `exports.read`,
  `jobs.read`). A user with no facet permission receives `403`; an authorized
  user does not receive denied facets merely as zeroes. Never expose a grand
  total across heterogeneous objects and never include record contents. This
  filtering is a disclosure decision, so test it per permission rather than
  relying on the frontend to hide cards.
- Count on indexed status/time fields with bounded parallel queries and return
  `generatedAt` because independent `countDocuments` calls are not a single
  transaction snapshot. Start uncached; if measurement requires a short cache,
  keep it server-side and permission-neutral because the counts themselves do
  not vary by user. Do not put PII filters into a shared cache key. Add tests
  around threshold boundaries with a controlled clock and verify a count does
  not change the underlying records.

## 12. Reporting defaults and saved views

Create a report-definition registry before persisting any user view. Each
definition declares its key, required permission, validated parameter schema,
default range/currency/granularity, timezone, version, and executor. Existing
analytics endpoints can keep their behavior until they are moved to a new
definition version; do not silently change UTC day boundaries for old clients.

- Resolve defaults on the server at execution time and return the resolved
  parameters and timezone in the response. A default relative range such as
  "last 30 days" is stored as a relative rule and evaluated when opened; an
  absolute window stores its dates. Use the business timezone for day/week/month
  bucketing and convert half-open boundaries to UTC, not the process or browser
  timezone. Range validation and currency separation follow section 10.
- Add a `SavedReportView` owned by a user, keyed by report key with a normalized
  unique name per owner, stored validated parameters, definition version, and a
  per-user default flag (enforce one default per report/owner). APIs under the
  reporting namespace list the caller's views, create/update/delete them, and
  run one by its ID. Require the report's read permission at both save and run
  time, and never let a view record supply an owner or override that check.
  Views are private in v1; sharing needs an explicit ACL, not a `shared` boolean.
- Store relative ranges as rules and default parameters as omissions so a later
  default change has a documented effect. Pin a saved view to its definition
  version: after a schema change, refuse to reinterpret it and return a
  stale-view result that asks the owner to re-save, or provide an explicit
  migration. Cap the number of views per user and validate names for length and
  control characters. Test default application, relative-date resolution, one
  default per report, cross-user access, permission revocation, and a definition
  version change.

## 13. CSV reconciliation import format

Add a file adapter that produces exactly the normalized entries accepted by the
existing JSON importer. Do not add CSV-specific matching or settlement logic.

- Accept `POST /v1/admin/reconciliation/imports/csv` as multipart form data with
  one `file`, plus provider, period start, period end, and source fields. Keep
  the JSON import route for system integrations. One file is one provider
  report, so provider is not a per-row field. Use the existing
  `reconciliation.manage` permission and idempotency middleware.
- The UTF-8 file has one exact header row, accepts an optional BOM and RFC 4180
  quoting/CRLF, and uses the API field names: required
  `providerTransactionId,type,amountMinor,currency,status,occurredAt`; optional
  `feeMinor,reference`. `metadata` is not a CSV column in v1. Allowed values are
  the same as the JSON schema: payment/refund/payout, settled/pending/reversed/
  failed, USD/ZiG. IDs are trimmed text (preserve leading zeros), amounts are
  positive integer minor units with no decimals, separators, signs, or exponent,
  and timestamps are ISO 8601 with an offset and are normalized to UTC. The
  optional fee defaults to zero. `occurredAt` must lie in the report's
  half-open period. Blank optional cells mean absent, not the string `null`.
- Parse with a real RFC 4180 parser rather than splitting on commas. Reject
  missing/duplicate/unknown columns, wrong row width, NUL/control characters,
  duplicate `(type, providerTransactionId)` rows, and rows over the configured
  cell/row/file limits. Match the existing 5,000-row import ceiling with a
  separate byte limit. Validate the complete file before creating any report or
  settlement entry: an error returns a bounded list of row numbers, column names,
  and stable codes, never the raw row content. A valid file creates the same
  report/entries as JSON and then uses the existing reconciliation run flow.
- Compute a SHA-256 of the uploaded bytes and store it with the report. Treat a
  retry with the same idempotency key or the same provider/report content as the
  same import, returning the existing result or a documented conflict; never
  append duplicate settlement rows. Audit the import action and counts/hash,
  not transaction details. Do not retain the raw file unless a retention and
  access requirement is agreed; the normalized entries are the system of
  record. Log errors without cells that may contain personal data.
- Provide a small example and machine-readable error code list in the API docs.
  Test BOM/CRLF, quoted commas/newlines, leading-zero IDs, header-only files,
  invalid integers and dates, period-boundary rows, duplicate rows, an oversized
  file, no partial writes after a bad last row, and duplicate import retries.

## Priority order and work bundles

The priority below is **dependency- and risk-adjusted**, not a judgement that
one product area matters less. If the business has a firm revenue or enterprise
deadline, gift cards or SSO can move earlier, but they should still cross the
same gates and should not be bundled with unrelated work.

### 1. P0 — correct the access contract (features 1 and 2, plus permission groundwork)

Deliver audit taxonomy filter validation and the effective-permissions endpoint
first. Add the new granular permissions this plan needs (including the
operational-export read permissions) to the catalogue at the same time, without
publishing the routes that use them yet.

These belong together because both answer trust questions about the existing
system: "what actions/resources can I filter?" and "what am I actually allowed
to do?". They reuse the existing audit registry and role resolver, add no
money or customer data, and give the UI a truthful permission source before it
starts showing new controls. Keep them as two reviewable commits/PRs if small
review units are preferred.

Exit condition: every taxonomy value is accepted by the filter and stored by
the model through the same source; the permissions response exactly matches
what authorization enforces for built-in and custom roles, including the
built-in-default union behavior.

### 2. P1 — expose low-risk admin discovery (features 8 and 11)

Implement the bulk action catalogue and the permission-filtered admin overview
counters together as one "admin discovery" milestone. Both are read-only views
assembled from existing registries, statuses, and indexes; neither exposes
record contents or starts a state transition. The catalogue reuses the bulk
action registry, and the overview reuses worker constants and existing domain
read permissions.

They do not depend on each other, so split them into parallel PRs if useful.
They do depend on the permission groundwork above and should land before the
frontend starts relying on hard-coded action names or count calculations.

### 3. P1 — ship the reporting vertical slice (features 10 and 12)

Treat the report-definition registry, ledger summary/analytics, and saved views
as one ordered feature slice:

1. Define the report registry, server-side defaults, timezone/period semantics,
   and metric dictionary.
2. Implement the additive ledger report and analytics using that definition.
   This locks down what promotions, gift-card sales, redemptions, and
   liabilities mean and preserves the legacy operating-cash fields.
3. Persist and run saved views against the versioned definitions.

This is the clearest case for solving features together. Saved views cannot be
validated safely until a report schema exists, and the ledger report is the
first concrete report that tests the schema and metric semantics. Do not build
saved views against today's ad hoc analytics validators.

### 4. P1 — handle data in bulk (features 9 and 13)

Add the five operational exporters and the CSV reconciliation importer in one
"data movement" milestone. They share limits for file size, row count, stable
ordering, explicit format versioning, and bounded row-level errors. They are
not dependent on each other and can be separate PRs in parallel.

The exporters need the new domain read permissions and the download-time access
fix; do that before exposing their catalogue. CSV reconciliation reuses the
existing normalized JSON import service and has no dependency on gift cards.
If only one is urgent, ship CSV import first when finance is blocked on manual
entries, or exporters first when operational teams are doing manual queries.

### 5. P2 — provide traveller self-service (features 3, 4, and 6)

Implement public support intake/workflow, owner invoices with share links, and
the announcement inbox as one customer-facing milestone. They share the need
for owner-scoped or capability-token access, privacy allow-listing, abuse
limits, and notification/outbox correctness. Agree a small public-access-token
and response-DTO pattern with the first feature rather than building three
incompatible ones.

These features have no hard dependency on one another and should ship as
separate PRs. Support intake includes the most staff workflow and abuse work;
invoice reads are mostly an ownership and DTO exercise; the inbox additionally
needs delivery receipts written by the announcement worker. They can run in
parallel after P0, though a small team should do support and invoices first
because they establish the privacy pattern for the inbox.

### 6. P2, but standalone — SSO identity and provider endpoints (feature 7)

SSO is its own workstream, not a bundle with public support or gift cards. It
changes the authentication boundary and needs provider integration tests,
state/PKCE validation, account-linking rules, MFA-policy reconciliation, and
security review. It can run in parallel with the P1/P2 tracks once provider
configuration is available, but it should be released behind provider flags and
only after the staging callback exercise passes. Promote it ahead of traveller
features only if enterprise sign-in is the actual business priority.

### 7. P3 — public gift-card purchase and balance (feature 5, alone)

Schedule this after the reporting definition in step 3. The checkout introduces
new money states, provider fulfilment, refund/chargeback rules, a liability
ledger type, and a credential-based balance oracle. It should not share a PR or
release with SSO, support, or CSV import. Gate public routes by configuration
and require a fake-provider concurrency/recovery test before enabling them.

### Parallelisation rule

After P0, the administrative read milestone (step 2), reporting slice (step 3),
and data-movement work (step 4) can proceed in parallel if they have separate
owners. The customer workstream and SSO can also run alongside them. Gift-card
checkout waits for the reporting metric contract. One owner should coordinate
the small shared files (`roles`, route/model/validation indexes, and permission
catalogue) so parallel branches do not each add a conflicting ordering or
permission list.

## Rollout

For each change, add models to the model index, declare indexes in the schema,
and run the index migration before relying on a query. New fields are additive
for existing documents; there is no reason to rewrite audit, ledger, or invoice
history. Seed new permissions into built-in admin defaults as the role code
already does, but do not give every custom role automatically: that would turn
an explicit grant into a privilege escalation. Remove a route or disable a
provider flag for rollback rather than deleting fields, enum values, or old
audit actions.

A feature is complete only when: authorization and owner checks exist at the
service boundary; all list/range limits and indexes are present; a retry or
concurrent worker cannot duplicate its effect; public/self-service DTOs are
allow-listed; new audit actions and OpenAPI/API docs are updated; the generated
SDK is refreshed; and integration tests cover success, denial, validation,
privacy, and the retry/boundary cases relevant to that feature. Export and
liability reports also need a reconciliation check that compares their totals
to the source records, not just a fixture assertion.
