-- Door helpers are now invited by the email the host typed, whether or not that student has an
-- account yet. The server answers the same either way, so adding a helper can't be used to find
-- out which @sdsu.edu addresses have Campus Connect accounts. helper_user_id is filled in when
-- the invited student first opens the door page or scans, signed in with that verified email.

-- One row per email per event. Drop any older duplicates first (an email changed hands).
delete from event_door_helpers a
using event_door_helpers b
where a.listing_id = b.listing_id
  and lower(a.helper_email) = lower(b.helper_email)
  and a.ctid < b.ctid;

update event_door_helpers set helper_email = lower(helper_email);

alter table event_door_helpers drop constraint event_door_helpers_pkey;
alter table event_door_helpers alter column helper_user_id drop not null;

create unique index event_door_helpers_email_idx on event_door_helpers (listing_id, helper_email);
create unique index event_door_helpers_user_idx
  on event_door_helpers (listing_id, helper_user_id)
  where helper_user_id is not null;
