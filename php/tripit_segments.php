<?php

/**
 * Shared TripIt flight-segment logic.
 *
 * This file is deliberately session-free: callers pass the PDO handle and the
 * user id. The legacy TripIt listing, the mobile JSON endpoint and the backfill
 * CLI all use it, so airport/airline resolution, class detection, duplicate
 * detection and the tripit_imported mapping cannot drift apart.
 */

require_once __DIR__ . "/helper.php";

/**
 * Convert a TripIt DateTime element into a PHP DateTime.
 *
 * TripIt sends <date>, <time>, <utc_offset> and <timezone> children. Legacy
 * behaviour is preserved: build from the GMT offset, then return a DateTime
 * constructed from the same string (the timezone lookup is informational only).
 *
 * @param SimpleXMLElement|null $tripit_date
 * @return DateTime|null
 */
function tripit_date_to_datetime($tripit_date) {
    if (!is_object($tripit_date) || !isset($tripit_date->date)) {
        return null;
    }

    $date = (string) $tripit_date->date;
    $time = isset($tripit_date->time) ? (string) $tripit_date->time : "00:00:00";
    $offset = isset($tripit_date->utc_offset) ? (string) $tripit_date->utc_offset : "+0000";
    $timezone = isset($tripit_date->timezone) ? (string) $tripit_date->timezone : "UTC";

    $date_str = trim($date . " " . $time . " GMT" . $offset);
    try {
        $dt = new DateTime($date_str);
        try {
            $tz = new DateTimeZone($timezone);
            $dt->setTimezone($tz);
        } catch (Exception $e) {
            error_log("Couldn't parse TripIt timezone of $timezone; going with default.");
        }
        return new DateTime($date_str);
    } catch (Exception $e) {
        error_log("Couldn't parse TripIt date '$date_str': " . $e->getMessage());
        return null;
    }
}

/**
 * Turn a TripIt Traveler list into a display string.
 *
 * @param SimpleXMLElement|null $travelers
 * @return string
 */
function tripit_pax_string($travelers) {
    $pax = array();
    if (is_object($travelers)) {
        foreach ($travelers as $traveler) {
            $name = trim(
                (isset($traveler->first_name) ? (string) $traveler->first_name : "") . " " .
                (isset($traveler->last_name) ? (string) $traveler->last_name : "")
            );
            if ($name !== "") {
                $pax[] = $name;
            }
        }
    }
    return implode(", ", $pax);
}

/**
 * Resolve a TripIt IATA airport code against the local airports table.
 *
 * Returns a raw name. Callers are responsible for HTML-escaping when they
 * render it into HTML; the JSON endpoint must not receive pre-escaped text.
 *
 * @param PDO $dbh
 * @param string $iata_code
 * @return array|null ["id" => int, "name" => string]
 */
function tripit_resolve_airport($dbh, $iata_code) {
    $iata_code = trim((string) $iata_code);
    if ($iata_code === "") {
        return null;
    }

    $sth = $dbh->prepare("SELECT * FROM airports WHERE iata = ? LIMIT 1");
    $sth->execute(array($iata_code));
    if ($sth->rowCount()) {
        $result = $sth->fetch(PDO::FETCH_ASSOC);
        return array("id" => (int) $result["apid"], "name" => format_airport($result));
    }
    return null;
}

/**
 * Resolve a TripIt IATA airline code against the local airlines table.
 *
 * Returns a raw name; see tripit_resolve_airport().
 *
 * @param PDO $dbh
 * @param string $iata_code
 * @return array|null ["id" => int, "name" => string]
 */
function tripit_resolve_airline($dbh, $iata_code) {
    $iata_code = trim((string) $iata_code);
    if ($iata_code === "") {
        return null;
    }

    $sth = $dbh->prepare("SELECT * FROM airlines WHERE iata = ? LIMIT 1");
    $sth->execute(array($iata_code));
    if ($sth->rowCount()) {
        $result = $sth->fetch(PDO::FETCH_ASSOC);
        return array("id" => (int) $result["alid"], "name" => format_airline($result));
    }
    return null;
}

/**
 * Try and guess the class of a given flight.
 *
 * @param string $class Class name
 * @return array Array of CHECKED values, keyed by single-letter class Y, P, C, or F.
 */
