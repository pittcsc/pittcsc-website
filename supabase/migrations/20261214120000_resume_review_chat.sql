-- General Q&A chat panel for the resume review workspace, read tracking for
-- unread notifications, and the 24-hour delayed owner email queue.
-- Private to the Go API in schema csc (RLS enabled, revoked from browser roles).

create table csc.resume_review_chat_messages (
  id uuid primary key default gen_random_uuid(),
  candidate_user_id uuid not null references csc.profiles(auth_user_id) on delete cascade,
  author_user_id uuid not null references auth.users(id) on delete cascade,
  author_name text not null default '',
  body text not null check (char_length(body) between 1 and 2000),
  client_message_id uuid,
  comment_id text check (comment_id is null or char_length(comment_id) between 1 and 128),
  comment_review_id uuid references csc.resume_reviews(id) on delete set null,
  comment_excerpt text not null default '' check (char_length(comment_excerpt) <= 160),
  created_at timestamptz not null default now()
);

create index resume_review_chat_messages_candidate_idx
  on csc.resume_review_chat_messages (candidate_user_id, created_at asc, id asc);

create index resume_review_chat_messages_rate_limit_idx
  on csc.resume_review_chat_messages (author_user_id, created_at desc);

create unique index resume_review_chat_messages_idempotency_idx
  on csc.resume_review_chat_messages (candidate_user_id, author_user_id, client_message_id)
  where client_message_id is not null;

create table csc.resume_review_chat_reads (
  candidate_user_id uuid not null references csc.profiles(auth_user_id) on delete cascade,
  reader_user_id uuid not null references auth.users(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (candidate_user_id, reader_user_id)
);

create table csc.resume_review_chat_email_notifications (
  id uuid primary key default gen_random_uuid(),
  candidate_user_id uuid not null references csc.profiles(auth_user_id) on delete cascade,
  first_message_at timestamptz not null,
  send_after timestamptz not null,
  status text not null default 'pending'
    check (status in ('pending', 'sending', 'sent', 'cancelled')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  next_attempt_at timestamptz not null,
  locked_at timestamptz,
  sent_at timestamptz,
  last_error text not null default '',
  created_at timestamptz not null default now()
);

create unique index resume_review_chat_email_active_idx
  on csc.resume_review_chat_email_notifications (candidate_user_id)
  where status in ('pending', 'sending');

create index resume_review_chat_email_due_idx
  on csc.resume_review_chat_email_notifications (next_attempt_at asc)
  where status = 'pending';

revoke all on table
  csc.resume_review_chat_messages,
  csc.resume_review_chat_reads,
  csc.resume_review_chat_email_notifications
  from public, anon, authenticated;

alter table csc.resume_review_chat_messages enable row level security;
alter table csc.resume_review_chat_reads enable row level security;
alter table csc.resume_review_chat_email_notifications enable row level security;
