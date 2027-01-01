-- College View first, then The Rive.
update directory_entries as entry
set position = ranked.position, updated_at = now()
from (values
  ('apt-college-view', 0),
  ('apt-rive-blvd63', 1)
) as ranked (id, position)
where entry.id = ranked.id and entry.kind = 'apartment';
