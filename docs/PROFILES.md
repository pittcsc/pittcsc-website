# Member profiles

**My Account** at `/dashboard/account` lets each signed-in user edit only their
own profile. **Members** at `/dashboard/members` lists active, completed
profiles for other signed-in, completed accounts. Signed-in app screens share a top-right
**My Account** button in the header that links to the editor and a top-left CSC
logo linking to the public website; direct
visits and refreshes use the existing Gatsby client route and Netlify fallback.
Data and files load at runtime and never enter Gatsby's public output.

## Fields and completion

First authenticated API use, including `/auth/session`, creates one empty profile
linked to the verified Supabase Auth user ID. A unique constraint and conflict-safe
insert make provisioning safe to retry and run concurrently. Email comes from the
current Auth identity and is read-only. The OTP/login workflow is unchanged.

Partial saves are allowed. Completion requires first name, last name, graduation
year, and one major. Verified email is supplied by Auth. External usernames,
resume, picture, and career/community details are optional. Incomplete accounts can use My Account and
file uploads but cannot use dashboard, points, event, attendance, or staff
features. The same gate applies to all roles and is rechecked by Go on every
protected request. Removing a required field revokes access until it is restored.

| Field                                               | Rule                                                                                                                                                                                                                                                      |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First, last, preferred name                         | Trimmed text, up to 100 characters each; preferred name is optional for completion                                                                                                                                                                        |
| Graduation year                                     | One integer from 1900 through 2100, or blank while incomplete                                                                                                                                                                                             |
| Majors                                              | Up to eight entries of 120 characters each. The account form offers Computer Science, Information Science, Data Science, Computer Engineering, and Other with a text field. Existing custom majors remain editable; duplicates ignoring case are rejected |
| GitHub, LeetCode, LinkedIn                          | Optional bare usernames, never URLs; a pasted profile URL is reduced to its handle in the browser                                                                                                                                                         |
| Profile picture                                     | Optional JPEG, PNG, or WebP; cropped and resized in the browser. The API accepts at most 5 MiB, 4096 pixels per side and 16 megapixels                                                                                                                    |
| Resume                                              | Optional PDF, at most 10 MiB                                                                                                                                                                                                                              |
| Current company, job title, location                | Optional free text, up to 160 characters each                                                                                                                                                                                                             |
| Bio                                                 | Optional, up to 2000 characters                                                                                                                                                                                                                           |
| Personal website                                    | Optional full HTTPS URL, up to 500 characters                                                                                                                                                                                                             |
| Contact email                                       | Optional valid email, up to 254 characters; must differ from the current verified Pitt sign-in address                                                                                                                                                    |
| Coffee chats, mentorship, referrals, resume reviews | Optional yes/no offers, defaulting to no                                                                                                                                                                                                                  |

An incomplete profile is filled in three questions, and each **Next**
saves, so leaving mid-flow keeps what was answered and returns to the first
unanswered question. After completion, the original profile or attendance link
resumes. Once complete, My Account becomes a responsive page with separate cards
for personal details, education, profile links, career, bio/contact, and community
help offers. These fields save together with **Save profile**. Sharing, alumni
status, profile picture, resume, points, and the account session have their own
cards. File cards support dropping or browsing for a file, then explicitly saving
the selection; their visibility badges reflect the current sharing setting
(resumes remain owner-only). The last successful
save wins if multiple tabs edit the same profile. Failures preserve edits for
retry. Routine token refresh preserves the editor; logout, account changes, and
failed identity verification hide private state and cancel requests.
All members can save these details privately. **Share my profile details** is a
separate, explicit choice available after profile completion; new and existing
accounts start unshared. It exposes the photo, external handles, career details,
bio, website, help offers, and contact email to other completed, signed-in
members, including staff. The owner can stop sharing without deleting saved
information. Removing a required completion field or suspending the account
clears sharing in the same database update; completing or reinstating it requires
a new Share action. The Members directory never includes the sign-in email or
resume. The contact email is displayed only on the member detail page and is not verified or
used to sign in.

Members whose saved graduation year is no later than the current New York year
can use **Mark me as alumni** in My Account. It self-assigns the existing alumni
role without extra permissions. **Remove my alumni status** revokes only that
role, even if the saved graduation year later changes. Both actions are
idempotent and audited. The alumni badge and filter require both the role
and eligible year on each read. Sharing is a separate choice for all members.

