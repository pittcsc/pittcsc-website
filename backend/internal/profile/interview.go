package profile

import (
	"context"
)

func (s Store) Interviews(ctx context.Context, userID string) ([]Company, error) {
	rows, err := s.DB.Query(ctx, `
		select c.id::text, c.name, c.logo_key from csc.member_interviews i
		join csc.companies c on c.id = i.company_id
		where i.auth_user_id = $1::uuid order by lower(c.name), c.id`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	companies := []Company{}
	for rows.Next() {
		var company Company
		if err := rows.Scan(&company.ID, &company.Name, &company.Logo); err != nil {
			return nil, err
		}
		companies = append(companies, company)
	}
	return companies, rows.Err()
}

func (s Store) AddInterview(ctx context.Context, userID string, id, name *string) (Company, error) {
	if (id == nil) == (name == nil) || (id != nil && !ValidCompanyID(*id)) {
		return Company{}, ErrInvalidCompany
	}
	if name != nil {
		normalized, err := validateCompanyName(name)
		if err != nil {
			return Company{}, err
		}
		name = &normalized
	}
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return Company{}, err
	}
	defer tx.Rollback(ctx)
	company, err := resolveCompany(ctx, tx, id, name, name != nil)
	if err != nil {
		return Company{}, err
	}
	var active, complete bool
	err = tx.QueryRow(ctx, `
		select p.account_status = 'active', (`+completeMemberSQL+`)
		from csc.profiles p where p.auth_user_id = $1::uuid for update`, userID).
		Scan(&active, &complete)
	if err != nil {
		return Company{}, err
	}
	if !active {
		return Company{}, ErrSuspended
	}
	if !complete {
		return Company{}, ErrIncomplete
	}
	_, err = tx.Exec(ctx, `insert into csc.member_interviews (auth_user_id, company_id)
		values ($1::uuid, $2::uuid) on conflict do nothing`, userID, company.ID)
	if err != nil {
		return Company{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Company{}, err
	}
	return *company, nil
}

func (s Store) RemoveInterview(ctx context.Context, userID, companyID string) error {
	if !ValidCompanyID(companyID) {
		return ErrInvalidCompany
	}
	_, err := s.DB.Exec(ctx, `delete from csc.member_interviews where auth_user_id = $1::uuid and company_id = $2::uuid`,
		userID, companyID)
	return err
}
