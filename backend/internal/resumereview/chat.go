package resumereview

import (
	"context"
	"errors"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
)

var (
	ErrRateLimited    = errors.New("resume review chat rate limit exceeded")
	ErrMessageTooLong = errors.New("chat message exceeds maximum length")
)

const (
	MaxChatMessageLength   = 2000
	MaxChatExcerptLength   = 160
	MaxChatMessagesPerLoad = 200
	DefaultChatRateLimit   = 20
	DefaultChatRateWindow  = time.Minute
	DefaultChatEmailDelay  = 24 * time.Hour
)

var uuidPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

type ChatMessage struct {
	ID              string    `json:"id"`
	CandidateUserID string    `json:"candidateUserId"`
	AuthorID        string    `json:"authorId"`
	AuthorName      string    `json:"authorName"`
	AuthorHasAvatar bool      `json:"authorHasAvatar"`
	Body            string    `json:"body"`
	ClientMessageID *string   `json:"clientMessageId,omitempty"`
	CommentID       *string   `json:"commentId,omitempty"`
	CommentReviewID *string   `json:"commentReviewId,omitempty"`
	CommentExcerpt  string    `json:"commentExcerpt,omitempty"`
	CreatedAt       time.Time `json:"createdAt"`
}

type ChatThread struct {
	CandidateUserID  string        `json:"candidateUserId"`
	Messages         []ChatMessage `json:"messages"`
	MaxMessageLength int           `json:"maxMessageLength"`
}

type CreateChatMessageInput struct {
	Body            string  `json:"body"`
	ClientMessageID string  `json:"clientMessageId,omitempty"`
	CommentID       *string `json:"commentId,omitempty"`
	CommentReviewID *string `json:"commentReviewId,omitempty"`
	CommentExcerpt  string  `json:"commentExcerpt,omitempty"`
}

// ValidateChatMessageInput normalizes and checks a new chat message payload.
func ValidateChatMessageInput(input CreateChatMessageInput) (CreateChatMessageInput, error) {
	// Postgres text cannot store NUL, so it must fail validation, not the insert.
	if strings.ContainsRune(input.Body, 0) || strings.ContainsRune(input.CommentExcerpt, 0) ||
		(input.CommentID != nil && strings.ContainsRune(*input.CommentID, 0)) {
		return CreateChatMessageInput{}, ErrInvalid
	}
	body := strings.TrimSpace(input.Body)
	if body == "" || !utf8.ValidString(body) {
		return CreateChatMessageInput{}, ErrInvalid
	}
	if utf8.RuneCountInString(body) > MaxChatMessageLength {
		return CreateChatMessageInput{}, ErrMessageTooLong
	}

	clientID := strings.TrimSpace(input.ClientMessageID)
	if clientID != "" && !uuidPattern.MatchString(clientID) {
		return CreateChatMessageInput{}, ErrInvalid
	}

	var commentID *string
	if input.CommentID != nil {
		cid := strings.TrimSpace(*input.CommentID)
		if cid != "" {
			if !utf8.ValidString(cid) || utf8.RuneCountInString(cid) > MaxCommentIDLength {
				return CreateChatMessageInput{}, ErrInvalid
			}
			commentID = &cid
		}
	}

	var commentReviewID *string
	if input.CommentReviewID != nil {
		rid := strings.TrimSpace(*input.CommentReviewID)
		if rid != "" {
			if !uuidPattern.MatchString(rid) {
				return CreateChatMessageInput{}, ErrInvalid
			}
			commentReviewID = &rid
		}
	}

	excerpt := strings.TrimSpace(input.CommentExcerpt)
	if !utf8.ValidString(excerpt) {
		return CreateChatMessageInput{}, ErrInvalid
	}
	if utf8.RuneCountInString(excerpt) > MaxChatExcerptLength {
		runes := []rune(excerpt)
		excerpt = string(runes[:MaxChatExcerptLength])
	}
	if commentID == nil {
		commentReviewID = nil
		excerpt = ""
	}

	return CreateChatMessageInput{
		Body:            body,
		ClientMessageID: clientID,
		CommentID:       commentID,
		CommentReviewID: commentReviewID,
		CommentExcerpt:  excerpt,
	}, nil
}

