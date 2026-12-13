package resumereview

import (
	"context"
	"encoding/json"

	"github.com/jackc/pgx/v5"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
)

func stampCommentAuthors(raw, previous json.RawMessage, actorID, actorName string) (json.RawMessage, error) {
	var state map[string]json.RawMessage
	if err := json.Unmarshal(raw, &state); err != nil {
		return nil, ErrInvalid
	}
	if len(state["comments"]) == 0 {
		return raw, nil
	}
	var comments []map[string]any
	if err := json.Unmarshal(state["comments"], &comments); err != nil {
		return nil, ErrInvalid
	}
	prior, err := quoteItems(previous)
	if err != nil {
		return nil, err
	}
	byID := make(map[string]map[string]any, len(prior["comments"]))
	for _, comment := range prior["comments"] {
		if id, ok := comment["id"].(string); ok && id != "" {
			byID[id] = comment
		}
	}
	seen := make(map[string]bool, len(comments))
	for _, comment := range comments {
		id, _ := comment["id"].(string)
		if id == "" || seen[id] {
			return nil, ErrInvalid
		}
		seen[id] = true
		delete(comment, "quoted")
		if existing := byID[id]; existing != nil {
			comment["authorId"] = existing["authorId"]
			comment["authorName"] = existing["authorName"]
		} else {
			comment["authorId"] = actorID
			comment["authorName"] = actorName
		}
	}
	state["comments"], err = json.Marshal(comments)
	if err != nil {
		return nil, err
	}
	return json.Marshal(state)
}

func loadReviewAuthorsTx(ctx context.Context, tx pgx.Tx, review *Review) error {
	authors := make(map[string]ReviewAuthor)
	addAuthor := func(id *string, name string) {
		if id != nil && *id != "" {
			authors[*id] = ReviewAuthor{ID: *id, Name: name}
		}
	}
	addCommentAuthors := func(raw json.RawMessage) error {
		items, err := quoteItems(raw)
		if err != nil {
			return err
		}
		for _, comment := range items["comments"] {
			id, _ := comment["authorId"].(string)
			name, _ := comment["authorName"].(string)
			if id != "reviewer" && id != "shared" && authors[id].Name == "" {
				addAuthor(&id, name)
			}
		}
		return nil
	}
	addAuthor(review.CreatedBy, review.CreatedByName)
	if err := addCommentAuthors(review.Annotations); err != nil {
		return err
	}
	for _, quote := range review.Quotes {
		addAuthor(quote.AuthorID, quote.AuthorName)
		if err := addCommentAuthors(quote.Annotations); err != nil {
			return err
		}
	}
	ids := make([]string, 0, len(authors))
	for id := range authors {
		ids = append(ids, id)
	}
	if len(ids) == 0 {
		return nil
	}
	rows, err := tx.Query(ctx, `select p.auth_user_id::text, `+profile.DisplayNameSQL+`, p.avatar_asset_id is not null
		from csc.profiles p join auth.users u on u.id = p.auth_user_id
		where p.auth_user_id::text = any($1::text[]) and p.details_shared
		  and p.account_status = 'active' and u.deleted_at is null and not u.is_anonymous
		  and (u.banned_until is null or u.banned_until <= now())`, ids)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var author ReviewAuthor
		if err := rows.Scan(&author.ID, &author.Name, &author.HasAvatar); err != nil {
			return err
		}
		authors[author.ID] = author
	}
	review.Authors = authors
	return rows.Err()
}