Files have separate save, replace, and remove actions. Choosing a picture opens
a preview where the member can drag, zoom, and rotate it. Saving uploads only the
framed square as a JPEG of at most 1024 pixels per side, so large camera photos
fit the API limits; transparent areas become white. Avatars are then decoded and
re-encoded to strip metadata and trailing bytes; WebP is stored as PNG. The default
avatar uses preferred/first name and last-name initials, or a generic placeholder
for an empty profile. PDFs are checked for their header, end marker, and size,
then downloaded as attachments with their original bytes. This validates file
type; it does not scan for malware or repair malformed PDFs.

## Resume autofill

The full My Account editor shows **Autofill from resume** after a resume has
been saved. It is also available for previously uploaded resumes on later
visits. Selecting a replacement file does not change the source until **Save
replacement** succeeds. Initial guided onboarding does not include this feature.

Autofill retrieves the owner's saved PDF through the existing authenticated
`GET /profile/resume` endpoint, then parses it locally in the browser. It uses
Mozilla PDF.js and independently written extraction rules; it does not incorporate
OpenResume source code or send documents to a parsing/AI service. The PDF reader
and its same-origin worker load on demand. There are no new credentials,
backend endpoints, schema changes, or parsing-service charges.

Suggestions target first/last name, majors, graduation year, external profile
handles, personal website, a contact email different from the Pitt sign-in
address, location, current company/title, and an explicit summary section for
bio. They use the existing manual-entry validation. Ambiguous values may be
omitted, and unidentified fields never clear existing values. Preferred name,
help offers, sharing, alumni status, roles, and login identity are not inferred.

Every successful extraction opens an editable **Review resume autofill** modal,
including when profile inputs are empty or already match the resume. Each
suggestion has an inclusion checkbox and an editable input.
Company, job title, and location inputs are always offered in a successful review;
when extraction misses one, its input is blank and can be filled manually.
Members can correct names or other values, uncheck suggestions, or leave inputs blank to skip them;
none of those skipped values clear existing profile information. Majors are
edited one per line. Included edits use the existing profile validation and show
field-specific errors before applying. **Cancel** or Escape preserves the form;
**Apply selected** replaces only the included, nonblank inputs. Native modal focus
containment prevents editing the underlying page until the modal closes and
returns focus to the autofill button. Autofill only edits the draft: members
must click **Save profile** to persist changes. Replacing/removing
the saved resume invalidates pending suggestions. Download/parse failures retain
the draft and allow another attempt; logout/unmount cancels pending work.

This first version targets text-based English PDFs, especially single-column
layouts, with a maximum of 10 pages and 150,000 extracted characters within the
existing 10 MiB file limit. It does not perform OCR or guarantee accuracy on
multi-column/unusual layouts. Scanned, password-protected, unreadable, or overly
long PDFs produce feedback and leave manual editing available. Resume text and
hyperlink annotations are treated as input data, not instructions or executable
content; no linked websites are fetched by the parser. Career extraction supports
explicit company/title/location labels, location alongside header contact links,
inline summary sections, and work roles split across neighboring lines. Wide PDF
alignment gaps preserve separate company/location and title/date columns. A
single explicitly current role is preferred; otherwise the most recently ended
dated experience supplies company/title suggestions. A location in the resume
header takes precedence; when absent, that role's location is offered for review.
The latest role may be a completed internship and its location may be a workplace
rather than the member's residence, so members can edit or exclude those values.
Combined Leadership & Projects headings end work extraction so club/project
dates cannot replace employment suggestions.
Leading middle initials are omitted from the suggested last name. These remain
editable suggestions, not verified employment or identity information.

## Companies and interview discovery

**Members** links to **My Interviews** at `/dashboard/members/my-interviews`.
Check a company after completing a live interview there. Checking saves right
away, and unchecking removes the entry. Multiple rounds with the same company
use one entry. Only the owner can read their full checklist.

**Interviewed at** finds active, completed members who checked that company
and share a separate contact email or a LinkedIn profile. Results label the
matched company and open the member’s existing profile, where their contact
details appear under the usual sharing rules. Withdrawing profile sharing or
removing the last eligible contact method hides interview matches immediately.
The owner’s checklist is still saved.

Members filters apply as soon as they change, so the count on **Filters** always
matches the selected options. **Students only** lists members whose graduation
year has not passed and who are not labeled alumni; it and **Alumni only**
exclude each other. **Class year** matches one graduation year, and **Sort by**
orders by name or class year. The browser keeps the search, filters, sort, and
page in its history entry, so Back, a reload, and the **← Members** link on a
profile restore them. The Members link in the header starts over. Filters are not
in the page URL because analytics receives URLs.

