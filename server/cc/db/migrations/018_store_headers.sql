-- The header photo a seller put on their store. Kept here because Sharetribe only keeps
-- pictures that are attached to a listing or a profile.
create table store_headers (
  user_id text primary key,
  content_type text not null,
  data bytea not null,
  updated_at timestamptz not null default now()
);
