<?php

include_once 'locale.php';
$uid = $_SESSION["uid"] ?? null;
if (!$uid || empty($uid)) {
    printf(_("Not logged in, aborting"));
    exit;
}

include_once 'helper.php';
include_once 'db_pdo.php';
include_once 'tripit_segments.php';

$tripit_segment_id = trim((string) ($_POST["tripit_segment_id"] ?? ""));
$tripit_trip_id = trim((string) ($_POST["tripit_trip_id"] ?? ""));
// TripIt ids are numeric; ignore anything else rather than writing junk into
// the import mapping.
if (!preg_match('/^\d+$/', $tripit_segment_id)) {
    $tripit_segment_id = "";
}
if (!preg_match('/^\d+$/', $tripit_trip_id)) {
    $tripit_trip_id = "";
}

$duration = $_POST["duration"] ?? null;
$distance = $_POST["distance"] ?? null;
$number = $_POST["number"] ?? null;
$seat = $_POST["seat"] ?? null;
$seat_type = $_POST["type"] ?? null;
$class = $_POST["class"] ?? null;
$reason = $_POST["reason"] ?? null;
$registration = $_POST["registration"] ?? null;
$trid = $_POST["trid"] ?? null;
$fid = $_POST["fid"] ?? null;
$mode = $_POST["mode"] ?? null;
$note = stripslashes($_POST["note"] ?? "");
$param = $_POST["param"] ?? null;
$multi = intval($_POST["multi"] ?? 0);

if (!$mode || $mode == "") {
    $mode = "F";
}
# Nuke any stray tabs or spaces
if ($number) {
    $number = trim($number);
}
if ($registration) {
    $registration = trim($registration);
}
if ($seat) {
    $seat = trim($seat);
}

if (!isset($_POST["src_time"]) || empty($_POST["src_time"])) {
    $src_time = null;
} else {
    $src_time = $_POST["src_time"];
    # MySQL interprets 1000 as 00:10:00, so we force it to 100000 => 10:00:00
    if (strpos($src_time, ":") === false) {
        $src_time .= "00";
    }
}

// Compatibility with the existing openflights.js, which sets trid to the string NULL.
if ($trid == "NULL") {
    $trid = null;
}

// Validate user-entered information
$plid = null;
if ($param == "ADD" || $param == "EDIT") {
    $plane = trim($_POST["plane"] ?? "");

    // New planes can be created on the fly
    if (!empty($plane)) {
        $sql = "SELECT plid FROM planes WHERE name = ? LIMIT 1";
        $sth = $dbh->prepare($sql);
        $sth->execute([$plane]);
        $row = $sth->fetch(PDO::FETCH_ASSOC);
        if ($row) {
            // Match found, take its plid
            $plid = $row["plid"];
        } else {
            // No match, create new entry
            $sql = "INSERT INTO planes(name, public) VALUES(?, 'N')";
            $sth = $dbh->prepare($sql);
            if (!$sth->execute([$plane])) {
                die('0;Adding new plane failed');
            }
            $plid = $dbh->lastInsertId();
        }
    }
}