func (s Store) ListChatMessages(ctx context.Context, candidateID, viewerID string, isStaff bool) (ChatThread, error) {
	if err := s.canAccessCandidate(ctx, candidateID, viewerID, isStaff); err != nil {
		return ChatThread{}, err
	}

	rows, err := s.DB.Query(ctx, `select
			m.id::text,
			m.candidate_user_id::text,
			m.author_user_id::text,
			coalesce(nullif(trim(`+profile.DisplayNameSQL+`), ''), m.author_name, 'Member'),
			coalesce(p.details_shared and p.avatar_asset_id is not null, false),
			m.body,
			m.client_message_id::text,
			m.comment_id,
			m.comment_review_id::text,
			m.comment_excerpt,
			m.created_at
		from (
			select *
			from csc.resume_review_chat_messages
			where candidate_user_id = $1::uuid
			order by created_at desc, id desc
			limit $2
		) m
		left join csc.profiles p on p.auth_user_id = m.author_user_id
		order by m.created_at asc, m.id asc`, candidateID, MaxChatMessagesPerLoad)
	if err != nil {
		return ChatThread{}, err
	}
	defer rows.Close()

	messages := []ChatMessage{}
	for rows.Next() {
		var msg ChatMessage
		if err := rows.Scan(
			&msg.ID,
			&msg.CandidateUserID,
			&msg.AuthorID,
			&msg.AuthorName,
			&msg.AuthorHasAvatar,
			&msg.Body,
			&msg.ClientMessageID,
			&msg.CommentID,
			&msg.CommentReviewID,
			&msg.CommentExcerpt,
			&msg.CreatedAt,
		); err != nil {
			return ChatThread{}, err
		}
		messages = append(messages, msg)
	}
	if err := rows.Err(); err != nil {
		return ChatThread{}, err
	}

	return ChatThread{
		CandidateUserID:  candidateID,
		Messages:         messages,
		MaxMessageLength: MaxChatMessageLength,
	}, nil
}

