package resumereview

import (
	"context"
	"encoding/json"
	"slices"

	"github.com/jackc/pgx/v5"
)

func loadQuotesTx(ctx context.Context, tx pgx.Tx, review *Review, forShared bool) error {
	if err := tx.QueryRow(ctx, `select omitted_quote_ids from csc.resume_reviews
		where id = $1::uuid`, review.ID).Scan(&review.OmittedQuoteIDs); err != nil {
		return err
	}
	rows, err := tx.Query(ctx, `select q.source_review_id::text, r.created_by::text,
		r.created_by_name, q.annotations_json, q.excluded_ids
		from csc.resume_review_quotes q join csc.resume_reviews r on r.id = q.source_review_id
		where q.review_id = $1::uuid order by r.created_at, r.id`, review.ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	review.Quotes = []ReviewQuote{}
	for rows.Next() {
		var quote ReviewQuote
		var excluded []string
		if err := rows.Scan(&quote.SourceReviewID, &quote.AuthorID, &quote.AuthorName, &quote.Annotations, &excluded); err != nil {
			return err
		}
		if forShared {
			excluded = append(excluded, review.OmittedQuoteIDs...)
		}
		if len(excluded) > 0 {
			state, err := quoteItems(quote.Annotations)
			if err != nil {
				return err
			}
			for key, items := range state {
				state[key] = slices.DeleteFunc(items, func(item map[string]any) bool {
					id, _ := item["id"].(string)
					return slices.Contains(excluded, id)
				})
			}
			quote.Annotations, err = json.Marshal(state)
			if err != nil {
				return err
			}
		}
		review.Quotes = append(review.Quotes, quote)
	}
	return rows.Err()
}

var quoteFields = []string{"comments", "strokes", "scanPins", "scanFlags"}

func quoteItems(raw json.RawMessage) (map[string][]map[string]any, error) {
	var annotations map[string]json.RawMessage
	if err := json.Unmarshal(raw, &annotations); err != nil {
		return nil, err
	}
	result := make(map[string][]map[string]any, len(quoteFields))
	for _, field := range quoteFields {
		var items []map[string]any
		if rawItems := annotations[field]; len(rawItems) > 0 {
			// Legacy annotations may have malformed or missing optional lists.
			_ = json.Unmarshal(rawItems, &items)
		}
		result[field] = items
	}
	return result, nil
}

func includesQuotedItems(annotations json.RawMessage, quotes []ReviewQuote) (bool, error) {
	items, err := quoteItems(annotations)
	if err != nil {
		return false, err
	}
	for _, quote := range quotes {
		quoted, err := quoteItems(quote.Annotations)
		if err != nil {
			return false, err
		}
		for _, field := range quoteFields {
			ids := make(map[string]bool, len(quoted[field]))
			for _, item := range quoted[field] {
				if id, ok := item["id"].(string); ok && id != "" {
					ids[id] = true
				}
			}
			for _, item := range items[field] {
				if id, ok := item["id"].(string); ok && ids[id] {
					return true, nil
				}
			}
		}
	}
	return false, nil
}
