-- Campus employer jobs (for example Aztec Shops) sit in the directory next to school
-- services and apartment buildings. Students apply on the employer's own site.
alter table directory_entries drop constraint directory_entries_kind_check;
alter table directory_entries add constraint directory_entries_kind_check
  check (kind in ('school-service', 'apartment', 'agent', 'campus-job'));
