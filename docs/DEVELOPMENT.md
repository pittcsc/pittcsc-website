# Local development

The existing Gatsby site runs alongside a Go API and local Supabase. The current
API implements database readiness at `/health` and verified identity at
`/auth/session`. Local Pitt email OTP sign-in is available at `/login`, with a
signed-in page at `/dashboard`, with a private profile editor at
`/dashboard/account`. See [authentication](AUTH.md) and [profiles](PROFILES.md) for
behavior and local testing. Staff access, member search, and role editing are
implemented; see [staff setup](STAFF.md) for roles, provisioning, and checks.
Upcoming Events shows up to three CRM events and Foundry event eligibility.
See [events](EVENTS.md#member-dashboard). Incomplete accounts are sent to
My Account until they save first and last name, graduation year, and a major.
The Members directory at `/dashboard/members` searches active, completed
profiles by name, current company, interview company, and alumni status. Its
**My Interviews** subpage lets members share where they have interviewed.
Member names in CRM
screens link to their profiles. My Account includes optional career details,
help offers, a separate contact email, an explicit sharing choice, and
self-reported Pitt alumni status. See [profiles](PROFILES.md). Optional details
remain hidden from other members until their owner shares them.
Members can submit activity links and see all-time and rolling 7-day top-10
leaderboards at `/dashboard/points`. My Account shows their scores and claim
history. The full history also has a page linked from Points at
`/dashboard/points/submissions`. Staff can review and reverse claims at
`/dashboard/staff/point-claims`; see [points](POINTS.md).

## Quick start

One-time prerequisites:

- Git and [mise](https://mise.jdx.dev/installing-mise.html). On macOS with
  Homebrew: `brew install mise`.
- Docker Desktop (or a compatible engine), installed and running. Mise manages
  Node and Go; Docker runs local Supabase, not Gatsby or Go.
- macOS command-line developer tools if not already installed: `xcode-select --install`.
- macOS or Linux; on Windows use WSL2 with Docker Desktop's WSL integration.

After cloning, from the repository root:

```sh
mise trust
mise run setup
mise run dev
```

Open http://localhost:8000. `mise run dev` refuses to start if port 8000 or
8080 is already in use, so Gatsby cannot quietly move to another port while
an older site stays at the documented address. Stop the existing server and
rerun the task. The first run requires internet access and can take
several minutes to download runtimes, dependencies, and Docker images.

`mise trust` approves this checkout's task configuration; review it before trusting
an unfamiliar repository. Mise tasks automatically install/use the exact Node and
Go versions in `.tool-versions`. No nvm, separately installed Go, global npm
packages, or shell activation is required. To run an arbitrary command with the
project's runtimes, use `mise exec -- <command>`.

`mise run setup` checks Docker, runs `npm ci --legacy-peer-deps` and
`go mod download`, starts local Supabase, and reads its local connection details.
It creates `.env.development` and `backend/.env` from their examples only when
missing. Existing env files are never overwritten, and no database reset runs.
Both files are gitignored; admin and storage keys are not copied.

The public site works without production credentials. Notion-backed events are
omitted without Notion configuration; Google Calendar import is hidden without
its client ID; `/meet` uses local file storage without Upstash credentials.
Authentication uses local Supabase and Mailpit; no hosted email credentials are
needed. My Account supports names, graduation year, majors, and a resume
PDF. Active staff can open `/dashboard/staff` using the dashboard-only Staff
link; its User Management tool searches members and edits roles. Its [Events
planner](EVENTS.md#semester-planner) shows events and drafts by semester. Staff
can create events from scratch or from existing events and manage
published events with manual calendar recovery. See [events](EVENTS.md).
Published events show a stable attendance QR and a staff-only check-in roster.
The demo Git workshop includes a sample [guest check-in](EVENTS.md#qr-attendance).
The staff-only Spending card totals editable receipt amounts and exports a PDF
budget package. Google delivery defaults to disabled for local development.

## Daily commands

| Command                      | Purpose                                                                                                                                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `mise run dev`               | Start local Supabase, Gatsby, and Go together; stop all with Ctrl+C                                                                                                                              |
| `mise run dev:stop`          | Recover/stop managed dev and demo servers plus this project's Supabase; preserve database data                                                                                                   |
| `mise run setup`             | Reinstall locked dependencies after cloning or dependency changes                                                                                                                                |
| `mise run db:start`          | Start only Supabase and create any missing env files                                                                                                                                             |
| `mise run db:stop`           | Stop Supabase, preserving local data                                                                                                                                                             |
| `mise run demo`              | Start the local stack with seeded demo accounts ready                                                                                                                                            |
| `mise run demo:code <email>` | Print the latest local sign-in code for a demo address                                                                                                                                           |
| `mise run seed`              | Seed local demo profiles, roles, and sample resumes (API must be running)                                                                                                                        |
| `mise run fmt`               | Format Go with gofmt and JavaScript, SCSS, JSON, Markdown, and YAML with Prettier                                                                                                                |
| `mise run fmt:check`         | Check formatting without changing files                                                                                                                                                          |
| `mise run lint`              | Run ESLint on Gatsby, JS tooling, and tests; no Docker needed                                                                                                                                    |
| `mise run check`             | Run formatting checks, ESLint, JavaScript tests, and Go tests, vet, and build; no Docker needed                                                                                                  |
| `mise run build`             | Production Gatsby build                                                                                                                                                                          |
| `mise run test:auth`         | Real local Supabase/Mailpit/Go auth checks (API must be running)                                                                                                                                 |
| `mise run test:profiles`     | Real local profile/upload checks with synthetic accounts (API must be running)                                                                                                                   |
| `mise run test:staff`        | Real local roles, staff access, provisioning, and role-management checks (API must be running)                                                                                                   |
| `mise run test:events`       | Local event, Foundry eligibility/grant, attendance, and spending API/database checks with synthetic accounts and simulated Google Calendar failures (API must be running with calendar disabled) |
| `mise run test:points`       | Local points, leaderboard, and staff moderation checks with synthetic accounts (API must be running)                                                                                             |
| `mise exec -- npm run clean` | Clear Gatsby's generated cache/output                                                                                                                                                            |

Ctrl+C in `mise run dev` stops Gatsby, Go, and the local Supabase containers.
Their Docker images and local database data remain available for the next run.
If you started Supabase separately with `mise run setup` or `mise run db:start`,
use `mise run db:stop` when finished. Normal startup never deletes your database.
Gatsby reloads frontend edits automatically. The minimal Go server currently
needs a restart after backend code changes.

For frontend-only work without Docker: `mise exec -- npm ci --legacy-peer-deps`,
then `mise exec -- npm run develop`. The public site does not need the new API.

### Development cleanup

Run `mise run dev:stop` to clean up after a dev/demo session, including an agent
session that exited unexpectedly. Repeated calls are safe. The command stops
verified processes recorded by `mise run dev` and `mise run demo`, then stops
this checkout's Supabase project without discarding database data. Ownership
records under gitignored `.dev-processes/` include process start times and
identity markers so stale records/reused PIDs do not authorize stopping an
unrelated process. Nothing is killed merely because it uses a development port.

Servers launched directly with npm, separate-server tasks, or older versions of
the scripts are not tracked; stop those in their original terminal. Supabase
uses the project ID in `supabase/config.toml`, which can be shared by multiple
checkouts, so whole-stack cleanup should only run when other sessions are done
using that database. Agents must clean up stacks they start before handoff;
services already running before their session must be preserved.

If Docker is unavailable, application server cleanup still runs, but the command
reports failure because Supabase cannot be inspected or stopped. Start Docker
Desktop and rerun `mise run dev:stop`. This command does not start Docker or reset
the database. A force-killed agent cannot execute handoff instructions; run this
command yourself to recover its recorded servers.

## Local configuration details

Setup fills the values below automatically. To inspect your local connection
details manually, use `mise exec -- npx supabase status`. Its output includes
secrets; do not paste it into issues or commit it.

### Frontend: `.env.development`

```dotenv
GATSBY_API_URL=http://localhost:8080
GATSBY_SUPABASE_URL=http://127.0.0.1:54321
GATSBY_SUPABASE_PUBLISHABLE_KEY=YOUR_LOCAL_PUBLISHABLE_KEY
```

Use the Publishable key printed by `npx supabase status`. These variables are
public browser configuration used by authentication. Restart Gatsby after
editing them. Never put a Supabase secret/service-role key, database password, or
S3 credential in a `GATSBY_*` variable.

The root example also documents existing Gatsby integrations. Their server-side
credentials are separate from the new Go API configuration.

### Backend: `backend/.env`

```dotenv
HOST=127.0.0.1
PORT=8080
FRONTEND_ORIGIN=http://localhost:8000
SUPABASE_AUTH_URL=http://127.0.0.1:54321/auth/v1
DATABASE_URL=postgresql://postgres:YOUR_LOCAL_PASSWORD@127.0.0.1:54322/postgres?sslmode=disable
```

Use the database URL printed by `npx supabase status`, adding `sslmode=disable`
only for the local Docker database. The Go process loads `backend/.env` when
started with `npm run dev:api`; existing process environment variables take
precedence. It does not load Gatsby's environment file.

The API connects directly to Postgres and uses public JWKS for JWT verification.
`SUPABASE_AUTH_URL` defaults to the local issuer when absent, so existing local
env files remain usable. No Supabase admin, storage, or S3 keys are needed. Keep
privileged credentials out of the frontend.

`FRONTEND_ORIGIN` is the single browser origin allowed by the API's CORS headers.
If you open Gatsby at `http://127.0.0.1:8000` instead of `http://localhost:8000`,
update this value to match. CORS is not authentication.

## Run the application

Use `mise run dev` for both servers. If you prefer separate terminals, keep
Supabase running and use:

```sh
# Terminal 1
mise exec -- npm run develop
```

```sh
# Terminal 2
mise exec -- npm run dev:api
```

Go dependencies are downloaded on the first run. Their versions and checksums
are tracked in `backend/go.mod` and `backend/go.sum`.

| Service            | Local address                |
| ------------------ | ---------------------------- |
| Gatsby             | http://localhost:8000        |
| Go API health      | http://localhost:8080/health |
| Supabase API/Auth  | http://127.0.0.1:54321       |
| Postgres           | 127.0.0.1:54322              |
| Supabase Studio    | http://127.0.0.1:54323       |
| Mailpit test inbox | http://127.0.0.1:54324       |

Verify the database connection:

```sh
curl --fail-with-body http://localhost:8080/health
```

A successful response is HTTP 200 with:

```json
{ "database": "connected", "status": "ok" }
```

If the database is unavailable, the API returns HTTP 503 with an `unavailable`
status. Each database check has a two-second timeout. Connection credentials and
raw database errors are not returned to clients. This endpoint is a readiness
check, not a database-independent liveness check.

Press Ctrl+C in `mise run dev` to stop both application servers and Supabase.
The API drains requests and closes its database pool on shutdown. If running
the servers in separate terminals, stop each one with Ctrl+C, then run
`mise run db:stop`; no reset is needed for normal development.

## Demo the signed-in site

To compare the member and the staff dashboard without assembling accounts by
hand:

```sh
mise run demo
```

It reuses or starts local Supabase, Gatsby, and the API, seeds five local demo
personas (`csc-demo-member@pitt.edu`, `csc-demo-foundry@pitt.edu`,
`csc-demo-staff@pitt.edu`, `csc-demo-alumni@pitt.edu`, and
`csc-demo-incomplete@pitt.edu`) with sample profiles and resume PDFs, and prints
the local addresses with each account's roles. You can also run `mise run seed`
standalone while `mise run dev` is running. Reruns are idempotent, so nothing is
duplicated and no env file is overwritten. Accounts are created through Auth and
roles through the API or `grant-staff`; neither managed Auth tables nor `csc`
tables are edited directly. Both commands refuse any service that is not a
loopback address, so they cannot reach a hosted project.

In **Resume Reviews**, the Foundry demo profile has sample feedback, including
a review built on another member's feedback and a review of an earlier PDF.
In **Members**, filter **Interviewed at** by SIG to find the Foundry and alumni
demo profiles. Filter **Current company** by Datadog to find the alumni demo
profile’s shared, unlinked employer label. **My Interviews** lets you add or
remove companies for the current demo account.
With calendar delivery disabled, seeding adds three published events for the
following week, including a Foundry event. Repeated seeding in the same week
reuses the same events.

Gatsby takes the first free port in 8000-8019, which is often not 8000, so the
API started here receives the matching `FRONTEND_ORIGIN` through its environment
rather than an edit to `backend/.env`. An API that is already running has to
allow that origin already; the command stops and says so when it does not.

To open one of the views, go to `/login` (or `/login?dev=member`,
`/login?dev=foundry`, `/login?dev=staff`, `/login?dev=alumni`,
`/login?dev=incomplete`) in a new private window and click one of the **Local
dev** quick sign-in buttons (enabled only in local development when started with
`mise run dev` or `mise run demo`). On `/dashboard/*`, a dev-only **Persona**
switcher pill in the bottom-right corner lets you switch personas in one click.
You can also enter the address, click "Send code", and read the code from
Mailpit:

```sh
mise run demo:code csc-demo-member@pitt.edu
```

The member view has `/dashboard` and `/dashboard/account`. The staff view adds
the Staff link to `/dashboard/staff` with its User Management and Events tools.
Auth sends at most one code per minute per address, so use one private window
per view, or sign out from My Account, rather than switching back and forth.

## Format, lint, and test

```sh
mise run fmt
mise run lint
mise run check
```

`mise run fmt:check` uses the same formatters as `mise run fmt` without writing
files. Prettier respects `.gitignore` and `.prettierignore`; SQL migrations are
outside its scope. The Go formatter comes from the pinned Go toolchain.

`mise run lint` reports undefined names, duplicate keys, unreachable code, and
Rules of Hooks violations. Its flat config sets globals separately for browser
code and Node entry points. The npm task calls the pinned ESLint alias directly
so Gatsby can keep using its own ESLint version during development.
`mise run check` runs the formatting and lint checks before the JavaScript and
Go checks, locally and in CI.

Unit tests cover database availability, cancellation, HTTP routing, and allowed
browser origins, plus authentication failures, JWKS rotation, and browser session
behavior without requiring a running database. Use the curl check above to verify
the database and `mise run test:auth` for real local OTP/session integration.
The existing `/meet` HTTP integration tests skip when Gatsby is not running;
the remaining JavaScript tests and Go tests run in `mise run check` and CI.

## Public meeting tests

The `/meet` scheduler remains accountless and separate from CRM attendance.
Its HTTP tests write meeting data. Start Gatsby with isolated local storage and
no hosted integration credentials before running them:

```sh
meet_test_storage=$(mktemp -d)
MEET_DATA_DIR="$meet_test_storage" \
  UPSTASH_REDIS_REST_URL= UPSTASH_REDIS_REST_TOKEN= \
  GATSBY_NOTION_TOKEN= GATSBY_NOTION_DATABASE_ID= \
  GATSBY_GOOGLE_CLIENT_ID= mise exec -- npm run develop
```

In a second terminal, run:

```sh
MEET_TEST_BASE=http://127.0.0.1:8000 mise exec -- node --test tests/meet/api.test.mjs
```

Confirm that all 16 HTTP tests executed; a skipped suite does not verify the
meeting API. Stop only the server you started and remove only your temporary
storage. See [public-tool invariants](PUBLIC_TOOLS.md) for meeting behavior.

## Contributing

For a bug report, include the affected route, reproduction steps, expected and
actual behavior, and relevant browser/runtime versions. For a feature request,
describe the use case and whether it concerns the public site or CRM. Discuss
substantial changes before implementing them. Keep credentials, private member
data, and raw calendars out of reports and screenshots.

After the CRM merge, target `master` for new feature PRs. Keep each PR focused,
describe what changed and why, link the relevant issue when available, and
report checks, failures, skips, and limitations. Include screenshots for UI
changes without exposing private data. Update the relevant docs when behavior
or setup changes. See the [repository guide](REPOSITORY.md) for active content
sources and public-tool boundaries.

## Runtime versions and CI

`.tool-versions` is the shared Node/Go version list used by mise locally and in
the development-checks GitHub workflow. `.nvmrc` remains for compatibility with
nvm users, not as an onboarding requirement. Netlify's `NODE_VERSION` matches
the Node pin, and `backend/go.mod` currently matches the Go pin. Node 22 is pinned
because Gatsby's Netlify function wrapper crashes when it reads JSON request
bodies under Node 24. Tests detect drift and exercise the copy of that wrapper in
`@netlify/plugin-gatsby`; hosted builds use `gatsby-adapter-netlify`, so also
check JSON POSTs on a deploy preview.
When upgrading, update the matching pins, run `mise install`, rerun setup to
reinstall native Node dependencies, and verify `mise run check` and `mise run build`.
Netlify skips uploading function bundles that are unchanged, and those keep running
on the Node version they were first deployed with. After a Node change, confirm
that the production deploy log does not say `0 new function(s) to upload` and that
`/api/meet/health` reports the expected `node` version. If it did not upload them,
ship a change that alters the compiled functions.

PRs targeting `crm-expansion` or `master` run the same checks and a Gatsby build
using mise. They do not deploy, start Supabase, or need production credentials.

Micronit is optional. On a pull request, eligible collaborators can comment
`@micronit review` for a review or `@micronit <question>` to ask about the
changes. Opening a pull request or pushing commits does not run Micronit.

## Troubleshooting

- **`mise` not found:** install it using the link above, then open a new terminal.
- **Docker unavailable:** start Docker Desktop and wait for its engine to be ready,
  then rerun setup. Do not use `sudo` for project setup.
- **Ports in use:** stop the conflicting local process; defaults are listed above.
- **Old credentials or custom env files:** setup preserves them deliberately.
  Compare the files with the examples and update only the relevant fields from
  local Supabase status. Restart the app servers after changes.
- **Wrong Node/Go version in your terminal:** use `mise exec -- node --version`
  or `mise exec -- go version`. Bare commands may still use your Homebrew versions.
- **Missing dependency after pulling changes:** rerun `mise run setup`.

## Deployment configuration

Set backend environment variables through the hosting service rather than
copying local environment files. Cloud Run needs `HOST=0.0.0.0` and supplies
`PORT`. Set the deployed frontend origin and a database connection string with
the database provider's TLS settings. Keep local, staging, and production
credentials separate. The pool currently permits five connections per API
instance; account for that when configuring service instance limits.

Startup generates an ignored local asymmetric signing key once and applies
pending local migrations without resetting data. Migrations add private Pitt-email
Auth hooks and profile/file tables; they do not edit managed Auth tables. Local
Data API access is disabled while Auth remains enabled. After changing
`supabase/config.toml`, stop and restart local Supabase to load settings. See
[AUTH.md](AUTH.md) and [PROFILES.md](PROFILES.md) for fixtures, checks, and the
separate hosted rollout requirements.