function tripit_detect_class($class) {
    $debug = !empty($GLOBALS["DEBUG"]);
    # From https://en.wikipedia.org/wiki/IATA_class_codes
    # We'll ony map F and C; everything else we'll assume is Y.
    $class_codes = array(
        "R" => "F",
        "P" => "F",
        "F" => "F",
        "A" => "F",

        "J" => "C",
        "C" => "C",
        "D" => "C",
        "I" => "C",
        "Z" => "C",
    );

    # Initialize all to empty.
    $class_arr = array(
        "Y" => "",
        "P" => "",
        "C" => "",
        "F" => "",
    );

    # Skip all detection and assume Economy if the class is empty.
    if (empty($class)) {
        if ($debug) {
            error_log("detect_class: class empty, default economy");
        }
        $class_arr["Y"] = " CHECKED";
        return $class_arr;
    }

    if (stripos($class, "econ") !== false || stripos($class, "coach") !== false) {
        # Economy
        # Check to see if it's Premium
        if (stripos($class, "prem") !== false) {
            if ($debug) {
                error_log("detect_class: $class => Premium Economy via string match");
            }
            $class_arr["P"] = " CHECKED";
        } else {
            if ($debug) {
                error_log("detect_class: $class => Economy via string match");
            }
            $class_arr["Y"] = " CHECKED";
        }
    } elseif (stripos($class, "bus") !== false && stripos($class, "first") === false) {
        # Business
        # UA's "BusinessFirst" is generally considered to be F and not C.
        if ($debug) {
            error_log("detect_class: $class => Business via string match");
        }
        $class_arr["C"] = " CHECKED";
    } elseif (stripos($class, "first") !== false) {
        # First
        if ($debug) {
            error_log("detect_class: $class => First via string match");
        }
        $class_arr["F"] = " CHECKED";
    } elseif (strlen($class) == 1) {
        # Maybe it's a class code.
        $class = strtoupper($class);
        if (array_key_exists($class, $class_codes)) {
            if ($debug) {
                error_log("detect_class: $class => $class_codes[$class] via class code");
            }
            $class_arr[$class_codes[$class]] = " CHECKED";
        } else {
            if ($debug) {
                error_log("detect_class: $class => Y via other class code");
            }
            $class_arr["Y"] = " CHECKED";
        }
    } else {
        # No clue.  Assume Economy.
        if ($debug) {
            error_log("detect_class: $class => Y via default guess");
        }
        $class_arr["Y"] = " CHECKED";
    }

    return $class_arr;
}

/**
 * Return the single class code (Y/P/C/F) selected by tripit_detect_class().
 *
 * @param string $class
 * @return string
 */
function tripit_detect_class_code($class) {
    $classes = tripit_detect_class($class);
    foreach (array("Y", "P", "C", "F") as $code) {
        if (!empty($classes[$code])) {
            return $code;
        }
    }
    return "Y";
}

/**
 * Group a TripIt response's air segments by trip id.
 *
 * Adds the passenger display string as a "pax" child on each segment, which is
 * what the legacy renderer expects.
 *
 * @param SimpleXMLElement $trips Parsed list_trip response
 * @return array Map of trip id => list of SimpleXMLElement segments
 */
function tripit_group_segments($trips) {
    $all = array();
    if (!is_object($trips) || !isset($trips->AirObject)) {
        return $all;
    }

    foreach ($trips->AirObject as $ticket) {
        $trip_id = (string) $ticket->trip_id;
        if (!isset($all[$trip_id])) {
            $all[$trip_id] = array();
        }
        if (!isset($ticket->Segment)) {
            continue;
        }
        $pax = tripit_pax_string(isset($ticket->Traveler) ? $ticket->Traveler : null);
        foreach ($ticket->Segment as $segment) {
            if (!isset($segment->pax)) {
                $segment->addChild("pax", $pax);
            }
            $all[$trip_id][] = $segment;
        }
    }

    foreach (array_keys($all) as $trip_id) {
        usort($all[$trip_id], function ($a, $b) {
            $a_date = tripit_date_to_datetime(isset($a->StartDateTime) ? $a->StartDateTime : null);
            $b_date = tripit_date_to_datetime(isset($b->StartDateTime) ? $b->StartDateTime : null);
            $a_ts = $a_date ? $a_date->getTimestamp() : 0;
            $b_ts = $b_date ? $b_date->getTimestamp() : 0;
            return $a_ts <=> $b_ts;
        });
    }

    return $all;
}

