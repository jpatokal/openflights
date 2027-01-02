-- Index for looking users up by name.
--
-- Every login, public profile view, password reset and signup check finds the
-- user by name, and without an index each of those reads the whole users table.
--
-- New installs get this from sql/create.sql. Existing installs should run:
--
--   mysql -h <host> -u openflights -p flightdb2 < sql/upgrade-users-name-index.sql
--
-- `name` is a TEXT column, so the index covers its first 64 characters. It is
-- deliberately not UNIQUE: it must apply cleanly to existing data.

ALTER TABLE `users` ADD KEY `name` (`name`(64));
