# Security Policy

## Supported Versions

Security fixes are applied to the `master` branch. Releases and deployment
artifacts should be built from the latest commit on `master`; older revisions
are not guaranteed to receive backports.

## Reporting a Vulnerability

Please report vulnerabilities privately to
`francis@phillipchapita.com`. Do not open a public GitHub issue for a suspected
security vulnerability.

Include as much of the following information as possible:

- A description of the vulnerability and its potential impact
- Affected endpoints, components, versions, or commit hashes
- Step-by-step reproduction instructions or a proof of concept
- Relevant request/response details, logs, or screenshots with secrets removed
- Suggested remediation, if available

Do not access or modify another user's data, disrupt service availability, or
test against production data. Use a local or isolated test environment unless
the maintainer explicitly approves otherwise.

## Response Process

The maintainer will acknowledge a report when possible, assess severity and
impact, develop and test a fix, and coordinate a disclosure date with the
reporter. Response and resolution times can vary based on severity and
complexity.

Please allow time for an investigation and fix before publicly disclosing the
issue. If the report is declined, the maintainer will explain why when possible.

## Safe-Handling Expectations

Do not disclose credentials or other sensitive information in reports, issues,
commits, logs, or attachments. Remove tokens, passwords, private keys,
database contents, and personal data before sharing evidence.

## Security Considerations

Deployments should follow the repository's production and configuration
guidance:

- Keep secrets in the managed deployment environment, never in source control
- Use HTTPS and protect administrative and metrics endpoints
- Keep MongoDB, JWT, payment, email, upload, and observability credentials
  scoped and rotated when exposed
- Apply least-privilege authorization and ownership checks
- Treat Stripe and Paynow webhooks as signed, replay-sensitive inputs
- Use a separate test database whose name ends in `_test`
- Follow [CONTRIBUTING.md](CONTRIBUTING.md) and
  [docs/OPERATIONS.md](docs/OPERATIONS.md) for secure development and operations

The repository-level review of authentication, uploads, CORS, proxy
configuration, and the production secrets baseline is in
[docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md).

Privacy controls, consent records, DSAR access/erasure, retention, and the
Cyber and Data Protection Act mapping are in
[docs/PRIVACY.md](docs/PRIVACY.md).
