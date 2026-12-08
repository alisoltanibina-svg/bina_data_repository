# Page and province permissions

Permissions belong to individual users. Each protected page has an independent
province scope: either `all` or `selected` with at least one province. Absence of
a page grant denies access when enforcement is enabled. Administrators retain
unrestricted access. Atlas and the Explorer module catalog are public; personal
account settings and support tickets require login but no module grant.

## Deploy and activate

1. Back up the deployment database and deploy the backend and frontend together.
2. With the deployment's PostgreSQL connection configured, run
   `alembic upgrade head`. Migration `0036_access_control` preserves existing
   users and province names, adds stable province IDs, and starts enforcement
   **disabled**. It does not grant existing users access implicitly.
3. Build the public files with `python scripts/build_frontend.py` and restart the
   backend. Use the existing deployment environment; no production connection is
   stored in this repository. The Nginx example also blocks raw `/data/` imports
   except the two public Atlas geography files.
4. In the admin panel, open **حساب‌ها و عکس‌ها**, select a user and open
   **مدیریت دسترسی‌ها**. Enable their pages and choose all provinces or specific
   provinces separately for each page. An editor button copies a province
   selection to the other enabled pages. Saving remains available during staging.
5. In **وضعیت سامانه → کنترل دسترسی صفحات**, review existing accounts and enable
   enforcement. The confirmation explicitly states that every unassigned page
   will be locked. Check one restricted account before announcing the launch.

Until step 5, authenticated users retain the previous access behavior. Guests see
locked protected modules. After activation, new and unassigned regular users have
no protected module access. The rollout switch can return the system to staging;
this intentionally restores authenticated access and records an audit event.
Do not roll back this migration to undo rollout: downgrade refuses to erase grants
and audit history.

## Storage

| Table | Purpose |
| --- | --- |
| `accounts.access_pages` | Extensible page registry, labels, routes, province capability and enabled state |
| `accounts.user_page_access` | One grant per user/page, with `all` or `selected` scope |
| `accounts.user_page_provinces` | Selected province IDs, tied to the corresponding grant |
| `accounts.permission_events` | Append-only before/after grant and rollout history, administrator and optional support ticket |
| `accounts.users.permissions_version` | Concurrency check and cache invalidation version |
| `app.site_settings.access_control_enforced` | Explicit staging/launch switch |
| `support.support_tickets.request_context` | Requested page and optional province IDs; a request never grants permission |

Province IDs reference `analytics.provinces`; national placeholder rows cannot be
granted as provinces. Deferred database constraints reject empty selected scopes
and province rows on an `all` grant. Admin saves use a transaction and an optimistic
version check, so a stale editor cannot overwrite another administrator's work.

## Enforcement and data semantics

`backend/access_control.py` authorizes protected API prefixes before handling
requests. It loads current grants on every request, so revocation applies to an
existing session on its next request. Data queries apply provincial restrictions
before counts, pagination and exports. Protected responses use `private, no-store`;
server cache keys and ETags include user, page, grant version and province scope.
The frontend clears denied views and refreshes capabilities after returning to a
tab or restoring a page from browser history.

Statistics resolve geography from the existing `analytics.dimensions` definitions
and the administrative map hierarchy. Province-only users cannot read national
totals. Unknown, contradictory or ambiguous geographic combinations are excluded
from their results, including catalog entries, available years and exports.
Imports should therefore maintain correct dimension definitions and geographic
codes. Rows with only city/village geography need an unambiguous province mapping.

Locations restrict stored counts, nearby output, venue profiles, photographs,
editing, drafts, review queues, and contribution history. An unauthorized nearby
search center is rejected before contacting the provider. Existing location
moderation/private-field grants are intersected with page province grants; page
access alone does not grant moderation privileges. Background collection retains
its service context and is not filtered by a user's page scope.

## Access requests and future pages

A locked module opens the Persian denial message and a button to submit an access
request. The ticket form prefills the requested page. Administrators can open the
permission editor from the ticket; changes are still explicit and audit-linked.

For a new module, add an `access_pages` row in a migration, map its API prefix in
`route_page`, and apply the shared province predicate to its queries when it
supports provinces. Pass its `page_key` to frontend navigation. The admin editor
and ticket options read the registry dynamically; they need no new columns or
hardcoded permission checkboxes. Keep Atlas and Explorer out of this registry.

## Local verification

`tests/access_control_rehearsal.py` creates and stops its own loopback PostgreSQL
cluster using the existing local test binaries. It never uses the deployment
connection. It checks migration preservation, staging, default denial, independent
page scopes, geographic filtering, exports, cross-user ETags, revocation, location
access, database constraints, access tickets, and desktop/mobile browser flows.
Existing statistics, location contribution and frontend regression suites also
remain local under the repository's existing test packaging policy.