/**
 * Normalise a DateTime (or date string) to YYYY-MM-DD.
 *
 * @param DateTimeInterface|string|null $date
 * @return string
 */
function tripit_normalize_date($date) {
    if ($date instanceof DateTimeInterface) {
        return $date->format("Y-m-d");
    }
    $value = trim((string) $date);
    if (preg_match('/^\d{4}-\d{2}-\d{2}/', $value)) {
        return substr($value, 0, 10);
    }
    return "";
}

/**
 * Look for an existing flight matching a TripIt segment.
 *
 * Prefers an exact flight-number match. When the number does not match, falls
 * back to the legacy date + ordered airports + direction check only if there is
 * exactly one candidate. If several flights share the date/route/direction, the
 * result is marked ambiguous: it is still a duplicate for UI purposes, but it
 * must not be used to create an import mapping.
 *
 * @param PDO $dbh
 * @param int $uid
 * @param DateTimeInterface|string $date
 * @param int|string $from Source airport id
 * @param int|string $to Destination airport id
 * @param string $flight_number e.g. UA451
 * @return array ["duplicate"=>bool, "fid"=>int|null, "ambiguous"=>bool, "exact"=>bool]
 */
function tripit_lookup_duplicate($dbh, $uid, $date, $from, $to, $flight_number) {
    $none = array("duplicate" => false, "fid" => null, "ambiguous" => false, "exact" => false);

    if (!$from || !$to) {
        return $none;
    }
    $mysql_date = tripit_normalize_date($date);
    if ($mysql_date === "") {
        return $none;
    }

    list($src_apid, $dst_apid, $opp) = orderAirports($from, $to);
    $number = strtoupper(trim((string) $flight_number));

    if ($number !== "") {
        $sth = $dbh->prepare(
            "SELECT fid FROM flights
             WHERE uid = ? AND src_date = ? AND src_apid = ? AND dst_apid = ? AND opp = ?
               AND UPPER(TRIM(code)) = ?
             ORDER BY fid LIMIT 1"
        );
        $sth->execute(array($uid, $mysql_date, $src_apid, $dst_apid, $opp, $number));
        $row = $sth->fetch(PDO::FETCH_ASSOC);
        if ($row) {
            return array(
                "duplicate" => true,
                "fid" => (int) $row["fid"],
                "ambiguous" => false,
                "exact" => true,
            );
        }
    }

    // Legacy fallback: same date, route and direction. Only safe to map when
    // there is a single candidate; otherwise several flights could fit.
    $sth = $dbh->prepare(
        "SELECT fid FROM flights
         WHERE uid = ? AND src_date = ? AND src_apid = ? AND dst_apid = ? AND opp = ?
         ORDER BY fid"
    );
    $sth->execute(array($uid, $mysql_date, $src_apid, $dst_apid, $opp));
    $rows = $sth->fetchAll(PDO::FETCH_ASSOC);

    if (count($rows) === 0) {
        return $none;
    }
    if (count($rows) === 1) {
        return array(
            "duplicate" => true,
            "fid" => (int) $rows[0]["fid"],
            "ambiguous" => false,
            "exact" => false,
        );
    }
    return array(
        "duplicate" => true,
        "fid" => null,
        "ambiguous" => true,
        "exact" => false,
    );
}

/**
 * Boolean convenience wrapper around tripit_lookup_duplicate().
 */
function tripit_is_duplicate($dbh, $uid, $date, $from, $to, $flight_number) {
    $lookup = tripit_lookup_duplicate($dbh, $uid, $date, $from, $to, $flight_number);
    return $lookup["duplicate"];
}

/**
 * Fetch the import mapping for a TripIt segment, if any.
 *
 * Returns null when the table has not been created yet, so the app keeps
 * working on installs that have not run the migration.
 *
 * @param PDO $dbh
 * @param int $uid
 * @param string $segment_id
 * @return array|null
 */
function tripit_get_import($dbh, $uid, $segment_id) {
    $segment_id = trim((string) $segment_id);
    if ($segment_id === "") {
        return null;
    }
    try {
        $sth = $dbh->prepare(
            "SELECT uid, tripit_segment_id, tripit_trip_id, fid, status, source
             FROM tripit_imported WHERE uid = ? AND tripit_segment_id = ? LIMIT 1"
        );
        $sth->execute(array($uid, $segment_id));
        $row = $sth->fetch(PDO::FETCH_ASSOC);
        return $row ? $row : null;
    } catch (PDOException $e) {
        error_log("tripit_get_import: " . $e->getMessage());
        return null;
    }
}

