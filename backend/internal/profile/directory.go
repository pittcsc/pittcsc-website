package profile

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

var (
	ErrMemberNotFound = errors.New("member not found")
	ErrInvalidSearch  = errors.New("invalid directory search")
)

const DirectoryPageSize = 24

// Eligibility is evaluated in Postgres for every read, including avatar bytes.
// Auth identity, status, and profile completion never come from the browser.
const activeMemberSQL = `p.account_status = 'active' and u.email_confirmed_at is not null
	and u.deleted_at is null and not u.is_anonymous
	and (u.banned_until is null or u.banned_until <= now())`
const sharedContactEmailSQL = `p.details_shared and p.contact_email is not null
	and lower(p.contact_email) is distinct from lower(u.email)`
const completeMemberSQL = `p.first_name is not null and p.last_name is not null
	and p.graduation_year is not null and cardinality(p.majors) > 0`

// DisplayNameSQL is the displayed member name for queries using the profile alias p.
const DisplayNameSQL = `concat_ws(' ', coalesce(p.preferred_name, p.first_name), p.last_name)`

type DirectoryMember struct {
	ID             string     `json:"id"`
	Name           string     `json:"name"`
	GraduationYear *int       `json:"graduationYear"`
	Majors         []string   `json:"majors"`
	HasAvatar      bool       `json:"hasAvatar"`
	HasResume      bool       `json:"hasResume"`
	IsAlumni       bool       `json:"isAlumni"`
	CurrentCompany *string    `json:"currentCompany"`
	InterviewedAt  *string    `json:"interviewedAt,omitempty"`
	JobTitle       *string    `json:"jobTitle"`
	Bio            *string    `json:"bio,omitempty"`
	ReviewCount    int        `json:"reviewCount,omitempty"`
	CommentCount   int        `json:"commentCount,omitempty"`
	ResolvedCount  int        `json:"resolvedCount,omitempty"`
	ArchiveCount   int        `json:"archiveCount,omitempty"`
	ReviewedByMe   bool       `json:"reviewedByMe,omitempty"`
	LastActivityAt *time.Time `json:"lastActivityAt,omitempty"`
}

type PublicMember struct {
	DirectoryMember
	GitHubUsername          *string `json:"githubUsername"`
	LeetCodeUsername        *string `json:"leetcodeUsername"`
	LinkedInUsername        *string `json:"linkedinUsername"`
	Location                *string `json:"location"`
	PersonalWebsite         *string `json:"personalWebsite"`
	ContactEmail            *string `json:"contactEmail"`
	OffersCoffee            bool    `json:"offersCoffee"`
	OffersMentorship        bool    `json:"offersMentorship"`
	OffersReferrals         bool    `json:"offersReferrals"`
	OffersResumeReview      bool    `json:"offersResumeReview"`
	PointsLeaderboardShared bool    `json:"pointsLeaderboardShared"`
	AllTimePoints           int     `json:"allTimePoints"`
	Rank7Days               *int    `json:"rank7Days"`
	Complete                bool    `json:"complete"`
}

type DirectoryPage struct {
	Members  []DirectoryMember `json:"members"`
	Total    int               `json:"total"`
	Page     int               `json:"page"`
	PageSize int               `json:"pageSize"`
}

type DirectorySearch struct {
	Name               string
	Company            string
	CompanyID          string
	InterviewCompanyID string
	Alumni             bool
	Students           bool
	GraduationYear     int
	HasResume          bool
	ReviewedByMe       bool
	Sort               string
	ViewerID           string
	Page               int
}

func ParseDirectorySearch(query, company, alumni, rawPage string) (DirectorySearch, error) {
	return ParseDirectorySearchFilters(query, company, alumni, "", rawPage)
}

func ParseDirectorySearchFilters(query, company, alumni, hasResume, rawPage string) (DirectorySearch, error) {
	unsafe := func(value string) bool {
		return !utf8.ValidString(value) || strings.ContainsFunc(value, func(character rune) bool {
			return unicode.IsControl(character) && character != '\t'
		})
	}
	if unsafe(query) || unsafe(company) {
		return DirectorySearch{}, ErrInvalidSearch
	}
	search := DirectorySearch{
		Name:      strings.Join(strings.Fields(query), " "),
		Company:   strings.Join(strings.Fields(company), " "),
		Alumni:    alumni == "1",
		HasResume: hasResume == "1",
		Page:      1,
	}
	if utf8.RuneCountInString(search.Name) > 100 || utf8.RuneCountInString(search.Company) > 160 ||
		(alumni != "" && alumni != "1") || (hasResume != "" && hasResume != "1") {
		return DirectorySearch{}, ErrInvalidSearch
	}
	if rawPage != "" {
		value, err := strconv.Atoi(rawPage)
		if err != nil || value < 1 || value > 10000 {
			return DirectorySearch{}, ErrInvalidSearch
		}
		search.Page = value
	}
	return search, nil
}

