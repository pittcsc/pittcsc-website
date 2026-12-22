package profile

import (
	"context"
	"errors"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

var (
	ErrInvalidCompany  = errors.New("invalid company")
	ErrCompanyNotFound = errors.New("company not found")
	companyIDPattern   = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
)

type Company struct {
	ID   string  `json:"id"`
	Name string  `json:"name"`
	Logo *string `json:"logo"`
}

type CompanySearch struct {
	Companies  []Company `json:"companies"`
	ExactMatch bool      `json:"exactMatch"`
}

func ValidCompanyID(id string) bool { return companyIDPattern.MatchString(id) }

func companyText(value string) (string, error) {
	if !utf8.ValidString(value) || strings.ContainsFunc(value, unicode.IsControl) {
		return "", ErrInvalidCompany
	}
	value = strings.Join(strings.Fields(value), " ")
	if utf8.RuneCountInString(value) > 160 {
		return "", ErrInvalidCompany
	}
	return value, nil
}

func (s Store) SearchCompanies(ctx context.Context, query string) (CompanySearch, error) {
	result := CompanySearch{Companies: []Company{}}
	query, err := companyText(query)
	if err != nil || query == "" {
		return result, err
	}
	rows, err := s.DB.Query(ctx, `
		with search as (select csc.company_name_key($1) as key),
		matches as (
			select n.company_id, bool_or(n.name_key = s.key) as exact,
				bool_or(starts_with(n.name_key, s.key)) as prefix,
				bool_or(strpos(n.name_key, s.key) > 0) as contains,
				max(extensions.similarity(n.name_key, s.key)) as similarity
			from csc.company_names n cross join search s
			where strpos(n.name_key, s.key) > 0
				or (char_length(s.key) >= 3 and extensions.similarity(n.name_key, s.key) >= 0.36)
			group by n.company_id
		)
		select c.id::text, c.name, c.logo_key, m.exact
		from matches m join csc.companies c on c.id = m.company_id
		order by m.exact desc, m.prefix desc, m.contains desc, m.similarity desc, lower(c.name), c.id
		limit 8`, query)
	if err != nil {
		return result, err
	}
	defer rows.Close()
	for rows.Next() {
		var company Company
		var exact bool
		if err := rows.Scan(&company.ID, &company.Name, &company.Logo, &exact); err != nil {
			return result, err
		}
		result.ExactMatch = result.ExactMatch || exact
		result.Companies = append(result.Companies, company)
	}
	return result, rows.Err()
}

// resolveCompany runs in the same transaction as the relationship write. An
// exact alias always reuses its company, including when two members add it.
func resolveCompany(ctx context.Context, tx pgx.Tx, id, name *string, create bool) (*Company, error) {
	var company Company
	if id != nil {
		err := tx.QueryRow(ctx, `select id::text, name, logo_key from csc.companies where id = $1::uuid`, *id).
			Scan(&company.ID, &company.Name, &company.Logo)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrCompanyNotFound
		}
		return &company, err
	}
	if name == nil {
		return nil, nil
	}
	if create {
		// The key is normalized in Postgres for both legacy lookups and writes.
		if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended(csc.company_name_key($1), 0))`, *name); err != nil {
			return nil, err
		}
	}
	err := tx.QueryRow(ctx, `
		select c.id::text, c.name, c.logo_key from csc.company_names n
		join csc.companies c on c.id = n.company_id
		where n.name_key = csc.company_name_key($1)`, *name).
		Scan(&company.ID, &company.Name, &company.Logo)
	if !errors.Is(err, pgx.ErrNoRows) {
		return &company, err
	}
	if !create {
		return nil, nil
	}
	err = tx.QueryRow(ctx, `insert into csc.companies (name) values ($1) returning id::text, name`, *name).
		Scan(&company.ID, &company.Name)
	if err != nil {
		return nil, err
	}
	_, err = tx.Exec(ctx, `insert into csc.company_names (name_key, company_id)
		values (csc.company_name_key($1), $2::uuid)`, company.Name, company.ID)
	return &company, err
}

func validateCompanyName(value *string) (string, error) {
	if value == nil {
		return "", ErrInvalidCompany
	}
	name, err := companyText(*value)
	if err != nil || !strings.ContainsFunc(name, func(r rune) bool { return unicode.IsLetter(r) || unicode.IsNumber(r) }) {
		return "", ErrInvalidCompany
	}
	return name, nil
}