/**
 * Record or refresh an import mapping.
 *
 * Explicit imports reactivate a previously deleted mapping. Backfill/lazy
 * mappings use INSERT IGNORE so they never undo a user's deletion.
 *
 * @param PDO $dbh
 * @param int $uid
 * @param string $segment_id
 * @param string $trip_id
 * @param int $fid
 * @param string $source "import" or "backfill"
 * @return bool
 */
function tripit_record_import($dbh, $uid, $segment_id, $trip_id, $fid, $source = "import") {
    $segment_id = trim((string) $segment_id);
    $trip_id = trim((string) $trip_id);
    $fid = (int) $fid;
    if ($segment_id === "" || $fid <= 0) {
        return false;
    }
    if ($source !== "backfill") {
        $source = "import";
    }

    try {
        if ($source === "import") {
            $sql = "INSERT INTO tripit_imported
                        (uid, tripit_segment_id, tripit_trip_id, fid, status, source, imported_at, last_seen_at)
                    VALUES (?, ?, ?, ?, 'active', ?, NOW(), NOW())
                    ON DUPLICATE KEY UPDATE
                        tripit_trip_id = VALUES(tripit_trip_id),
                        fid = VALUES(fid),
                        status = 'active',
                        source = VALUES(source),
                        imported_at = NOW(),
                        last_seen_at = NOW()";
            $sth = $dbh->prepare($sql);
            return $sth->execute(array(
                $uid,
                $segment_id,
                $trip_id === "" ? null : $trip_id,
                $fid,
                $source,
            ));
        }

        $sql = "INSERT IGNORE INTO tripit_imported
                    (uid, tripit_segment_id, tripit_trip_id, fid, status, source, imported_at, last_seen_at)
                VALUES (?, ?, ?, ?, 'active', 'backfill', NOW(), NOW())";
        $sth = $dbh->prepare($sql);
        return $sth->execute(array(
            $uid,
            $segment_id,
            $trip_id === "" ? null : $trip_id,
            $fid,
        ));
    } catch (PDOException $e) {
        error_log("tripit_record_import: " . $e->getMessage());
        return false;
    }
}

/**
 * Mark the mapping for a flight as deleted by the user.
 *
 * Called from submit.php DELETE so a later sync does not re-add a flight the
 * user intentionally removed.
 *
 * @param PDO $dbh
 * @param int $uid
 * @param int $fid
 * @return bool
 */
function tripit_mark_import_deleted($dbh, $uid, $fid) {
    $fid = (int) $fid;
    if ($fid <= 0) {
        return false;
    }
    try {
        $sth = $dbh->prepare("UPDATE tripit_imported SET status = 'deleted' WHERE uid = ? AND fid = ?");
        return $sth->execute(array($uid, $fid));
    } catch (PDOException $e) {
        error_log("tripit_mark_import_deleted: " . $e->getMessage());
        return false;
    }
}

/**
 * Normalise one TripIt air segment into the mobile JSON shape and, when asked,
 * lazily backfill its import mapping.
 *
 * @param PDO $dbh
 * @param int $uid
 * @param SimpleXMLElement $segment
 * @param string|null $trip_id
 * @param bool $record When true, record a mapping for a matched existing flight
 * @return array
 */
