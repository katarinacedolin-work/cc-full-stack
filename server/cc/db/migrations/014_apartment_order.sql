-- The order the nearby apartment buildings show in.
update directory_entries as entry
set position = ranked.position, updated_at = now()
from (values
  ('apt-rive-blvd63', 0),
  ('apt-stateside', 1),
  ('apt-6nineteen', 2),
  ('apt-iconic-alvarado', 3),
  ('apt-paseo-place', 4),
  ('apt-m-at-college', 5),
  ('apt-prisma', 6)
) as ranked (id, position)
where entry.id = ranked.id and entry.kind = 'apartment';
