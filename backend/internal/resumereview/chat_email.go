package resumereview

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/smtp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// MailSender delivers an email message without exposing credentials to callers.
type MailSender interface {
	Send(ctx context.Context, to, subject, body string) error
}

// SMTPMailer sends plain-text emails over SMTP (including local Mailpit).
type SMTPMailer struct {
	Host     string
	Port     string
	Username string
	Password string
	From     string
}

// smtpTimeout bounds one delivery. Without it a stalled server would block the
// single worker goroutine and stop every later notification.
const smtpTimeout = 30 * time.Second

func (m SMTPMailer) Send(ctx context.Context, to, subject, body string) error {
	if strings.TrimSpace(m.Host) == "" {
		return errors.New("smtp host is not configured")
	}
	port := strings.TrimSpace(m.Port)
	if port == "" {
		port = "587"
	}
	from := strings.TrimSpace(m.From)
	if from == "" {
		from = "noreply@pittcsc.org"
	}
	// Strip CR/LF to prevent SMTP header injection.
	cleanTo := strings.NewReplacer("\r", "", "\n", "").Replace(strings.TrimSpace(to))
	cleanSubject := strings.NewReplacer("\r", "", "\n", "").Replace(strings.TrimSpace(subject))
	if cleanTo == "" {
		return errors.New("recipient email is empty")
	}
	msg := fmt.Sprintf("From: PittCSC <%s>\r\nTo: %s\r\nSubject: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n%s\r\n",
		from, cleanTo, cleanSubject, body)

	host := strings.TrimSpace(m.Host)
	ctx, cancel := context.WithTimeout(ctx, smtpTimeout)
	defer cancel()
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", net.JoinHostPort(host, port))
	if err != nil {
		return err
	}
	defer conn.Close()
	deadline, _ := ctx.Deadline()
	if err := conn.SetDeadline(deadline); err != nil {
		return err
	}
	client, err := smtp.NewClient(conn, host)
	if err != nil {
		return err
	}
	defer client.Close()
	if ok, _ := client.Extension("STARTTLS"); ok {
		if err := client.StartTLS(&tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}); err != nil {
			return err
		}
	}
	if m.Username != "" {
		// PlainAuth itself refuses to send the password over an unencrypted
		// connection to a host other than localhost.
		if err := client.Auth(smtp.PlainAuth("", m.Username, m.Password, host)); err != nil {
			return err
		}
	}
	if err := client.Mail(from); err != nil {
		return err
	}
	if err := client.Rcpt(cleanTo); err != nil {
		return err
	}
	writer, err := client.Data()
	if err != nil {
		return err
	}
	if _, err := writer.Write([]byte(msg)); err != nil {
		return err
	}
	if err := writer.Close(); err != nil {
		return err
	}
	return client.Quit()
}

// FormatUnreadChatEmail builds the subject and plain-text body for a delayed
// unread chat notification. It never includes message text or resume content.
func FormatUnreadChatEmail(unreadCount int, frontendOrigin string) (string, string) {
	origin := strings.TrimRight(strings.TrimSpace(frontendOrigin), "/")
	if origin == "" {
		origin = "https://pittcsc.org"
	}
	reviewURL := origin + "/dashboard/resume-reviews"
	noun := "messages"
	if unreadCount == 1 {
		noun = "message"
	}
	subject := fmt.Sprintf("You have %d unread resume review %s on PittCSC", unreadCount, noun)
	body := fmt.Sprintf(
		"Hi,\n\nYou have %d unread chat %s waiting on your resume review workspace.\n\nSign in to read and reply:\n%s\n\n— Pitt Computer Science Club",
		unreadCount, noun, reviewURL,
	)
	return subject, body
}

// ChatEmailWorker polls due unread chat notifications and emails resume owners.
type ChatEmailWorker struct {
	DB             *pgxpool.Pool
	Mailer         MailSender
	FrontendOrigin string
	PollInterval   time.Duration
	MaxAttempts    int
}

const (
	defaultEmailPollInterval = 1 * time.Minute
	defaultMaxEmailAttempts  = 8
	staleSendingLockAge      = 10 * time.Minute
)