function tripit_segment_to_flight($dbh, $uid, $segment, $trip_id = null, $record = true) {
    $segment_id = isset($segment->id) ? (string) $segment->id : "";
    $trip_id = $trip_id !== null ? (string) $trip_id : (isset($segment->trip_id) ? (string) $segment->trip_id : "");

    $start_time = tripit_date_to_datetime(isset($segment->StartDateTime) ? $segment->StartDateTime : null);
    $end_time = tripit_date_to_datetime(isset($segment->EndDateTime) ? $segment->EndDateTime : null);

    // Prefer TripIt's estimated times when the user's account supplies them.
    if (isset($segment->Status)) {
        $status = $segment->Status;
        if (isset($status->EstimatedDepartureDateTime)) {
            $start_time = tripit_date_to_datetime($status->EstimatedDepartureDateTime);
        }
        if (isset($status->EstimatedArrivalDateTime)) {
            $end_time = tripit_date_to_datetime($status->EstimatedArrivalDateTime);
        }
    }

    $src_ap = tripit_resolve_airport($dbh, isset($segment->start_airport_code) ? (string) $segment->start_airport_code : "");
    $dst_ap = tripit_resolve_airport($dbh, isset($segment->end_airport_code) ? (string) $segment->end_airport_code : "");

    # Prefer the operating airline over the marketing airline, matching legacy.
    $operating_code = isset($segment->operating_airline_code) ? strtoupper(trim((string) $segment->operating_airline_code)) : "";
    $operating_number = isset($segment->operating_flight_number) ? trim((string) $segment->operating_flight_number) : "";
    if ($operating_code !== "" && $operating_number !== "") {
        $flight_number = $operating_code . $operating_number;
        $airline = tripit_resolve_airline($dbh, $operating_code);
    } else {
        $marketing_code = isset($segment->marketing_airline_code) ? strtoupper(trim((string) $segment->marketing_airline_code)) : "";
        $marketing_number = isset($segment->marketing_flight_number) ? trim((string) $segment->marketing_flight_number) : "";
        $flight_number = $marketing_code . $marketing_number;
        $airline = tripit_resolve_airline($dbh, $marketing_code);
    }
    $flight_number = trim($flight_number);

    $valid = $src_ap !== null && $dst_ap !== null && $start_time !== null;

    $mapping = $segment_id !== "" ? tripit_get_import($dbh, $uid, $segment_id) : null;
    $mapping_active = $mapping !== null && $mapping["status"] === "active";

    $lookup = array("duplicate" => false, "fid" => null, "ambiguous" => false, "exact" => false);
    if ($valid) {
        $lookup = tripit_lookup_duplicate(
            $dbh,
            $uid,
            $start_time,
            $src_ap["id"],
            $dst_ap["id"],
            $flight_number
        );
    }

    $duplicate = $mapping_active || $lookup["duplicate"];
    $fid = $mapping_active ? (int) $mapping["fid"] : $lookup["fid"];

    // Lazy backfill: a segment that matches exactly one existing flight gets a
    // mapping, so future syncs (and the listing) know it is already imported.
    if ($record && $mapping === null && $valid && $lookup["fid"] !== null) {
        tripit_record_import($dbh, $uid, $segment_id, $trip_id, $lookup["fid"], "backfill");
    }

    $duration = "";
    if ($start_time !== null && $end_time !== null) {
        $delta_minutes = ($end_time->getTimestamp() - $start_time->getTimestamp()) / 60;
        $duration = sprintf("%02d:%02d", floor($delta_minutes / 60), $delta_minutes % 60);
    }

    return array(
        "id" => $segment_id,
        "trip_id" => $trip_id,
        "date" => $start_time !== null ? $start_time->format("Y-m-d") : "",
        "time" => $start_time !== null ? $start_time->format("G:i") : "",
        "end_date" => $end_time !== null ? $end_time->format("Y-m-d") : "",
        "end_time" => $end_time !== null ? $end_time->format("G:i") : "",
        "duration" => $duration,
        "src_apid" => $src_ap !== null ? (int) $src_ap["id"] : null,
        "src_code" => isset($segment->start_airport_code) ? (string) $segment->start_airport_code : "",
        "src_name" => $src_ap !== null ? $src_ap["name"] : "",
        "dst_apid" => $dst_ap !== null ? (int) $dst_ap["id"] : null,
        "dst_code" => isset($segment->end_airport_code) ? (string) $segment->end_airport_code : "",
        "dst_name" => $dst_ap !== null ? $dst_ap["name"] : "",
        "number" => $flight_number,
        "alid" => $airline !== null ? (int) $airline["id"] : null,
        "airline" => $airline !== null ? $airline["name"] : "",
        "plane" => isset($segment->aircraft_display_name) ? (string) $segment->aircraft_display_name : "",
        "class" => tripit_detect_class_code(isset($segment->service_class) ? (string) $segment->service_class : ""),
        "valid" => $valid,
        "duplicate" => $duplicate,
        "ambiguous" => !$mapping_active && $lookup["ambiguous"],
        "fid" => $fid,
        "pax" => isset($segment->pax) ? (string) $segment->pax : "",
    );
}
