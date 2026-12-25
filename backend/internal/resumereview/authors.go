package resumereview

import (
	"context"
	"encoding/json"
	"maps"
	"slices"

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

type reviewAuthors map[string]ReviewAuthor

func (authors reviewAuthors) add(id *string, name string, annotations json.RawMessage) error {
	if id != nil && *id != "" {
		authors[*id] = ReviewAuthor{ID: *id, Name: name}
	}
	items, err := quoteItems(annotations)
	if err != nil {
		return err
	}
	for _, comment := range items["comments"] {
		id, _ := comment["authorId"].(string)
		name, _ := comment["authorName"].(string)
		if id != "" && id != "reviewer" && id != "shared" && authors[id].Name == "" {
			authors[id] = ReviewAuthor{ID: id, Name: name}
		}
	}
	return nil
}

func queueAuthors(batch *pgx.Batch, found *[]ReviewAuthor, ids []string) {
	queueRows(batch, found, func(rows pgx.Rows, author *ReviewAuthor) error {
		return rows.Scan(&author.ID, &author.Name, &author.HasAvatar)
	}, `select p.auth_user_id::text, `+profile.DisplayNameSQL+`, p.avatar_asset_id is not null
		from csc.profiles p join auth.users u on u.id = p.auth_user_id
		where p.auth_user_id::text = any($1::text[]) and p.details_shared
		  and p.account_status = 'active' and u.deleted_at is null and not u.is_anonymous
		  and (u.banned_until is null or u.banned_until <= now())`, ids)
}

// loadWithAuthors sends the batch with a lookup of the authors named by the
// review itself. Only quotes that name other people need a second lookup.
func loadWithAuthors(ctx context.Context, db database, batch *pgx.Batch, review *Review) error {
	authors := reviewAuthors{}
	if err := authors.add(review.CreatedBy, review.CreatedByName, review.Annotations); err != nil {
		return err
	}
	var current, quoted []ReviewAuthor
	known := slices.Collect(maps.Keys(authors))
	if len(known) > 0 {
		queueAuthors(batch, &current, known)
	}
	if err := db.SendBatch(ctx, batch).Close(); err != nil {
		return err
	}
	for _, quote := range review.Quotes {
		if err := authors.add(quote.AuthorID, quote.AuthorName, quote.Annotations); err != nil {
			return err
		}
	}
	if len(authors) == 0 {
		return nil
	}
	if len(authors) > len(known) {
		var missing []string
		for id := range authors {
			if !slices.Contains(known, id) {
				missing = append(missing, id)
			}
		}
		var extra pgx.Batch
		queueAuthors(&extra, &quoted, missing)
		if err := db.SendBatch(ctx, &extra).Close(); err != nil {
			return err
		}
	}
	for _, author := range slices.Concat(current, quoted) {
		authors[author.ID] = author
	}
	review.Authors = authors
	return nil
}
