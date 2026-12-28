# Staff events and Google Calendar

Active staff manage events at `/dashboard/staff/events`, through the **Events**
card beside User Management. Any active staff member can draft, publish, edit,
cancel, and explicitly sync events. Go checks the verified Auth session and current
database roles/account status for every request; mutations recheck active staff
after acquiring the event lock.

## Agreed first release

These decisions refine issues [#163](https://github.com/pittcsc/pittcsc-website/issues/163)
and [#164](https://github.com/pittcsc/pittcsc-website/issues/164):

- **Save event** publishes immediately. Publication requires a title (up to
  200 characters), location (500), start, and end. Description is optional
  (5,000) and appears on the public calendar after publication.
- Staff may mark an event as a **Foundry event** on creation or edit. The CRM
  keeps this flag in event history. The public calendar description appends
  `Foundry event`; the title is unchanged.
- All times use `America/New_York`, including when the browser is elsewhere.
  Dates are supported from 2000 through 2100, and end must follow start.
  The form sends local wall times; Go converts them to UTC. Nonexistent and
  ambiguous times during DST transitions are rejected instead of silently shifted.
- The fixed destination is the existing public CSC calendar maintained through
  `pittcsc@gmail.com`: `f64u131to44gn3tn8g62ov2u1s@group.calendar.google.com`.
  There is no calendar picker or calendar embed in the staff tool.
- The CRM owns title, description, location, and times. Saves update the existing
  Google entry. Changes made directly in Google do not flow into the CRM and
  are overwritten by a subsequent save/sync.
- Cancellation removes the Google entry and retains the cancelled CRM record
  and history. Cancelled events are read-only and available in the Cancelled list.
- The member dashboard now lists up to three active CRM events that have not
  ended. A member event detail page and a link back from Google remain deferred.
  The public Notion event cards and existing calendar embeds keep their current
  implementation.
- Recurring/all-day events, invitations, Drive/Slides, and importing existing
  Google events are outside this release. Attendance is described below.

## Semester planner

Events opens to the current Pittsburgh semester: **Spring** (January 1–June 30)
or **Fall** (July 1–December 31). The arrows by the semester name browse earlier and
later semesters. Events are listed in date order, with unscheduled drafts at the
bottom. **All** shows published events and drafts; **Past** and **Upcoming**
show published events based on their end time, with in-progress events in Upcoming.
**Drafts** and **Cancelled** show only those statuses.

Select an event name to open its editor. **New event** opens the same editor with
the viewed semester preselected. The location defaults to **5317 Sennott Sq.**
and the times to **8:00–9:00 p.m. Eastern**; all three are editable. Select one
event date for both times. A draft can stay **Unscheduled**, get a target
week, or have a date with time TBD (select the date and clear both times).
Once a start time is set, its Pittsburgh date determines placement; a legacy
end-only draft uses its end date.
Unassigned drafts without dates appear in the current semester until staff assign
them. The editor flags cross-semester moves before saving and returns to the
destination semester after a save.

**Food** and **Speaker(s)** are optional staff-only planning notes, with up to
500 characters each. They are excluded from member views and Google Calendar.

## Templates and drafts

From the new event editor, open **Use an event as a template**. Search the full event
history by title or location and filter for **All**, **Drafts**, or **Published**.
The picker shows the most recently updated matches first, with the status, date,
and location on each result.

The form copies the title, location, description, and Foundry designation. Food
and speaker notes are not copied. The form
keeps any dates already entered and asks before replacing edited details. Staff
can also select **Use as template** from an open draft or published event. If the
source has unsaved edits, the action opens its saved details in a new tab and
shows a toast in the original editor, where the edits stay open. A new event
started from the detail action has a blank date, the default times, and its own
identity.

**Save draft** requires a title. Location, description, date, and times can
be left blank. Dates that are entered follow the normal New York time and
ordering rules. Any active staff member can reopen and update the event from
**Drafts**, publish it with **Save event**, or confirm **Delete draft**.
Publication keeps the event ID and history and enables its calendar, attendance,
and spending tools. Drafts are private to staff. After publication, use
the existing cancellation workflow to close an event.

## Member dashboard

**Upcoming Events** (`/dashboard`) is the landing page for active signed-in
accounts, including staff. Its navigation link returns here from My Account or
Staff. The page fetches `GET /events/upcoming` at runtime from Go. The endpoint verifies the Supabase
session and current active profile, then returns at most three active CRM events
whose end is in the future. Events already in progress come first, followed by
future events in start-time order. Calendar sync status does not affect inclusion:
the CRM record is authoritative. The response contains only event ID, title,
location, description, start, end, Foundry event flag, and the viewer's current
eligibility; creator, audit, and calendar delivery
details remain staff-only. Responses are uncached.

Cards show the title, Eastern Time range, location, and a truncated description.
Foundry cards show **Foundry event** and **Eligible** or **Not eligible** at
the bottom of the card, without an explanation. Ineligible members can still
see the event.
An event in progress has a label. Cards are informational and do not open the
attendance route or record check-in. When fewer than three events qualify, the
home shows those available; with none it shows an empty message. Loading and
API failures have separate states, with a retry action for failures. Incomplete
accounts are sent to My Account before this page can load. Both lists refresh
when the page regains focus.

**Add to Google Calendar** beside the page title opens Google Calendar's own
prompt to add the public CSC calendar to the member's calendar list. New and
changed events then appear there without further action. Members get view-only
access, controlled by the calendar's sharing settings in Google; the CRM does
not request access to a member's Google account and cannot tell whether they
have already added the calendar, so the link is always shown.

## QR attendance

Every published CRM event, including one created before attendance was added, has a
stable URL at `/attendance/<event-id>`. The staff event detail shows its branded
QR code and its clickable sign-in/check-in URL. It offers **Copy QR image**,
PNG/SVG downloads, and a transparent or white background. The URL uses the Go
API's configured `FRONTEND_ORIGIN`, so
hosted deployments must set that value to the public HTTPS website origin. The
API refuses to start on a nonlocal bind address with a localhost or private
frontend origin. Event edits
and Google Calendar failures do not change the URL. The QR contains only this
URL; it contains no user details or credentials.

A signed-out visitor at an ordinary event can choose **Sign in** or **Check in as
a guest**. Guests explicitly submit first name, last name, graduation year, and
an unverified `@pitt.edu` email on a separate page. A successful submission
returns them to the public homepage with confirmation. The form keeps their
entries if submission fails. Guest attendance does not create or link a CSC
account, award points, or count toward Foundry status.

Visitors who choose **Sign in** use Pitt email OTP. An incomplete account then
finishes profile setup and returns to the same attendance page. The page shows
the event title and signed-in email. The visitor must explicitly click
**I'm Here!** to check in. Scanning, page loads, and login completion never
record attendance. Any active, completed CSC account can check in to an ordinary
event. A Foundry event also requires current `staff`
role, at least 50 awarded points in the preceding 30 days, or an active 30-day
staff grant. Honor-system awarded points count. The old permanent `foundry` role
alone does not qualify. Go evaluates eligibility from Postgres at check-in,
including when staff change the event flag after publishing. Existing check-ins
remain recorded when points expire, a grant is revoked, or the flag changes;
repeated submissions return the original check-in time.
Check-in stays open after event creation, even after its scheduled end, until
staff cancel the event. A cancelled event closes check-in but retains its roster.
A static QR can be shared, so this workflow does not prove physical presence.

For member check-in, the Go API verifies the current session and account status.
A database lock coordinates check-in with cancellation and suspension, and the unique
`(event_id, auth_user_id)` key makes retries and concurrent submissions return
the original check-in time. Staff see the count and a paginated roster in event
details; ordinary members can read only their own check-in state. Guest
submissions are unique per event and normalized email. A matching verified
member check-in takes precedence in the event roster, regardless of submission
order. Staff see names, Pitt emails, and check-in times, plus a **Guest** label
and graduation year for guest rows. The CSV and budget package attendee list
include guests with name and email, including for cancelled events. The
academic-year member report excludes guest check-ins. An empty roster exports
the CSV header only. Manual attendance corrections remain follow-up work.

| Request                                    | Purpose                                                           |
| ------------------------------------------ | ----------------------------------------------------------------- |
| `GET /attendance/{id}`                     | Authenticated event title/status and own check-in time; no write  |
| `POST /attendance/{id}`                    | Explicit authenticated check-in for the verified user             |
| `GET /attendance/{id}/guest`               | Public check-in availability; no roster, attendee data, or writes |
| `POST /attendance/{id}/guest`              | Explicit guest check-in for an active ordinary event; returns 204 |
| `GET /staff/events/{id}/attendance?page=1` | Staff-only count and 25-person roster page                        |
| `GET /staff/events/{id}/attendance.csv`    | Staff-only full attendance CSV with name and email                |

The `20261009000000_attendance.sql` and `20261218000000_guest_attendance.sql`
migrations create the private member and guest check-in storage with RLS and no
browser grants. Apply pending migrations locally with
`mise exec -- npx supabase migration up --local`; never apply it to a hosted
database without authorization for that target.
The Foundry event migration adds `csc.events.foundry_event` and private,
audited `csc.foundry_grants`; see [staff grants](STAFF.md#foundry-grants).

## Spending and receipts

The staff event detail has a **Spending** card below Event details. **Add receipt**
opens a dialog with the photo (previewed once chosen) and its amount; both are
required. A failed upload keeps the dialog open so it can be retried, while
Cancel, Esc, or a click outside the dialog discards the draft. The card shows
a read-only **Total spent**, which the API computes as the sum of the event's
receipts; there is no way to set the total directly. **Edit amount** on a
receipt changes its amount in place. **Export budget package** downloads a PDF
for budget requests (described below).

Members, foundry, and alumni accounts without `staff` cannot read or change
spending; Go checks the current database roles on every request and rechecks
active staff inside each write transaction. Spending stays editable after an
event is cancelled, because money may already have been spent. Amounts and
receipts never reach Google Calendar, the member home, or Gatsby build output.

- Each receipt amount is integer cents from $0 to $100,000. The form accepts
  input like `1,234.50` or `$40`.
- Each event holds up to 25 receipts. The browser downscales photos to at most
  2400 pixels on the long edge and uploads JPEG; if it cannot decode a file, it
  uploads the original. The API accepts JPEG, PNG, or WebP up to 10 MB and 4096
  pixels per side, then decodes and re-encodes it as JPEG or PNG, dropping
  metadata such as photo location. HEIC files work only when the browser can
  decode them for downscaling; otherwise the API rejects them with a message.
- The browser assigns a UUID once per photo and amount, so retrying a failed
  upload reuses the same receipt. Reusing an ID with a different amount or event
  returns 409. A lock on the event row keeps concurrent uploads within the
  25-receipt limit. Removal is idempotent.
- An amount edit sends the amount the editor started from. If another staff
  member changed it meanwhile, the API returns 409 and the card reloads the
  current amounts; retrying an edit that already committed succeeds. Edits are
  not recorded in event History, and the receipt keeps its original uploader.
- Receipt images are served with `Cache-Control: no-store` and a sandboxed CSP,
  and are scoped to their event: a receipt ID cannot be read or removed through
  another event. The card shows each receipt's amount, uploader, and time.

### Budget package

`GET /staff/events/{id}/budget-package` returns a Letter-size PDF generated by
Go, downloaded as `budget-package-<date>-<title>.pdf`. It starts with the event
title, Eastern start time, location, attendee and receipt counts, and total.
Then comes a three-column table, `#`, `Name`, and `Email`, numbering every
checked-in attendee from 1 in check-in order (earliest first). The name is the
profile's first and last name, falling back to the preferred name, or blank if
the profile has none. The table header repeats on each page, and over-long
values are cut off with "…". Below the table, every receipt photo follows with
its number, amount, uploader, and date, each scaled to fit the page width
and at most one page tall.

The PDF reads the event, full roster, and receipts in one database snapshot,
uses no external services, and is generated on request without being stored. It
embeds the Go fonts (BSD-licensed, from `golang.org/x/image`), which cover
Latin, Greek, and Cyrillic; other scripts such as CJK names render as empty
boxes. The PDF contains attendee emails and should be shared only as needed for
the budget request. It is built in memory, so an event with 25 full-size receipts
produces a large file.

The `20261016000000_event_expenses.sql` migration creates private
`csc.event_receipts` with RLS and no browser grants. Receipt bytes are stored in
Postgres, like profile files. Spending changes are not part of the event History
list.

## Delivery and recovery

The event and its mutation audit commit to Postgres **before** contacting Google.
Calendar success is a separate result. Saved records have `pending`, `synced`,
`failed`, or `disabled` delivery status; those are integration statuses, not extra
publishing states. The dashboard shows the Google event URL after successful sync.

There are no background retries, calendar watches, or automatic periodic checks.
Each save makes one explicit sync attempt. **Sync to Calendar** is available for
every active event and uses its latest saved data. It sits beside the warning at
the top of the page while delivery is unconfirmed, and in the **Manage event** card
otherwise. If the Google entry was manually
deleted, this action recreates it. A failed cancellation prominently reports that
the Google entry may remain public and offers **Retry calendar removal**.
If calendar delivery is disabled when staff cancel an event, the semester planner
shows **Calendar removal not confirmed** alongside **Cancelled**. Staff can use
**Retry calendar removal** in the event editor after reconnecting Google Calendar.

A timed-out browser or process can leave delivery pending. Staff reload the event
and sync again to confirm Google state. If Google is updated but saving the result
fails, the next sync reconciles the same calendar entry. Raw Google/database errors
and credentials are never returned to the browser.

## Storage, retries, and concurrency

The migration creates private `csc.events` and `csc.event_audit` tables, with RLS
enabled and no browser grants. Event identity and history survive cancellation.
Draft deletion removes the draft and its history. Saves, publication, and
cancellation record the authenticated staff actor, time, action, and snapshot.
Every completed sync attempt records its result. Staff can browse the history,
including older entries. Actor IDs and creator IDs survive account removal.

The create form generates an event UUID once and reuses it after failed requests.
`PUT` creation retries therefore refer to one CRM record. Optimistic versions
reject stale edits with 409 and a reload action. Repeating an identical save or
cancellation does not duplicate its mutation audit entry.

A Postgres session advisory lock per event serializes saves, draft deletions,
syncs, and cancellations across API instances. It spans short database transactions and the
bounded Google request; the connection is explicitly unlocked before returning to
the pool, or discarded if unlock cannot be confirmed. There is no open database
transaction during Google network calls. This prevents an older sync from
overwriting newer data or resurrecting a cancelled event.

Google event IDs are allocated before external insertion and reused after
timeouts. An insert conflict is reconciled with the existing entry. A deleted
Google ID can remain a tombstone; its replacement ID is committed before another
insert, so retries never allocate a second replacement for the same uncertain
attempt. Removal treats an already absent/deleted entry as success.

## API

The staff event routes below require active staff and return uncached private
responses. The member list and attendance routes require an active signed-in
account.

| Request                                                     | Purpose                                                                                                                                                                 |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /events/upcoming`                                      | Three upcoming or in-progress CRM events for the member home                                                                                                            |
| `GET /staff/events/semester?semester=2027-01-01&filter=all` | All matching events in one semester, without event pagination. Omit `semester` for the current Pittsburgh semester and `filter` for `all` (published events and drafts) |
| `GET /staff/events?filter=upcoming&page=1`                  | Paginated staff event list retained for existing API callers                                                                                                            |
| `GET /staff/events?filter=templates&page=1`                 | List 25 template candidates. Optional `q` searches title and location and `status` accepts `draft` or `active`                                                          |
| `GET /staff/events/{id}`                                    | Saved event and delivery status                                                                                                                                         |
| `PUT /staff/events/{id}`                                    | Save a draft, publish a draft, or save a published event                                                                                                                |
| `DELETE /staff/events/{id}?version=1`                       | Delete a draft at the version staff last read                                                                                                                           |
| `POST /staff/events/{id}/cancel`                            | Save cancellation, then attempt calendar removal                                                                                                                        |
| `POST /staff/events/{id}/sync`                              | Explicit delivery/removal of the latest saved record                                                                                                                    |
| `GET /staff/events/{id}/history?before=`                    | History, newest first, 25 entries; cursor is the last audit ID                                                                                                          |
| `GET /staff/events/{id}/expenses`                           | Total spent (cents, sum of receipts) and receipt list with amounts                                                                                                      |
| `PUT /staff/events/{id}/receipts/{receiptId}?amountCents=`  | Upload one receipt image and its amount under a client-generated UUID                                                                                                   |
| `GET /staff/events/{id}/receipts/{receiptId}`               | Receipt image                                                                                                                                                           |
| `PUT /staff/events/{id}/receipts/{receiptId}/amount`        | Change `{"amountCents", "previousAmountCents"}`; returns the updated total and receipts                                                                                 |
| `GET /staff/events/{id}/budget-package`                     | PDF of the numbered attendee table followed by every receipt image                                                                                                      |
| `DELETE /staff/events/{id}/receipts/{receiptId}`            | Remove a receipt; repeat removals succeed                                                                                                                               |

Save JSON accepts `title`, `location`, `description`, `start`, `end`,
`foundryEvent`, `food`, `speakers`, `placement`, `version`, and `draft`. Send `draft: true` to create or edit an
unpublished draft. Omit it or send `false` for a published save with calendar
sync. Dates use `YYYY-MM-DDTHH:mm` in New York. Use version 0 for creation and
the returned version for edits. Cancellation JSON contains `version`. The API
owns actor, calendar IDs, timezone, and event status. GET requests are read-only.
For a draft without timestamps, `placement` can hold a semester start
(`YYYY-01-01` or `YYYY-07-01`), an optional target week (its first day within the
semester), or a date (`YYYY-MM-DD`) that determines the semester. An empty
placement object clears the assignment. Omitted planning fields are preserved on
edit where applicable; publication clears tentative placement.

## Server configuration and calendar ownership

Calendar delivery defaults to `GOOGLE_CALENDAR_MODE=disabled`. The API can save
events without any Google credentials and reports that setup is needed. Ordinary
local onboarding does not connect to Google. Existing env files are preserved.

For an authorized hosted rollout:

1. Use a club-maintained Google Cloud project and dedicated service account.
   Enable the Google Calendar API for that project.
2. A maintainer of `pittcsc@gmail.com` shares the existing calendar with the
   service account email, granting **Make changes to events**. It does not need
   permission to manage sharing, read Gmail, or impersonate club members.
3. Configure service-account Application Default Credentials on the Go server.
   The adapter requests only `https://www.googleapis.com/auth/calendar.events`.
   Use the server's attached service identity when supported; otherwise mount a
   service-account JSON secret and point `GOOGLE_APPLICATION_CREDENTIALS` to its
   path. Personal user OAuth credential files are refused. Never place credentials
   under `GATSBY_*`, in browser code, in the repository, or in logs.
4. Set `GOOGLE_CALENDAR_MODE=google`. The fixed CSC calendar is the default.
   Staging must use a separate calendar and service identity, with server-only
   `GOOGLE_CALENDAR_ID` set to that nonproduction calendar. Do not point local
   fixture tests at a live Google connector.
5. Verify create/edit/remove with a deliberately created rollout test event, then
   manually sync any saved CRM events that need delivery. Enabling the connector
   does not automatically replay old events.

Club maintainers own the Google Cloud project, calendar sharing, hosting secret,
and service-account handoff. Prefer credentials without downloaded keys when the
hosting environment supports them. If using a key, rotate by issuing a replacement,
updating the hosted secret, restarting/redeploying the service, verifying a manual
sync, then revoking the old key. Remove obsolete calendar grants when replacing
the service identity. Live Google authorization and hosted deployment are separate
from local implementation and have not been performed by these tests.

Google references: [event creation](https://developers.google.com/workspace/calendar/api/guides/create-events),
[event IDs and scopes](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert),
[calendar sharing](https://developers.google.com/workspace/calendar/api/concepts/sharing),
and [service-account authorization](https://developers.google.com/identity/protocols/oauth2/service-account).

## Verification and local fixtures

Run `mise run check` and `mise run build`. Unit tests cover denied access across
role combinations, protected fields, validation/DST, Google payloads, outages,
lost responses, insertion conflicts, manual deletion, and idempotent removal.
`mise run seed` adds unscheduled, target-week, date-only, and scheduled draft
examples for the current semester without overwriting edits to existing demo events.

With local Supabase and the updated Go API running in disabled mode:

```sh
mise run test:events
# If using an API on another local port:
TEST_API_URL=http://localhost:8081 mise run test:events
```

The script refuses nonlocal URLs and requires the running API to report disabled
calendar delivery before writing fixtures. It creates synthetic users through
Supabase Auth, verifies OTP through Mailpit, provisions two staff fixtures, and
checks the real API and database. It also runs the Go store integration tests with
the race detector and a simulated calendar, including outages, uncertain inserts,
manual retries/recreation, concurrent creates, and concurrent sync/cancellation.
These tests leave synthetic upcoming, past, and cancelled events plus audit
history for local inspection; they sign out their test sessions. Database tests
skip during ordinary `mise run check` and are exercised by `test:events`.

No database reset, hosted migration, Google invitation, or production calendar
write is part of the local test flow.
