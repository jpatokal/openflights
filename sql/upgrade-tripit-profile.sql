-- TripIt profile display name.
--
-- New installs get these columns from sql/create.sql. Existing installs should
-- run:
--
--   mysql -h <host> -u openflights -p flightdb2 < sql/upgrade-tripit-profile.sql
--
-- Names are fetched on demand the first time a linked user opens the Account
-- dialog, so no profile backfill is required.

ALTER TABLE `tripit_tokens`
  ADD COLUMN `display_name` varchar(255) DEFAULT NULL,
  ADD COLUMN `screen_name` varchar(255) DEFAULT NULL,
  ADD COLUMN `profile_fetched_at` datetime DEFAULT NULL,
  ADD COLUMN `profile_attempted_at` datetime DEFAULT NULL;
