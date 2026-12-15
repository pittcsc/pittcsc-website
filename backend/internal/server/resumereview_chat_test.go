package server

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/pittcsc/pittcsc-website/backend/internal/auth"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
	"github.com/pittcsc/pittcsc-website/backend/internal/resumereview"
)

const (
	fixtureChatOwnerID    = "11111111-1111-4111-8111-111111111111"
	fixtureChatReviewerID = "55555555-5555-4555-8555-555555555555"
	fixtureChatOtherID    = "66666666-6666-4666-8666-666666666666"
	fixtureChatStaffID    = "77777777-7777-4777-8777-777777777777"
	fixtureChatClientID   = "88888888-8888-4888-8888-888888888888"
)

type chatReviewStub struct {
	*resumeReviewStub
	messages    []resumereview.ChatMessage
	rateLimit   int
	readMarkers map[string]int
	nextMsgSeq  int
}

func newChatReviewStub() *chatReviewStub {
	return &chatReviewStub{
		resumeReviewStub: newResumeReviewStub(),
		messages:         []resumereview.ChatMessage{},
		rateLimit:        resumereview.DefaultChatRateLimit,
		readMarkers:      map[string]int{},
	}
}

func (s *chatReviewStub) ListChatMessages(_ context.Context, candidateID, viewerID string, isStaff bool) (resumereview.ChatThread, error) {
	if s.detailsPrivate && viewerID != candidateID && !isStaff {
		return resumereview.ChatThread{}, resumereview.ErrForbidden
	}
	out := make([]resumereview.ChatMessage, 0, len(s.messages))
	for _, m := range s.messages {
		if m.CandidateUserID == candidateID {
			out = append(out, m)
		}
	}
	return resumereview.ChatThread{
		CandidateUserID:  candidateID,
		Messages:         out,
		MaxMessageLength: resumereview.MaxChatMessageLength,
	}, nil
}

func (s *chatReviewStub) CreateChatMessage(_ context.Context, candidateID, actorID, actorName string, isStaff bool, input resumereview.CreateChatMessageInput) (resumereview.ChatMessage, bool, error) {
	if s.detailsPrivate && actorID != candidateID && !isStaff {
		return resumereview.ChatMessage{}, false, resumereview.ErrForbidden
	}
	cleaned, err := resumereview.ValidateChatMessageInput(input)
	if err != nil {
		return resumereview.ChatMessage{}, false, err
	}
	if cleaned.ClientMessageID != "" {
		for _, m := range s.messages {
			if m.CandidateUserID == candidateID && m.AuthorID == actorID && m.ClientMessageID != nil && *m.ClientMessageID == cleaned.ClientMessageID {
				return m, false, nil
			}
		}
	}
	authorCount := 0
	for _, m := range s.messages {
		if m.AuthorID == actorID {
			authorCount++
		}
	}
	if s.rateLimit > 0 && authorCount >= s.rateLimit {
		return resumereview.ChatMessage{}, false, resumereview.ErrRateLimited
	}
	s.nextMsgSeq++
	id := "99999999-9999-4999-8999-99999999999" + string(rune('0'+(s.nextMsgSeq%10)))
	var clientIDPtr *string
	if cleaned.ClientMessageID != "" {
		c := cleaned.ClientMessageID
		clientIDPtr = &c
	}
	msg := resumereview.ChatMessage{
		ID:              id,
		CandidateUserID: candidateID,
		AuthorID:        actorID,
		AuthorName:      actorName,
		Body:            cleaned.Body,
		ClientMessageID: clientIDPtr,
		CommentID:       cleaned.CommentID,
		CommentReviewID: cleaned.CommentReviewID,
		CommentExcerpt:  cleaned.CommentExcerpt,
		CreatedAt:       time.Now().UTC(),
	}
	s.messages = append(s.messages, msg)
	return msg, true, nil
}

func (s *chatReviewStub) DeleteChatMessage(_ context.Context, candidateID, messageID, actorID string, isStaff bool) error {
	if s.detailsPrivate && actorID != candidateID && !isStaff {
		return resumereview.ErrForbidden
	}
	for i, m := range s.messages {
		if m.CandidateUserID == candidateID && m.ID == messageID {
			if m.AuthorID != actorID && !isStaff {
				return resumereview.ErrForbidden
			}
			s.messages = append(s.messages[:i], s.messages[i+1:]...)
			return nil
		}
	}
	return resumereview.ErrNotFound
}

