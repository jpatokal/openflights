-- TripIt import mapping.
--
-- New installs get this from sql/create.sql. Existing installs should run:
--
--   mysql -h <host> -u openflights -p flightdb2 < sql/upgrade-tripit-imported.sql
--
-- then backfill mappings for flights imported before this table existed:
--
--   php tools/tripit-backfill.php
--
-- The mobile TripIt listing also lazily backfills a mapping whenever it sees a
-- segment that matches exactly one existing flight.

CREATE TABLE IF NOT EXISTS `tripit_imported` (
  `uid` int(11) NOT NULL,
  `tripit_segment_id` varchar(64) NOT NULL,
  `tripit_trip_id` varchar(64) DEFAULT NULL,
  `fid` int(11) DEFAULT NULL,
  `status` enum('active','deleted','missing') NOT NULL DEFAULT 'active',
  `source` enum('import','backfill') NOT NULL DEFAULT 'import',
  `imported_at` datetime DEFAULT NULL,
  `last_seen_at` datetime DEFAULT NULL,
  PRIMARY KEY (`uid`, `tripit_segment_id`),
  KEY `fid` (`fid`),
  KEY `status` (`status`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8;