func (s Store) CreateChatMessage(ctx context.Context, candidateID, actorID, actorName string, isStaff bool, input CreateChatMessageInput) (ChatMessage, bool, error) {
	if actorID == "" {
		return ChatMessage{}, false, ErrForbidden
	}
	cleaned, err := ValidateChatMessageInput(input)
	if err != nil {
		return ChatMessage{}, false, err
	}
	if err := s.canAccessCandidate(ctx, candidateID, actorID, isStaff); err != nil {
		return ChatMessage{}, false, err
	}

	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return ChatMessage{}, false, err
	}
	defer tx.Rollback(ctx)

	if cleaned.ClientMessageID != "" {
		existing, found, err := findChatMessageByClientIDTx(ctx, tx, candidateID, actorID, cleaned.ClientMessageID)
		if err != nil {
			return ChatMessage{}, false, err
		}
		if found {
			return existing, false, nil
		}
	}

	// Serialize one author's sends so concurrent requests cannot each pass the
	// count below and exceed the limit together.
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended('resume_review_chat:' || $1, 0))`, actorID); err != nil {
		return ChatMessage{}, false, err
	}

	var recentCount int
	if err := tx.QueryRow(ctx, `select count(*)
		from csc.resume_review_chat_messages
		where author_user_id = $1::uuid
		  and created_at > now() - ($2::bigint * interval '1 millisecond')`,
		actorID, DefaultChatRateWindow.Milliseconds()).Scan(&recentCount); err != nil {
		return ChatMessage{}, false, err
	}
	if recentCount >= DefaultChatRateLimit {
		return ChatMessage{}, false, ErrRateLimited
	}

	var clientIDParam any
	if cleaned.ClientMessageID != "" {
		clientIDParam = cleaned.ClientMessageID
	}

	var reviewIDParam any
	if cleaned.CommentReviewID != nil {
		var exists bool
		if err := tx.QueryRow(ctx, `select exists(
			select 1 from csc.resume_reviews
			where id = $1::uuid and candidate_user_id = $2::uuid
		)`, *cleaned.CommentReviewID, candidateID).Scan(&exists); err != nil {
			return ChatMessage{}, false, err
		}
		if exists {
			reviewIDParam = *cleaned.CommentReviewID
		}
	}

	var msg ChatMessage
	err = tx.QueryRow(ctx, `insert into csc.resume_review_chat_messages (
			candidate_user_id,
			author_user_id,
			author_name,
			body,
			client_message_id,
			comment_id,
			comment_review_id,
			comment_excerpt
		)
		values ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6, $7::uuid, $8)
		on conflict (candidate_user_id, author_user_id, client_message_id)
		where client_message_id is not null
		do nothing
		returning id::text, candidate_user_id::text, author_user_id::text, author_name,
			body, client_message_id::text, comment_id, comment_review_id::text, comment_excerpt, created_at`,
		candidateID, actorID, actorName, cleaned.Body, clientIDParam, cleaned.CommentID, reviewIDParam, cleaned.CommentExcerpt,
	).Scan(
		&msg.ID,
		&msg.CandidateUserID,
		&msg.AuthorID,
		&msg.AuthorName,
		&msg.Body,
		&msg.ClientMessageID,
		&msg.CommentID,
		&msg.CommentReviewID,
		&msg.CommentExcerpt,
		&msg.CreatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) && cleaned.ClientMessageID != "" {
		existing, found, findErr := findChatMessageByClientIDTx(ctx, tx, candidateID, actorID, cleaned.ClientMessageID)
		if findErr != nil {
			return ChatMessage{}, false, findErr
		}
		if found {
			return existing, false, nil
		}
	}
	if err != nil {
		return ChatMessage{}, false, err
	}

	_ = tx.QueryRow(ctx, `select details_shared and avatar_asset_id is not null from csc.profiles where auth_user_id = $1::uuid`, actorID).Scan(&msg.AuthorHasAvatar)

	if actorID == candidateID {
		if _, err := tx.Exec(ctx, `insert into csc.resume_review_chat_reads (candidate_user_id, reader_user_id, last_read_at)
			values ($1::uuid, $2::uuid, $3)
			on conflict (candidate_user_id, reader_user_id)
			do update set last_read_at = greatest(csc.resume_review_chat_reads.last_read_at, excluded.last_read_at)`,
			candidateID, actorID, msg.CreatedAt); err != nil {
			return ChatMessage{}, false, err
		}
		if _, err := tx.Exec(ctx, `update csc.resume_review_chat_email_notifications
			set status = 'cancelled'
			where candidate_user_id = $1::uuid and status = 'pending'`, candidateID); err != nil {
			return ChatMessage{}, false, err
		}
	} else {
		sendAfter := msg.CreatedAt.Add(DefaultChatEmailDelay)
		if _, err := tx.Exec(ctx, `insert into csc.resume_review_chat_email_notifications (
				candidate_user_id, first_message_at, send_after, next_attempt_at
			)
			values ($1::uuid, $2, $3, $3)
			on conflict (candidate_user_id)
			where status in ('pending', 'sending')
			do nothing`,
			candidateID, msg.CreatedAt, sendAfter); err != nil {
			return ChatMessage{}, false, err
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return ChatMessage{}, false, err
	}
	return msg, true, nil
}

func findChatMessageByClientIDTx(ctx context.Context, tx pgx.Tx, candidateID, actorID, clientMessageID string) (ChatMessage, bool, error) {
	var msg ChatMessage
	err := tx.QueryRow(ctx, `select
			m.id::text,
			m.candidate_user_id::text,
			m.author_user_id::text,
			coalesce(nullif(trim(`+profile.DisplayNameSQL+`), ''), m.author_name, 'Member'),
			coalesce(p.details_shared and p.avatar_asset_id is not null, false),
			m.body,
			m.client_message_id::text,
			m.comment_id,
			m.comment_review_id::text,
			m.comment_excerpt,
			m.created_at
		from csc.resume_review_chat_messages m
		left join csc.profiles p on p.auth_user_id = m.author_user_id
		where m.candidate_user_id = $1::uuid
		  and m.author_user_id = $2::uuid
		  and m.client_message_id = $3::uuid`,
		candidateID, actorID, clientMessageID,
	).Scan(
		&msg.ID,
		&msg.CandidateUserID,
		&msg.AuthorID,
		&msg.AuthorName,
		&msg.AuthorHasAvatar,
		&msg.Body,
		&msg.ClientMessageID,
		&msg.CommentID,
		&msg.CommentReviewID,
		&msg.CommentExcerpt,
		&msg.CreatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return ChatMessage{}, false, nil
	}
	if err != nil {
		return ChatMessage{}, false, err
	}
	return msg, true, nil
}

func (s Store) MarkChatRead(ctx context.Context, candidateID, readerID string, isStaff bool) error {
	if err := s.canAccessCandidate(ctx, candidateID, readerID, isStaff); err != nil {
		return err
	}
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `insert into csc.resume_review_chat_reads (candidate_user_id, reader_user_id, last_read_at)
		values ($1::uuid, $2::uuid, now())
		on conflict (candidate_user_id, reader_user_id)
		do update set last_read_at = now()`, candidateID, readerID); err != nil {
		return err
	}
	if readerID == candidateID {
		if _, err := tx.Exec(ctx, `update csc.resume_review_chat_email_notifications
			set status = 'cancelled'
			where candidate_user_id = $1::uuid and status = 'pending'`, candidateID); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

func (s Store) DeleteChatMessage(ctx context.Context, candidateID, messageID, actorID string, isStaff bool) error {
	if actorID == "" {
		return ErrForbidden
	}
	if err := s.canAccessCandidate(ctx, candidateID, actorID, isStaff); err != nil {
		return err
	}
	var authorID string
	err := s.DB.QueryRow(ctx, `select author_user_id::text
		from csc.resume_review_chat_messages
		where id = $1::uuid and candidate_user_id = $2::uuid`, messageID, candidateID).Scan(&authorID)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if authorID != actorID && !isStaff {
		return ErrForbidden
	}
	tag, err := s.DB.Exec(ctx, `delete from csc.resume_review_chat_messages
		where id = $1::uuid and candidate_user_id = $2::uuid`, messageID, candidateID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}