func (s *chatReviewStub) MarkChatRead(_ context.Context, candidateID, readerID string, isStaff bool) error {
	if s.detailsPrivate && readerID != candidateID && !isStaff {
		return resumereview.ErrForbidden
	}
	s.readMarkers[candidateID+":"+readerID]++
	return nil
}

type multiUserAuthStub struct {
	users map[string]auth.Identity
}

func (a multiUserAuthStub) Authenticate(_ context.Context, header string) (auth.Identity, error) {
	token := strings.TrimPrefix(header, "Bearer ")
	if id, ok := a.users[token]; ok {
		return id, nil
	}
	return auth.Identity{}, auth.ErrUnauthorized
}

type multiProfileStub struct {
	records map[string]profile.Record
}

func (p multiProfileStub) GetOrCreate(_ context.Context, id string) (profile.Record, error) {
	if r, ok := p.records[id]; ok {
		return r, nil
	}
	return profile.Record{}, profile.ErrNotFound
}

func (p multiProfileStub) Update(_ context.Context, _ string, _ profile.Input) (profile.Record, error) {
	return profile.Record{}, nil
}

func (p multiProfileStub) ClaimAlumni(_ context.Context, _ string) (profile.Record, error) {
	return profile.Record{}, nil
}

func (p multiProfileStub) UnclaimAlumni(_ context.Context, _ string) (profile.Record, error) {
	return profile.Record{}, nil
}

func (p multiProfileStub) SetDetailsShared(_ context.Context, _ string, _ bool) (profile.Record, error) {
	return profile.Record{}, nil
}

func (p multiProfileStub) SetResumeShared(_ context.Context, _ string, _ bool) (profile.Record, error) {
	return profile.Record{}, nil
}

func (p multiProfileStub) AnswerResumeSharePrompt(_ context.Context, _ string, _ bool) (profile.Record, error) {
	return profile.Record{}, nil
}

func makeCompleteProfile(first, last string, roles ...string) profile.Record {
	if len(roles) == 0 {
		roles = []string{"member"}
	}
	return profile.Record{
		FirstName: &first,
		LastName:  &last,
		Roles:     roles,
		Complete:  true,
	}
}

type chatPingStub struct{}

func (chatPingStub) Ping(context.Context) error { return nil }

func newChatTestServer(stub *chatReviewStub) http.Handler {
	authStub := multiUserAuthStub{
		users: map[string]auth.Identity{
			"owner-token":    {ID: fixtureChatOwnerID, Email: "owner@pitt.edu"},
			"reviewer-token": {ID: fixtureChatReviewerID, Email: "reviewer@pitt.edu"},
			"other-token":    {ID: fixtureChatOtherID, Email: "other@pitt.edu"},
			"staff-token":    {ID: fixtureChatStaffID, Email: "staff@pitt.edu"},
		},
	}
	profilesStub := multiProfileStub{
		records: map[string]profile.Record{
			fixtureChatOwnerID:    makeCompleteProfile("Alex", "Rivera", "member"),
			fixtureChatReviewerID: makeCompleteProfile("Jordan", "Chen", "member", "foundry"),
			fixtureChatOtherID:    makeCompleteProfile("Sam", "Patel", "member"),
			fixtureChatStaffID:    makeCompleteProfile("Taylor", "Morgan", "member", "staff"),
		},
	}
	return newHandler(chatPingStub{}, "http://localhost:8000", authStub, profilesStub, nil, nil, nil, stub)
}

