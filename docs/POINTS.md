# CRM points

On **Points** (`/dashboard/points`), choose a category, paste an HTTPS link,
and confirm the activity. A summary or solution is optional. Omitted, empty,
and whitespace-only notes are stored as absent. Provided notes can be up to
10,000 characters after trimming surrounding whitespace.

Submission history and staff point claims preserve indentation and highlight
recognizable code snippets. To mark a snippet explicitly, wrap the entire
summary in triple backticks on separate lines. Use **Copy code** to copy
the snippet with its original line breaks and indentation, without the fences.

See the [form with an empty description](images/optional-description.png)
and a [code example in submission history](images/formatted-solution.png).

Each accepted link awards 10 points immediately. A PR and its included commits
count as one contribution. There is no earning cap.

This first release uses the honor system for authorship, reading, PR/commit
overlap, and public reachability. The API checks URL format and supported hosts
but does not fetch external pages. These honor-system awards count toward
Foundry event eligibility, while the legacy `foundry` role remains separate.

## Scores and visibility

- Points and My Account show the owner's all-time and rolling 30-day scores.
  My Account shows the three newest claim links, dates, and statuses, with a
  link to the full history page also linked from Points. Staff can inspect
  claims in their moderation tool. Older claims remain visible without summaries.
- Completed signed-in users see the top 10 active, completed accounts with
  points on each leaderboard who have sharing enabled, plus their own rank if
  outside the top 10. Sharing starts enabled for new accounts and can be turned
  off during profile setup or in **My Account**. Existing preferences are
  preserved. Names link to member profiles, where participating members share
  their points, 7-day rank, and
  full history (including links, summaries, dates, and claim statuses) with
  other signed-in members who have completed their profiles. Opting out hides
  this information and preserves the owner’s points and history.
- The rolling leaderboard covers the preceding 7 days (168 hours), and the
  owner's rolling score and Foundry status the preceding 30 days, both measured
  from the original award time. Submitting old work today awards points today. Restoring a claim keeps
  the original award time. Suspended accounts retain claims but leave the boards.
- Withdrawn and revoked claims contribute zero points. Owners can withdraw a
  claim; staff can revoke, restore, or correct one with an audit reason. Revoked
  reasons are visible to the owner.

**Visualize** on Point claims (`/dashboard/staff/point-claims?view=visualize`)
replaces the review list with two charts: awarded points by activity, and
awarded points by member. The member chart lists every person with awarded
points and leaves out anyone at zero. Choosing a member's name opens that
profile under Members. Back returns to the review list.

## Foundry status

**Foundry** (`/dashboard/foundry`) explains the rules, shows the owner's
status card, and lists member benefits. Active Foundry members get first dibs
on select initiatives such as site visits and Dev Lab, access to
Foundry-exclusive events, and a community of peers to build and learn with.
A member is active while their awarded points in the same rolling 30-day window
as the owner's 30-day score reach 50, or while a staff grant is active. There is
no monthly reset.
Claims count from their original award time, including restored claims, and
withdrawn or revoked claims count zero. An active status reports `activeUntil`:
when it lapses if no new points are awarded or grant renewed. The response
also reports `grantExpiresAt` for an active staff grant. A grant expires exactly
30 days after staff give or renew it.

Current points or an active staff grant allow check-in to a Foundry event,
subject to the active-account and completed-profile checks. Staff qualify
without points or a grant. Neither points nor grants add or remove the legacy
permanent `foundry` role.

## Data and authorization

`csc.point_categories` stores category labels and current values.
`csc.point_claims` stores the verified owner, category, normalized link,
original award time, points awarded, and current status. Keeping
`points_awarded` on each claim preserves historical rates if a category changes.
`csc.point_claim_links` reserves every normalized link a person has claimed,
including old links after staff corrections; each person can claim a link only
once for its lifetime and across categories. Different people may claim the same
link. `csc.point_claim_audit` records status and correction changes. Database
uniqueness makes concurrent submissions safe.

All four tables are in the private `csc` schema with RLS enabled and no browser
role grants. The Go API verifies the bearer token, current account status, and
profile completion on
every request, derives ownership from the verified identity, and checks the
current staff role for moderation. Neither submitted roles nor user IDs grant
access. The public Gatsby build contains no point or claim data.

| Endpoint                                          | Access                    | Behavior                                                                                                            |
| ------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `GET /points/categories`                          | Active, completed account | Current activity choices and values                                                                                 |
| `GET /points/me?page=1`                           | Owner                     | Scores and 20 newest claims per page                                                                                |
| `POST /points/claims`                             | Active, completed account | Submit `{category,url,summary,affirmed:true}`; `summary` is optional                                                |
| `DELETE /points/claims/{id}`                      | Owner                     | Withdraw an awarded claim                                                                                           |
| `GET /points/leaderboard?period=all\|7d`          | Active, completed account | Top 10 and own rank                                                                                                 |
| `GET /points/leaderboard/{id}/submissions?page=1` | Active, completed account | 20 newest submissions per page for an eligible member with leaderboard sharing enabled. Staff reasons stay private. |
| `GET /points/foundry`                             | Owner                     | Name, 30-day points, threshold, window, active flag, `activeUntil`, and `grantExpiresAt`                            |
| `GET /staff/points/claims?page=1`                 | Staff                     | 20 newest claims per page                                                                                           |
| `GET /staff/points/summary`                       | Staff                     | Awarded points by activity and by member, plus claim counts by status                                               |
| `POST /staff/points/claims/{id}/revoke`           | Staff                     | Revoke with `{reason}`                                                                                              |
| `POST /staff/points/claims/{id}/restore`          | Staff                     | Restore with `{reason}`                                                                                             |
| `PUT /staff/points/claims/{id}`                   | Staff                     | Correct with `{category,url,reason}`                                                                                |

For LeetCode, open the Submissions tab, select your submission, and copy its
HTTPS URL. The link must match `leetcode.com/problems/{slug}/submissions/{id}`
with a numeric ID. Existing points from published solutions are preserved.
Project contributions accept `github.com/{owner}/{repo}/pull/{number}` or
`github.com/{owner}/{repo}/commit/{hash}`. Papers can use any HTTPS URL. Simple variants such as fragments, trailing slashes,
tracking parameters, and GitHub URL subpages normalize to one link. Paper
links retain meaningful query parameters. This is not a semantic duplicate
check: alternate sites or URLs for the same work need staff review.

## Local verification

Apply the migration only to the local Supabase database, then run:

```sh
mise run check
mise run build
mise run test:points
docker exec -i supabase_db_pittcsc-website psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/points.sql
```

`backend/internal/points/store_integration_test.go` exercises concurrent
claims, duplicate links, score and Foundry window changes, moderation, audit
entries, and corrections against a **synthetic active local** Auth/profile fixture opted in to the leaderboard when
`POINTS_TEST_DATABASE_URL` and `POINTS_TEST_USER_ID` are set. It refuses a
non-loopback database and skips in the regular check suite when no fixture is
configured. The test removes its own claim afterward.

Hosted migration and deployment are separate operations. For the summary limit
change, apply the migration before deploying the API, then deploy the frontend.
Do not apply hosted migrations without reviewing them for the intended
environment or mix local, staging, and production credentials or data.
