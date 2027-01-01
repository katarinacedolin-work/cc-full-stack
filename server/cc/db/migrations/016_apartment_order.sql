-- The Rive, College View and M@College first.
update directory_entries as entry
set position = ranked.position, updated_at = now()
from (values
  ('apt-rive-blvd63', 0),
  ('apt-college-view', 1),
  ('apt-m-at-college', 2),
  ('apt-stateside', 3),
  ('apt-6nineteen', 4),
  ('apt-iconic-alvarado', 5),
  ('apt-paseo-place', 6),
  ('apt-prisma', 7)
) as ranked (id, position)
where entry.id = ranked.id and entry.kind = 'apartment';