func TestResumeReviewChatOwnerAndReviewerFlow(t *testing.T) {
	stub := newChatReviewStub()
	handler := newChatTestServer(stub)

	// Owner sends a question.
	req := httptest.NewRequest(http.MethodPost, "/members/"+fixtureChatOwnerID+"/resume-review/chat", bytes.NewBufferString(`{"body":"Is one page right for a sophomore?"}`))
	req.Header.Set("Authorization", "Bearer owner-token")
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("owner POST expected 201, got %d: %s", rec.Code, rec.Body.String())
	}

	// Reviewer sends a reply.
	req = httptest.NewRequest(http.MethodPost, "/members/"+fixtureChatOwnerID+"/resume-review/chat", bytes.NewBufferString(`{"body":"Yes, one page is ideal."}`))
	req.Header.Set("Authorization", "Bearer reviewer-token")
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("reviewer POST expected 201, got %d: %s", rec.Code, rec.Body.String())
	}

	// Both can read both messages.
	for _, token := range []string{"owner-token", "reviewer-token"} {
		req = httptest.NewRequest(http.MethodGet, "/members/"+fixtureChatOwnerID+"/resume-review/chat", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		rec = httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s GET expected 200, got %d", token, rec.Code)
		}
		var thread resumereview.ChatThread
		if err := json.Unmarshal(rec.Body.Bytes(), &thread); err != nil {
			t.Fatalf("unmarshal thread: %v", err)
		}
		if len(thread.Messages) != 2 {
			t.Fatalf("%s expected 2 messages, got %d", token, len(thread.Messages))
		}
	}
}

func TestResumeReviewChatUnauthorizedMemberDenied(t *testing.T) {
	stub := newChatReviewStub()
	stub.detailsPrivate = true
	handler := newChatTestServer(stub)

	// Member without access gets 403 on read.
	req := httptest.NewRequest(http.MethodGet, "/members/"+fixtureChatOwnerID+"/resume-review/chat", nil)
	req.Header.Set("Authorization", "Bearer other-token")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("unauthorized GET expected 403, got %d", rec.Code)
	}

	// Member without access gets 403 on write.
	req = httptest.NewRequest(http.MethodPost, "/members/"+fixtureChatOwnerID+"/resume-review/chat", bytes.NewBufferString(`{"body":"Can I write here?"}`))
	req.Header.Set("Authorization", "Bearer other-token")
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("unauthorized POST expected 403, got %d", rec.Code)
	}
}

func TestResumeReviewChatSpoofedAuthorIgnored(t *testing.T) {
	stub := newChatReviewStub()
	handler := newChatTestServer(stub)

	body := `{"body":"Trying to spoof author","authorId":"` + fixtureChatOwnerID + `","authorName":"Fake Name"}`
	req := httptest.NewRequest(http.MethodPost, "/members/"+fixtureChatOwnerID+"/resume-review/chat", bytes.NewBufferString(body))
	req.Header.Set("Authorization", "Bearer reviewer-token")
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d: %s", rec.Code, rec.Body.String())
	}
	var saved resumereview.ChatMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &saved); err != nil {
		t.Fatalf("unmarshal message: %v", err)
	}
	if saved.AuthorID != fixtureChatReviewerID {
		t.Fatalf("expected session author %s, got %s", fixtureChatReviewerID, saved.AuthorID)
	}
	if saved.AuthorName != "Jordan Chen" {
		t.Fatalf("expected session author name Jordan Chen, got %q", saved.AuthorName)
	}
}

func TestResumeReviewChatTooLongRejected(t *testing.T) {
	stub := newChatReviewStub()
	handler := newChatTestServer(stub)

	tooLong := strings.Repeat("x", resumereview.MaxChatMessageLength+1)
	payload, _ := json.Marshal(map[string]string{"body": tooLong})
	req := httptest.NewRequest(http.MethodPost, "/members/"+fixtureChatOwnerID+"/resume-review/chat", bytes.NewReader(payload))
	req.Header.Set("Authorization", "Bearer owner-token")
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for too-long message, got %d", rec.Code)
	}
}

