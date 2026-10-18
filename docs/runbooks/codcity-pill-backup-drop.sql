-- Run this by hand on or after 2027-01-16.
-- Why: 90-day privacy retention for codcity_pill_cleanup_backup_20261018,
-- the backup taken by the 2026-10-18 pill cleanup. Do not put this file back
-- in supabase/migrations. It is not applied by the pull request or by
-- supabase db push.
--
-- The date guard below aborts the script before 2027-01-16 and leaves the
-- backup in place. Run the whole file as one transaction so SET LOCAL applies.
--
-- pg_cron is not installed on the Omerta project. If it is enabled later, an
-- equivalent job is:
--   select cron.schedule(
--     'drop-codcity-pill-cleanup-backup-20261018',
--     '0 0 16 1 *',
--     $job$
--       do $body$
--       begin
--         if current_date >= date '2027-01-16' then
--           drop table if exists codcity_pill_cleanup_backup_20261018;
--           perform cron.unschedule('drop-codcity-pill-cleanup-backup-20261018');
--         end if;
--       end
--       $body$;
--     $job$
--   );

set local search_path = public, pg_temp;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

do $retention$
begin
  if current_date < date '2027-01-16' then
    raise exception 'codcity_pill_cleanup_backup_20261018 is retained until 2027-01-16'
      using errcode = '55000';
  end if;
end
$retention$;

drop table if exists codcity_pill_cleanup_backup_20261018;
