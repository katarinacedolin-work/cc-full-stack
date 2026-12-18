-- Blocking and reporting. App stores require both for apps where students post and message.

-- One student blocking another. Neither can message the other, and the blocker no longer sees
-- the other's board posts or conversations.
create table user_blocks (
  blocker_id text not null,
  blocked_id text not null,
  -- The blocked student's name as it was then, for the blocker's list.
  blocked_name text not null default '',
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id)
);

create index user_blocks_blocked_idx on user_blocks (blocked_id);

-- Something a student flagged for the team: a listing, a board post, a conversation or a person.
create table content_reports (
  id bigserial primary key,
  reporter_id text not null,
  reporter_name text not null default '',
  reporter_email text not null default '',
  target_kind text not null check (target_kind in ('listing', 'post', 'conversation', 'user')),
  target_id text not null,
  -- Whose content it is, when that is known.
  target_user_id text not null default '',
  target_title text not null default '',
  reason text not null,
  details text not null default '',
  status text not null default 'open' check (status in ('open', 'resolved')),
  -- What the team did: hid the post, closed the listing, nothing needed, and so on.
  resolution text not null default '',
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index content_reports_open_idx on content_reports (created_at) where status = 'open';
-- One student reporting the same thing twice adds nothing.
create unique index content_reports_once_idx
  on content_reports (reporter_id, target_kind, target_id) where status = 'open';