// ParseClassFilters validates the class filters and explicit orderings. An
// unrecognized sort keeps the default order, as it always has.
func (search *DirectorySearch) ParseClassFilters(students, graduationYear, sort string) error {
	if students != "" && students != "1" {
		return ErrInvalidSearch
	}
	search.Students = students == "1"
	if graduationYear != "" {
		year, err := strconv.Atoi(graduationYear)
		if err != nil || year < 1900 || year > 2100 {
			return ErrInvalidSearch
		}
		search.GraduationYear = year
	}
	switch sort {
	case "recent", "name", "class_asc", "class_desc":
		search.Sort = sort
	}
	return nil
}

// companyTextMatchSQL is used only within the profile-sharing check.
func companyTextMatchSQL(parameter string) string {
	return `strpos(csc.company_name_key(p.current_company), csc.company_name_key(` + parameter + `)) > 0
		or exists(select 1 from csc.company_names n where n.company_id = p.current_company_id
			and strpos(n.name_key, csc.company_name_key(` + parameter + `)) > 0)`
}

func (s Store) Directory(ctx context.Context, search DirectorySearch) (DirectoryPage, error) {
	result := DirectoryPage{Members: []DirectoryMember{}, Page: search.Page, PageSize: DirectoryPageSize}
	where := activeMemberSQL + ` and ` + completeMemberSQL + ` and
		($1 = '' or strpos(lower(concat_ws(' ', p.first_name, p.last_name)), lower($1)) > 0
		or strpos(lower(concat_ws(' ', p.preferred_name, p.last_name)), lower($1)) > 0
		or ($4 and (
			strpos(lower(array_to_string(p.majors, ' ')), lower($1)) > 0
			or (p.details_shared and (
				` + companyTextMatchSQL("$1") + `
				or strpos(lower(coalesce(p.job_title, '')), lower($1)) > 0
				or strpos(lower(coalesce(p.bio, '')), lower($1)) > 0
			))
		)))
		and (($2 = '' and $7 = '') or (p.details_shared and (
			p.current_company_id = nullif($7, '')::uuid
			or (($7 = '' or p.current_company_id is null) and (
				($2 <> '' and (` + companyTextMatchSQL("$2") + `))
				or exists(select 1 from csc.company_names n where n.company_id = nullif($7, '')::uuid
					and n.name_key = csc.company_name_key(p.current_company))
			))
		)))
		and ($8 = '' or ((` + sharedContactEmailSQL + ` or (p.details_shared and p.linkedin_username is not null))
			and exists(select 1 from csc.member_interviews i where i.auth_user_id = p.auth_user_id
				and i.company_id = nullif($8, '')::uuid)))
		and (not $3 or exists(select 1 from csc.user_roles r
			where r.auth_user_id = p.auth_user_id and r.role = 'alumni')
			and p.graduation_year <= extract(year from statement_timestamp() at time zone 'America/New_York')::integer)
		and (not $9 or p.graduation_year > extract(year from statement_timestamp() at time zone 'America/New_York')::integer
			or (p.graduation_year = extract(year from statement_timestamp() at time zone 'America/New_York')::integer
				and not exists(select 1 from csc.user_roles r
					where r.auth_user_id = p.auth_user_id and r.role = 'alumni')))
		and ($10 = 0 or p.graduation_year = $10)
		and (not $4 or (` + ResumeOpenSQL + ` and p.resume_asset_id is not null))
		and (not $5 or ($6 <> '' and exists(select 1 from csc.visible_resume_reviews rr2
			where rr2.candidate_user_id = p.auth_user_id and rr2.created_by = nullif($6, '')::uuid)))`
	args := []any{search.Name, search.Company, search.Alumni, search.HasResume, search.ReviewedByMe, search.ViewerID, search.CompanyID, search.InterviewCompanyID, search.Students, search.GraduationYear}
	// Members sort by these two keys, then by name.
	sortKey, sortActivity := `0`, `null::timestamptz`
	switch {
	case search.Sort == "name":
	case search.Sort == "class_asc":
		sortKey = `p.graduation_year`
	case search.Sort == "class_desc":
		sortKey = `-p.graduation_year`
	case search.HasResume:
		sortActivity = `stats.last_activity_at`
		if search.Sort != "recent" {
			sortKey = `case
				when stats.review_count > 0 then 2
				when exists(select 1 from csc.resume_review_archives a where a.candidate_user_id = p.auth_user_id)
					or exists(select 1 from csc.visible_resume_reviews r
						where r.candidate_user_id = p.auth_user_id and r.resume_asset_id <> p.resume_asset_id) then 1
				else 0
			end`
		}
	}
	// Every match is read to count and sort it, so that step computes only the
	// sort keys. Comment totals must expand each annotation document, so they
	// are left to the outer query, which sees a single page of members.
	rows, err := s.DB.Query(ctx, `with matches as materialized (
			select p.auth_user_id, count(*) over () as total, `+sortKey+` as sort_key, `+sortActivity+` as sort_activity,
				stats.review_count, stats.last_activity_at, lower(`+DisplayNameSQL+`) as name_key
			from csc.profiles p join auth.users u on u.id = p.auth_user_id
			left join lateral (
				select count(*)::integer as review_count,
					coalesce(max(rr.updated_at), (select pa.updated_at from csc.profile_assets pa where pa.id = p.resume_asset_id)) as last_activity_at
				from csc.visible_resume_reviews rr
				where rr.candidate_user_id = p.auth_user_id and rr.resume_asset_id = p.resume_asset_id
			) stats on $4
			where `+where+`
			order by sort_key, sort_activity desc nulls last, name_key, p.auth_user_id
			limit $11 offset $12
		)
		select m.total, p.auth_user_id::text, `+DisplayNameSQL+`,
		p.graduation_year, p.majors, p.details_shared and p.avatar_asset_id is not null,
		`+ResumeOpenSQL+` and p.resume_asset_id is not null,
		exists(select 1 from csc.user_roles r where r.auth_user_id = p.auth_user_id and r.role = 'alumni')
		and p.graduation_year <= extract(year from statement_timestamp() at time zone 'America/New_York')::integer,
		case when p.details_shared then coalesce(company.name, p.current_company) end,
		(select name from csc.companies where id = nullif($8, '')::uuid),
		case when p.details_shared then p.job_title end,
		case when $4 and p.details_shared then p.bio end,
		coalesce(m.review_count, 0),
		coalesce(feedback.comment_count, 0),
		coalesce(feedback.resolved_count, 0),
		coalesce(arch.archive_count, 0),
		($4 and $6 <> '' and exists(select 1 from csc.visible_resume_reviews rr2 where rr2.candidate_user_id = p.auth_user_id and rr2.created_by = nullif($6, '')::uuid)),
		m.last_activity_at
		from matches m join csc.profiles p on p.auth_user_id = m.auth_user_id
		left join csc.companies company on company.id = p.current_company_id
		left join lateral (
			select count(*)::integer as comment_count,
				(count(*) filter (where elem->>'resolved' = 'true'))::integer as resolved_count
			from csc.visible_resume_reviews rr
			cross join lateral jsonb_array_elements(case when jsonb_typeof(rr.annotations_json->'comments') = 'array'
				then rr.annotations_json->'comments' end) elem
			where rr.candidate_user_id = p.auth_user_id and rr.resume_asset_id = p.resume_asset_id
		) feedback on $4
		left join lateral (
			select (
				(select count(distinct a.archived_at) from csc.resume_review_archives a where a.candidate_user_id = p.auth_user_id)
				+ (select count(distinct r.resume_asset_id) from csc.visible_resume_reviews r
					where r.candidate_user_id = p.auth_user_id and r.resume_asset_id <> p.resume_asset_id)
			)::integer as archive_count
		) arch on $4
		order by m.sort_key, m.sort_activity desc nulls last, m.name_key, m.auth_user_id`,
		append(args, DirectoryPageSize, (search.Page-1)*DirectoryPageSize)...)
	if err != nil {
		return DirectoryPage{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var member DirectoryMember
		if err := rows.Scan(&result.Total, &member.ID, &member.Name, &member.GraduationYear,
			&member.Majors, &member.HasAvatar, &member.HasResume, &member.IsAlumni,
			&member.CurrentCompany, &member.InterviewedAt, &member.JobTitle, &member.Bio,
			&member.ReviewCount, &member.CommentCount, &member.ResolvedCount,
			&member.ArchiveCount, &member.ReviewedByMe, &member.LastActivityAt); err != nil {
			return DirectoryPage{}, err
		}
		result.Members = append(result.Members, member)
	}
	if err := rows.Err(); err != nil {
		return DirectoryPage{}, err
	}
	// A page past the end has no row to carry the total.
	if len(result.Members) == 0 && search.Page > 1 {
		if err := s.DB.QueryRow(ctx, `select count(*) from csc.profiles p join auth.users u
			on u.id = p.auth_user_id where `+where, args...).Scan(&result.Total); err != nil {
			return DirectoryPage{}, err
		}
	}
	return result, nil
}

// Staff may inspect an active but incomplete account from User Management.
func (s Store) PublicMember(ctx context.Context, memberID string, staff bool) (PublicMember, error) {
	var result PublicMember
	err := s.DB.QueryRow(ctx, `select p.auth_user_id::text, `+DisplayNameSQL+`,
		p.graduation_year, p.majors, p.details_shared and p.avatar_asset_id is not null,
		($2 or `+ResumeOpenSQL+`) and p.resume_asset_id is not null,
		exists(select 1 from csc.user_roles r where r.auth_user_id = p.auth_user_id and r.role = 'alumni')
		and p.graduation_year <= extract(year from statement_timestamp() at time zone 'America/New_York')::integer,
		case when p.details_shared then coalesce(company.name, p.current_company) end,
		case when p.details_shared then p.job_title end,
		case when p.details_shared then p.github_username end,
		case when p.details_shared then p.leetcode_username end,
		case when p.details_shared then p.linkedin_username end,
		case when p.details_shared then p.location end,
		case when p.details_shared then p.bio end,
		case when p.details_shared then p.personal_website end,
		case when `+sharedContactEmailSQL+` then p.contact_email end,
		p.details_shared and p.offers_coffee,
		p.details_shared and p.offers_mentorship,
		p.details_shared and p.offers_referrals,
		p.details_shared and p.offers_resume_review,
		p.points_leaderboard_shared and (`+completeMemberSQL+`),
		(`+completeMemberSQL+`),
		case when p.points_leaderboard_shared and (`+completeMemberSQL+`) then (
			select coalesce(sum(c.points_awarded), 0)::integer from csc.point_claims c
			where c.auth_user_id = p.auth_user_id and c.status = 'awarded') else 0 end,
		case when p.points_leaderboard_shared and (`+completeMemberSQL+`) then (
			select ranked.rank from (
				select scores.auth_user_id, rank() over (order by points desc)::integer as rank from (
					select c.auth_user_id, sum(c.points_awarded) as points
					from csc.point_claims c join csc.profiles p on p.auth_user_id = c.auth_user_id
					join auth.users u on u.id = c.auth_user_id
					where c.status = 'awarded' and c.awarded_at >= now() - interval '168 hours'
					and p.points_leaderboard_shared and `+activeMemberSQL+` and `+completeMemberSQL+`
					group by c.auth_user_id
				) scores
			) ranked where ranked.auth_user_id = $1::uuid) end
		from csc.profiles p join auth.users u on u.id = p.auth_user_id
		left join csc.companies company on company.id = p.current_company_id
		where p.auth_user_id = $1::uuid and `+activeMemberSQL+`
		and ($2 or (`+completeMemberSQL+`))`, memberID, staff).
		Scan(&result.ID, &result.Name, &result.GraduationYear, &result.Majors,
			&result.HasAvatar, &result.HasResume, &result.IsAlumni, &result.CurrentCompany, &result.JobTitle,
			&result.GitHubUsername, &result.LeetCodeUsername, &result.LinkedInUsername,
			&result.Location, &result.Bio, &result.PersonalWebsite, &result.ContactEmail,
			&result.OffersCoffee, &result.OffersMentorship, &result.OffersReferrals, &result.OffersResumeReview,
			&result.PointsLeaderboardShared, &result.Complete,
			&result.AllTimePoints, &result.Rank7Days)
	if errors.Is(err, pgx.ErrNoRows) {
		return PublicMember{}, ErrMemberNotFound
	}
	return result, err
}

func (s Store) MemberAvatar(ctx context.Context, memberID string, staff bool) (Asset, error) {
	var asset Asset
	err := s.DB.QueryRow(ctx, `select a.media_type, a.bytes, a.updated_at
		from csc.profiles p join auth.users u on u.id = p.auth_user_id
		join csc.profile_assets a on a.id = p.avatar_asset_id and a.auth_user_id = p.auth_user_id
		where p.auth_user_id = $1::uuid and `+activeMemberSQL+`
		and p.details_shared and ($2 or (`+completeMemberSQL+`))`, memberID, staff).
		Scan(&asset.MediaType, &asset.Bytes, &asset.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Asset{}, ErrMemberNotFound
	}
	return asset, err
}

// MemberResume returns the current PDF to its owner, staff, or eligible members
// when profile sharing is enabled. Review URLs have their own token-scoped route.
func (s Store) MemberResume(ctx context.Context, memberID, viewerID string, staff bool) (Asset, error) {
	var asset Asset
	err := s.DB.QueryRow(ctx, `select a.media_type, a.bytes, a.updated_at
		from csc.profiles p join auth.users u on u.id = p.auth_user_id
		join csc.profile_assets a on a.id = p.resume_asset_id and a.auth_user_id = p.auth_user_id
		where p.auth_user_id = $1::uuid and `+activeMemberSQL+`
		and (
			p.auth_user_id = $2::uuid
			or $3
			or p.details_shared
		)
		and ($3 or p.auth_user_id = $2::uuid or (`+completeMemberSQL+`))`, memberID, viewerID, staff).
		Scan(&asset.MediaType, &asset.Bytes, &asset.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Asset{}, ErrMemberNotFound
	}
	return asset, err
}