// Run loops until ctx is cancelled, processing due chat email notifications.
func (w ChatEmailWorker) Run(ctx context.Context) {
	if w.DB == nil || w.Mailer == nil {
		return
	}
	interval := w.PollInterval
	if interval <= 0 {
		interval = defaultEmailPollInterval
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		if _, err := w.ProcessDue(ctx, 10); err != nil && !errors.Is(err, context.Canceled) {
			slog.Warn("resume review chat email worker pass failed", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

type claimedChatNotification struct {
	id             string
	candidateID    string
	firstMessageAt time.Time
	attemptCount   int
}

// ProcessDue claims and processes up to limit due unread chat notifications.
// Returns the number of emails actually sent.
func (w ChatEmailWorker) ProcessDue(ctx context.Context, limit int) (int, error) {
	if w.DB == nil || w.Mailer == nil {
		return 0, nil
	}
	if limit <= 0 {
		limit = 10
	}
	maxAttempts := w.MaxAttempts
	if maxAttempts <= 0 {
		maxAttempts = defaultMaxEmailAttempts
	}

	sentCount := 0
	for i := 0; i < limit; i++ {
		claimed, ok, err := w.claimOne(ctx)
		if err != nil {
			return sentCount, err
		}
		if !ok {
			break
		}
		sent, err := w.deliverClaimed(ctx, claimed, maxAttempts)
		if err != nil {
			return sentCount, err
		}
		if sent {
			sentCount++
		}
	}
	return sentCount, nil
}

func (w ChatEmailWorker) claimOne(ctx context.Context) (claimedChatNotification, bool, error) {
	tx, err := w.DB.Begin(ctx)
	if err != nil {
		return claimedChatNotification{}, false, err
	}
	defer tx.Rollback(ctx)

	var item claimedChatNotification
	err = tx.QueryRow(ctx, `with due as (
			select id
			from csc.resume_review_chat_email_notifications
			where (status = 'pending' and next_attempt_at <= now())
			   or (status = 'sending' and locked_at <= now() - ($1::bigint * interval '1 millisecond'))
			order by next_attempt_at asc, id asc
			for update skip locked
			limit 1
		)
		update csc.resume_review_chat_email_notifications n
		set status = 'sending', locked_at = now()
		from due
		where n.id = due.id
		returning n.id::text, n.candidate_user_id::text, n.first_message_at, n.attempt_count`,
		staleSendingLockAge.Milliseconds(),
	).Scan(&item.id, &item.candidateID, &item.firstMessageAt, &item.attemptCount)
	if errors.Is(err, pgx.ErrNoRows) {
		return claimedChatNotification{}, false, nil
	}
	if err != nil {
		return claimedChatNotification{}, false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return claimedChatNotification{}, false, err
	}
	return item, true, nil
}

func (w ChatEmailWorker) deliverClaimed(ctx context.Context, item claimedChatNotification, maxAttempts int) (bool, error) {
	var recipientEmail string
	var unreadCount int
	err := w.DB.QueryRow(ctx, `select
			coalesce(u.email, ''),
			(
				select count(*)
				from csc.resume_review_chat_messages m
				where m.candidate_user_id = p.auth_user_id
				  and m.author_user_id <> p.auth_user_id
				  and m.created_at >= $2
				  and m.created_at > coalesce(
					(select r.last_read_at from csc.resume_review_chat_reads r
					 where r.candidate_user_id = p.auth_user_id and r.reader_user_id = p.auth_user_id),
					'-infinity'::timestamptz
				  )
			)
		from csc.profiles p
		join auth.users u on u.id = p.auth_user_id
		where p.auth_user_id = $1::uuid
		  and p.account_status = 'active'
		  and u.deleted_at is null
		  and not u.is_anonymous
		  and (u.banned_until is null or u.banned_until <= now())`,
		item.candidateID, item.firstMessageAt,
	).Scan(&recipientEmail, &unreadCount)
	// A failed lookup says nothing about unread messages, so it must retry.
	// Only a successful lookup with nothing to send may cancel.
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return false, w.markRetry(ctx, item, maxAttempts, "lookup failed")
	}
	if err != nil || unreadCount == 0 || strings.TrimSpace(recipientEmail) == "" {
		_, cancelErr := w.DB.Exec(ctx, `update csc.resume_review_chat_email_notifications
			set status = 'cancelled', locked_at = null
			where id = $1::uuid`, item.id)
		return false, cancelErr
	}

	subject, body := FormatUnreadChatEmail(unreadCount, w.FrontendOrigin)
	if sendErr := w.Mailer.Send(ctx, recipientEmail, subject, body); sendErr != nil {
		// Never store recipient email or message content in last_error or logs.
		slog.Warn("resume review chat email send failed; scheduling retry", "notificationId", item.id, "attempt", item.attemptCount+1)
		return false, w.markRetry(ctx, item, maxAttempts, "smtp send failed")
	}

	_, err = w.DB.Exec(ctx, `update csc.resume_review_chat_email_notifications
		set status = 'sent', sent_at = now(), locked_at = null, last_error = ''
		where id = $1::uuid`, item.id)
	return err == nil, err
}

func (w ChatEmailWorker) markRetry(ctx context.Context, item claimedChatNotification, maxAttempts int, reason string) error {
	nextAttempt := item.attemptCount + 1
	if nextAttempt >= maxAttempts {
		_, err := w.DB.Exec(ctx, `update csc.resume_review_chat_email_notifications
			set status = 'cancelled', attempt_count = $2, locked_at = null, last_error = $3
			where id = $1::uuid`, item.id, nextAttempt, reason)
		return err
	}
	backoff := 5 * time.Minute * time.Duration(1<<min(nextAttempt-1, 4))
	_, err := w.DB.Exec(ctx, `update csc.resume_review_chat_email_notifications
		set status = 'pending',
		    attempt_count = $2,
		    next_attempt_at = now() + ($3::bigint * interval '1 millisecond'),
		    locked_at = null,
		    last_error = $4
		where id = $1::uuid`, item.id, nextAttempt, backoff.Milliseconds(), reason)
	return err
}