$num_added = 0;
switch ($param) {
    case "ADD":
        // Can add multiple (at most 4) flights or just one
        if ($multi >= 1 && $multi <= 4) {
            for ($idx = 0; $idx < $multi; $idx++) {
                $rows[$idx] = $idx + 1;
            }
        } else {
            $rows = [""];
        }
        # 8 columns per "row" in this string; non-bound variables in the last line.
        $sql = <<<SQL
            INSERT INTO flights(
              uid, src_apid, src_date, src_time, dst_apid, duration, distance, registration,
              code, seat, seat_type, class, reason, note, plid, alid, trid, opp, mode, upd_time
            )
            VALUES( ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,NOW())
SQL;
        $sth = $dbh->prepare($sql);
        foreach ($rows as $idx) {
            $src_date = $_POST["src_date" . $idx] ?? null;
            $src_apid = $_POST["src_apid" . $idx] ?? null;
            $dst_apid = $_POST["dst_apid" . $idx] ?? null;
            $alid = trim($_POST["alid" . $idx] ?? "");
            if ($alid === "" || $alid === "0") {
                // this should not be necessary, but just in case...
                $alid = -1;
            }

            // If either the distance or duration is missing, try to calculate it by airports.
            // Use per-row values: with multiple rows, each has its own pair of airports.
            $row_duration = $duration;
            $row_distance = $distance;
            if (!$row_duration || !$row_distance) {
                list($calc_distance, $calc_duration) = gcDistance($dbh, $src_apid, $dst_apid);
                if (!$row_duration) {
                    $row_duration = $calc_duration;
                }
                if (!$row_distance) {
                    $row_distance = $calc_distance;
                }
            }

            list($src_apid, $dst_apid, $opp) = orderAirports($src_apid, $dst_apid);

            if ($idx != "" && $idx != "1") {
                $sql .= ",";
            }
            $success = $sth->execute(
                [
                    $uid, $src_apid, $src_date, $src_time, $dst_apid, $row_duration, $row_distance, $registration,
                    $number, $seat, $seat_type, $class, $reason, $note, $plid, $alid,
                    $trid, $opp, $mode
                ]
            );
            if (!$success) {
                # PDO will print a warning with the error.
                error_log("Could not insert flight for user $uid.");
                die('0;Database error when executing query.');
            }
            $num_added++;

            // Remember which TripIt segment produced this flight. Only for a
            // single-row add; multi-add has no per-row TripIt ids.
            if ($multi < 1 && $tripit_segment_id !== "") {
                $new_fid = (int) $dbh->lastInsertId();
                if ($new_fid > 0) {
                    tripit_record_import($dbh, $uid, $tripit_segment_id, $tripit_trip_id, $new_fid, "import");
                }
            }
        }

        $code = 1;
        if ($num_added == 1) {
            $msg = _("Added.");
        } else {
            $msg = sprintf(_("%s flights added."), $num_added);
        }
        break;

    case "EDIT":
        $src_date = $_POST["src_date"] ?? null;
        $src_apid = $_POST["src_apid"] ?? null;
        $dst_apid = $_POST["dst_apid"] ?? null;
        $alid = trim($_POST["alid"] ?? ""); // IE adds some whitespace crud to this!?
        if ($alid === "" || $alid === "0") {
            // this should not be necessary, but just in case...
            $alid = -1;
        }
        list($src_apid, $dst_apid, $opp) = orderAirports($src_apid, $dst_apid);
        # 6 parameters per row
        $sql = <<<SQL
            UPDATE flights
            SET src_apid = ?, src_date = ?, src_time = ?, dst_apid = ?, duration = ?, distance = ?,
                registration  =  ?, code = ?, seat = ?, seat_type = ?, class = ?, reason = ?,
                note = ?, plid = ?, alid = ?, trid = ?, opp = ?, mode = ?,
                upd_time = NOW()
            WHERE fid = ? AND uid = ?
SQL;
        $sth = $dbh->prepare($sql);
        $success = $sth->execute(
            [
                $src_apid, $src_date, $src_time, $dst_apid, $duration, $distance,
                $registration, $number, $seat, $seat_type, $class, $reason, $note,
                $plid, $alid, $trid, $opp, $mode,
                $fid, $uid
            ]
        );
        if (!$success) {
            # PDO will print a warning with the error.
            error_log("Could not insert flight for user $uid.");
            die('0;Database error when executing query.');
        }

        $code = 2;
        $msg = _("Edited.");
        break;

    case "DELETE":
        // Check uid to prevent an evil logged-in hacker from deleting somebody else's flight
        $sql = "DELETE FROM flights WHERE uid = ? AND fid = ?";
        $sth = $dbh->prepare($sql);
        $success = $sth->execute([$uid, $fid]);
        if (!$success) {
            # PDO will print a warning with the error.
            error_log("Could not insert flight for user $uid.");
            die('0;Database error when executing query.');
        }

        // If this flight came from TripIt, remember that the user deleted it so
        // a future sync does not re-add it.
        tripit_mark_import_deleted($dbh, $uid, $fid);

        $code = 100;
        $msg = MODES[$mode] . _(" deleted.");
        break;

    default:
        die('0;Unknown operation ' . htmlspecialchars($param));
}

print "$code;$msg";