func TestResumeReviewChatIdempotentRetry(t *testing.T) {
	stub := newChatReviewStub()
	handler := newChatTestServer(stub)

	payload := `{"body":"Which project is better for backend?","clientMessageId":"` + fixtureChatClientID + `"}`

	req1 := httptest.NewRequest(http.MethodPost, "/members/"+fixtureChatOwnerID+"/resume-review/chat", bytes.NewBufferString(payload))
	req1.Header.Set("Authorization", "Bearer owner-token")
	req1.Header.Set("Content-Type", "application/json")
	rec1 := httptest.NewRecorder()
	handler.ServeHTTP(rec1, req1)
	if rec1.Code != http.StatusCreated {
		t.Fatalf("first send expected 201, got %d", rec1.Code)
	}
	var first resumereview.ChatMessage
	_ = json.Unmarshal(rec1.Body.Bytes(), &first)

	// Retry with same clientMessageId should not create a second message.
	req2 := httptest.NewRequest(http.MethodPost, "/members/"+fixtureChatOwnerID+"/resume-review/chat", bytes.NewBufferString(payload))
	req2.Header.Set("Authorization", "Bearer owner-token")
	req2.Header.Set("Content-Type", "application/json")
	rec2 := httptest.NewRecorder()
	handler.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("retry expected 200, got %d", rec2.Code)
	}
	var second resumereview.ChatMessage
	_ = json.Unmarshal(rec2.Body.Bytes(), &second)

	if first.ID != second.ID {
		t.Fatalf("retry returned different id: %s vs %s", first.ID, second.ID)
	}
	if len(stub.messages) != 1 {
		t.Fatalf("expected 1 stored message after retry, got %d", len(stub.messages))
	}
}

func TestResumeReviewChatRateLimit(t *testing.T) {
	stub := newChatReviewStub()
	stub.rateLimit = 2
	handler := newChatTestServer(stub)

	for i := 0; i < 2; i++ {
		req := httptest.NewRequest(http.MethodPost, "/members/"+fixtureChatOwnerID+"/resume-review/chat", bytes.NewBufferString(`{"body":"Message"}`))
		req.Header.Set("Authorization", "Bearer owner-token")
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusCreated {
			t.Fatalf("message %d expected 201, got %d", i+1, rec.Code)
		}
	}

	req := httptest.NewRequest(http.MethodPost, "/members/"+fixtureChatOwnerID+"/resume-review/chat", bytes.NewBufferString(`{"body":"Too fast"}`))
	req.Header.Set("Authorization", "Bearer owner-token")
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 on rate limit, got %d", rec.Code)
	}
}

func TestResumeReviewChatDeletePermissions(t *testing.T) {
	stub := newChatReviewStub()
	handler := newChatTestServer(stub)

	// Reviewer creates a message.
	req := httptest.NewRequest(http.MethodPost, "/members/"+fixtureChatOwnerID+"/resume-review/chat", bytes.NewBufferString(`{"body":"Reviewer note"}`))
	req.Header.Set("Authorization", "Bearer reviewer-token")
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	var reviewerMsg resumereview.ChatMessage
	_ = json.Unmarshal(rec.Body.Bytes(), &reviewerMsg)

	// Owner creates a message.
	req = httptest.NewRequest(http.MethodPost, "/members/"+fixtureChatOwnerID+"/resume-review/chat", bytes.NewBufferString(`{"body":"Owner question"}`))
	req.Header.Set("Authorization", "Bearer owner-token")
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	var ownerMsg resumereview.ChatMessage
	_ = json.Unmarshal(rec.Body.Bytes(), &ownerMsg)

	// Owner cannot delete reviewer's message.
	req = httptest.NewRequest(http.MethodDelete, "/members/"+fixtureChatOwnerID+"/resume-review/chat/"+reviewerMsg.ID, nil)
	req.Header.Set("Authorization", "Bearer owner-token")
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("owner deleting reviewer message expected 403, got %d", rec.Code)
	}

	// Owner can delete their own message.
	req = httptest.NewRequest(http.MethodDelete, "/members/"+fixtureChatOwnerID+"/resume-review/chat/"+ownerMsg.ID, nil)
	req.Header.Set("Authorization", "Bearer owner-token")
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("owner deleting own message expected 204, got %d", rec.Code)
	}

	// Staff can delete reviewer's message.
	req = httptest.NewRequest(http.MethodDelete, "/members/"+fixtureChatOwnerID+"/resume-review/chat/"+reviewerMsg.ID, nil)
	req.Header.Set("Authorization", "Bearer staff-token")
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("staff deleting reviewer message expected 204, got %d", rec.Code)
	}
}
