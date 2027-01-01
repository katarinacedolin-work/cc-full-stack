-- Sellers who connected Google Calendar. The refresh token is stored encrypted.
create table google_calendar_connections (
  user_id text primary key,
  google_email text not null default '',
  refresh_token text not null,
  connected_at timestamptz not null default now()
);