The **Current company** and **Interviewed at** filters combine with the other
directory filters. Both use the same catalog as My Account and My Interviews.
For **Current company**, select a catalog company or type employer text. Catalog selections also find matching shared, unlinked labels.
Company suggestions resolve known aliases and surface likely misspellings.
An explicit **Add** action in either editor adds a missing name to the shared
catalog. In My Account that happens when the profile is saved. Known legacy
employer names link to the catalog automatically. Other legacy labels retain
their existing profile visibility and text search behavior until the owner
chooses a catalog company. If resume autofill supplies a different employer,
confirm it before saving or discard the suggestion to keep the previous employer
and the rest of the draft. Resume Reviews text search includes shared employer
labels, catalog names, and known aliases.

The starter catalog includes the [PrestigeBench company roster](https://prestigebench.com/)
and Pittsburgh employers including PNC, BNY, Gecko Robotics, Federated Hermes,
and Aurora Innovation. Logos are served from this site. See the
[asset sources](company-logo-sources.tsv) for the original artwork.

## Resume reviews

The Resume Reviews board, review buttons on member profiles, and shared review
links require a browser viewport at least 768 CSS pixels wide and 600 CSS pixels
tall. Smaller windows show “Please sign in to desktop or expand your screen.”
Expanding the window opens or restores the review without reloading the page.
Resume uploads and autofill in My Account remain available on smaller screens.

New reviews open on the current PDF. Each saved review opens on the PDF it was
written on, even after a replacement or removal. Earlier reviews are read-only
and remain in the ordered **Review history** list. Uploading identical bytes
while that PDF is current does not create another version.

**New Review** and **Build on this review** start drafts. A highlight, nonblank
comment, or voice note saves the draft. Each reviewer can start one saved review
per resume version per Pittsburgh calendar day and continue editing their own
review while its PDF is current. The reviewer, resume owner, or staff can delete
the whole review, which frees that day's slot. Build keeps quoted feedback
attributed to its original authors; deleting the source also removes its quotes
from later reviews.

A comment link adds feedback to an existing review. Replacing or removing the
current PDF, turning off profile sharing, or disabling the link revokes its URL.
Owners and staff can still read history; peers need profile sharing. A reviewer
can remove their own unavailable review under **My reviews** without reopening
the feedback. Reviewer photos follow existing profile photo visibility.

Legacy archives with saved PDFs are available in History. An older edit
snapshot whose original PDF cannot be established is not shown on a different
PDF.

## Storage and authorization

Migrations create `csc.profiles` and `csc.profile_assets` in a private schema.
Browser roles have no schema/table privileges; both tables enable RLS without
browser policies. Local PostgREST is disabled through `[api].enabled`. Auth remains
available through the gateway. Setup derives its origin from the local storage
endpoint when CLI status omits `API_URL`; no storage keys are copied.

Files are bounded `bytea` values in Postgres. Each profile points to a single
replaceable avatar and its current resume PDF. A new resume uses a new asset ID;
prior PDFs remain stored while a review references them. An unreferenced
noncurrent PDF is removed. Concurrent file writes serialize on the profile row.
Database backups include files; an object-storage migration may be warranted
as file volume grows.

Go verifies Auth and current profile status on every protected request. Suspended
accounts receive 403. Payloads cannot change identity, status, email, roles, or
file references. Ownership always comes from the verified identity. Responses use
`Cache-Control: no-store`; file access also requires a bearer token.

| Endpoint                                           | Behavior                                                                                                                                                                                                                                   |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /auth/session`                                | Provision/check profile, return current verified Auth identity                                                                                                                                                                             |
| `GET /profile`                                     | Own fields, completion, email, file flags, and update timestamp                                                                                                                                                                            |
| `PUT /profile`                                     | Replace editable profile fields; omitted or blank fields are cleared; role fields are rejected                                                                                                                                             |
| `PUT /profile/alumni`                              | Self-assign alumni to the verified caller; empty body; repeat calls are safe                                                                                                                                                               |
| `DELETE /profile/alumni`                           | Remove the verified caller's alumni role; empty body; repeat calls are safe                                                                                                                                                                |
| `PUT /profile/sharing`                             | Set `{ "shared": true/false }` for the verified, completed owner; repeat calls are safe                                                                                                                                                    |
| `GET /profile/avatar`, `GET /profile/resume`       | Retrieve own file; missing files return 404                                                                                                                                                                                                |
| `PUT /profile/avatar`, `PUT /profile/resume`       | Validate and replace own file from a raw binary request body                                                                                                                                                                               |
| `DELETE /profile/avatar`, `DELETE /profile/resume` | Remove own file; repeated removal succeeds                                                                                                                                                                                                 |
| `GET /companies?q=`                                | Authenticated company suggestions from the shared catalog, with exact-match metadata                                                                                                                                                       |
| `GET /profile/interviews`                          | Owner's checked companies and whether their contact information is shared                                                                                                                                                                  |
| `PUT /profile/interviews/{companyID}`              | Check a catalog company for the completed owner; repeat calls are safe                                                                                                                                                                     |
| `POST /profile/interviews`                         | Resolve or add a company by name and check it in the same transaction                                                                                                                                                                      |
| `DELETE /profile/interviews/{companyID}`           | Uncheck a company; repeat calls are safe                                                                                                                                                                                                   |
| `GET /members?q=&companyId=&interviewCompanyId=`   | Paginated active, completed directory with combinable name, company, student, alumni, class year (`graduationYear`), and resume filters and a `sort` of `name`, `class_asc`, or `class_desc`; the legacy `company` text filter still works |
| `GET /members/{id}`                                | Member profile with name, majors, year, optional handles/career details/help offers, alumni label, all-time points, and 7-day rank                                                                                                         |
| `GET /members/{id}/avatar`                         | Authenticated avatar bytes for an eligible profile                                                                                                                                                                                         |

These member endpoints require the viewer's completed active account. Staff can
open an active incomplete profile by ID from User Management, but incomplete
accounts do not appear in the directory or member leaderboards. The response
never includes sign-in email, resume, or point claim links. Directory cards show company
and job title only when shared; the full profile shows other optional fields
only when shared. The avatar route also checks the owner's current sharing
choice, including for staff. Basic name, majors, graduation year, eligible
alumni label, and points remain visible regardless of sharing. Company search
ignores unshared companies so hidden data cannot affect results. Browser roles
have no direct database access.

## Local verification and hosted handoff

With Docker running, use `mise run db:start` to apply pending local migrations
without resetting data. Restart local Supabase once when adopting the changed API
setting. Existing env files remain intact. With Go and Gatsby running:

```sh
mise run check
mise run test:auth
mise run test:profiles
docker exec -i supabase_db_pittcsc-website psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/profiles.sql
```

Stop Gatsby development before running `mise run build` so both processes do not
write the same cache/output directories.

`test:profiles` refuses nonlocal URLs and creates real OTP/Mailpit fixtures named
`csc-profile-test-*`. It checks concurrent first use, partial saves, completion,
protected fields, ownership, contact-email validation, sharing and unsharing,
hidden search and avatar access, alumni year eligibility, employer aliases and
typos, concurrent company and interview writes, interview contact visibility,
concurrent sharing and profile writes, file limits/replacement/removal, suspension, logout, and Data API
isolation. It temporarily suspends only its synthetic application
profile and restores it in `finally`; it never edits managed Auth tables.
Synthetic accounts/profiles/mail remain for inspection, and sessions are signed
out. The SQL check verifies browser-role isolation.

For browser review, sign in, save a partial profile, complete it with multiple
majors, reload the nested URL, and upload/replace/remove both files. Check narrow
screens, retries, and logout while requests are pending.

For resume autofill, upload a synthetic text PDF, confirm the button appears,
and exercise cancellation and application with populated/unsaved fields. Edit a
suggested name, uncheck a suggestion, leave another blank, and verify that invalid
selected edits prevent application until corrected or excluded. Check
that unidentified fields survive, custom majors stay editable, and only **Save
profile** persists the result. Repeat after reloading, replacing, and removing
the resume; also check an unreadable/scanned PDF, download failure/retry,
keyboard focus/Tab containment and Escape in the modal, and mobile width. The focused
`tests/account/resume-*.test.mjs` tests run in `mise run check` and cover actual
PDF text extraction, mapping/validation, confirmation, retries, duplicate clicks,
and cancellation without requiring hosted services.

Hosted rollout is separate: review/apply the migration to the intended project,
disable its generated Data API while retaining Auth, deploy Go and Gatsby, and
repeat the walkthrough. The hosted Auth test deployment in [AUTH.md](AUTH.md)
predates profiles. Do not copy local credentials or apply remote migrations
without explicit authorization.
