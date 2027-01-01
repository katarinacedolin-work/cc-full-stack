-- The order the school-provided services show in.
update directory_entries as entry
set position = ranked.position, updated_at = now()
from (values
  ('as-headshots', 0),
  ('career-services', 1),
  ('as-food-pantry', 2),
  ('student-health', 3),
  ('sdsu-safe-ride', 4),
  ('mslc', 5),
  ('writing-center', 6),
  ('supplemental-instruction', 7),
  ('basic-needs', 8),
  ('counseling-services', 9)
) as ranked (id, position)
where entry.id = ranked.id and entry.kind = 'school-service';
