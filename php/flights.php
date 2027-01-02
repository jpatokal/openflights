<?php

include_once 'locale.php';

$uid = $_SESSION["uid"];
$export = $_GET["export"] ?? false;
$user = $_POST["user"] ?? ($_GET["user"] ?? null);
$guestpw = $_POST["guestpw"] ?? ($_GET["guestpw"] ?? null);
if ($export) {
    if (!$uid || empty($uid)) {
        exit(_("You must be logged in to export."));
    }

    header("Content-type: text/csv; charset=utf-8");
    header("Content-disposition: attachment; filename=\"openflights-$export-" . date("Y-m-d-Hi") . ".csv\"");

    // apply filters to "export" but not "backup"
    if ($export == "export") {
        $trid = $_GET["trid"];
        $alid = $_GET["alid"];
        $year = $_GET["year"];
        $apid = $_GET["id"];
    }
    $fid = false;
} else {
    header("Content-type: application/json; charset=utf-8");

    $apid = $_POST["id"] ?? ($_GET["id"] ?? "");
    $trid = $_POST["trid"] ?? null;
    $alid = $_POST["alid"] ?? null;
    $year = $_POST["year"] ?? null;
    $fid = $_POST["fid"] ?? null;
}

include_once 'helper.php';
include_once 'filter.php';
include_once 'db_pdo.php';

$units = $_SESSION["units"];

// Viewing another user's flight log takes precedence over the session user,
// otherwise a logged-in visitor could see their own flights by mistake.
// Route lists are nobody's flights, so they don't depend on the profile.
$isRouteList = in_array(substr((string)$apid, 0, 1), ["R", "L"]);
if ($user && $user != "0" && !$isRouteList) {
    $sth = $dbh->prepare(
        "SELECT uid, public, IF(guestpw = ?, 'Y', 'N') AS pwmatch FROM users WHERE name = ?"
    );
    $sth->execute([$guestpw, $user]);
    $row = $sth->fetch();
    $allowed = false;
    if ($row) {
        // Detailed flights are only available for Open profiles or a Private
        // profile unlocked with the correct guest password.
        $allowed =
            $row["public"] == "O" ||
            ($row["public"] == "N" && $row["pwmatch"] == "Y");
    }
    if (!$allowed) {
        if ($export) {
            exit(_("This user's flights are not available."));
        }
        header("Content-type: application/json; charset=utf-8");
        echo json_encode([]);
        exit;
    }
    $uid = $row["uid"];
}

// Logged in?
if (!$uid || empty($uid)) {
    $uid = $_SESSION["openuid"];
    // Viewing an "open" user's flights, or an "open" flight?
    if (
        // "open" user's flights
        (!$uid || empty($uid)) ||
        // opentrid will be previously set in map.php
        // If "open" flight, check if we're limited to a single trip
        (($_SESSION["opentrid"] ?? false) != ($trid ?? null))
    ) {
        // default to demo mode if not
        $uid = $OF_DEMO_UID;
    }
} elseif (!$export && !$isRouteList && (!$user || $user == "0") && $trid && $trid != "0" && $trid != "null") {
    // Logged in, and looking at a trip. A trip page names the trip, not its
    // owner, so look the owner up as map.php does.
    $sth = $dbh->prepare("SELECT uid, public FROM trips WHERE trid = ?");
    $sth->execute([$trid]);
    $row = $sth->fetch();
    if ($row && $row["uid"] != $uid) {
        if ($row["public"] != "O") {
            // Only open trips show their flight details
            echo json_encode([]);
            exit;
        }
        $uid = $row["uid"];
    }
}

$params = [];
$route = false;

// Special handling of "route" apids in form R<apid>,<coreid>
// <apid> is user selection, <coreid> is the ID that the airport map is centered around
$type = substr($apid, 0, 1);
if ($type == "R" || $type == "L") {
    $route = true;
    $ids = explode(',', substr($apid, 1));
    $apid = $ids[0];
    $coreid = $ids[1];
    $params['apid'] = $apid;
    if ($type == "L") {
        if ($coreid == "") {
            $match = "r.alid = :apid"; // all routes on $alid
        } else {
            $params['coreid'] = $coreid;
            $match = "r.src_apid = :coreid AND r.alid = :apid"; // flight from $coreid on $alid only
        }
    } else {
        if ($apid == $coreid) {
            $match = "r.src_apid = :apid"; // all flights from $apid
        } else {
            $params['coreid'] = $coreid;
            $match = "r.src_apid = :coreid AND r.dst_apid = :apid"; // flight from $coreid to $apid only
        }
        // Airline filter on top of airport
        if ($alid) {
            $params['alid'] = $alid;
            $match .= " AND r.alid = :alid";
        }
    }
    $sql = <<<SQL
        SELECT s.x AS sx, s.y AS sy, s.iata AS src_iata, s.icao AS src_icao, s.apid AS src_apid, d.x AS dx, d.y AS dy,
               d.iata AS dst_iata, d.icao AS dst_icao, d.apid AS dst_apid, l.iata as code, '-' as src_date,
               '-' as src_time, '-' as distance, '-:-' AS duration, '' as seat, '' as seat_type, '' as class,
               '' as reason, r.equipment AS name, '' as registration, rid AS fid, l.alid, '' AS note, NULL as trid,
               'N' AS opp, NULL as plid, l.iata AS al_iata, l.icao AS al_icao, l.name AS al_name, 'F' AS mode,
               codeshare, stops
        FROM airports AS s,airports AS d, airlines AS l,routes AS r
        WHERE $match AND r.src_apid = s.apid AND r.dst_apid = d.apid AND r.alid = l.alid
SQL;
} else {
    // List of all this user's flights
    $params['uid'] = $uid;
    $sql = <<<SQL
        SELECT s.iata AS src_iata, s.icao AS src_icao, s.apid AS src_apid, d.iata AS dst_iata, d.icao AS dst_icao,
               d.apid AS dst_apid, f.code, f.src_date, src_time, distance, DATE_FORMAT(duration,  '%H:%i') AS duration,
               seat, seat_type, class, reason, p.name, registration, fid, l.alid, note, trid, opp, f.plid,
               l.iata AS al_iata, l.icao AS al_icao, l.name AS al_name, f.mode AS mode
        FROM airports AS s, airports AS d, airlines AS l,flights AS f
        LEFT JOIN planes AS p ON f.plid = p.plid
        WHERE f.uid = :uid AND f.src_apid = s.apid AND f.dst_apid = d.apid AND f.alid = l.alid
SQL;

    // ...filtered by airport (optional)
    if ($apid && $apid != 0) {
        $params['apid'] = $apid;
        $sql .= " AND (s.apid = :apid OR d.apid = :apid)";
    }
}

// Add filters, if any
if ($export != "backup" && !$route) {
    $sql .= getFilterString($dbh, $_POST);
}

if ($fid && $fid != "0") {
    $params['fid'] = $fid;
    $sql .= " AND fid = :fid";
}

// And sort order
if ($route) {
    if ($type == "R") {
        $sql .= " ORDER BY d.iata ASC";
    } else {
        $sql .= " ORDER BY s.iata,d.iata ASC";
    }
} else {
    $sql .= " ORDER BY src_date DESC, src_time DESC";
}

// Execute!
$sth = $dbh->prepare($sql);
if (!$sth->execute($params)) {
    die(_('Error') . ';' .
        sprintf(
            _('Query %s caused database error %s, %s'),
            print_r($_GET, true),
            $sql,
            $sth->errorInfo()[0]
        ));
}

if ($export == "export" || $export == "backup") {
    // Start with byte-order mark to try to clue Excel into realizing that this is UTF-8
    print "\xEF\xBB\xBFDate,From,To,Flight_Number,Airline,Distance,Duration,Seat,Seat_Type,Class,Reason,Plane,Registration,Trip,Note,From_OID,To_OID,Airline_OID,Plane_OID\r\n";
}

$rows = [];
foreach ($sth as $row) {
    $toFlip = $row["opp"] == 'Y';
    [$src_code, $dst_code] = flip(
        format_apcode2($row["src_iata"], $row["src_icao"]),
        format_apcode2($row["dst_iata"], $row["dst_icao"]),
        $toFlip
    );

    [$src_apid, $dst_apid] = flip($row["src_apid"], $row["dst_apid"], $toFlip);

    if ($route) {
        $row["distance"] = gcPointDistance(
            ["x" => $row["sx"], "y" => $row["sy"]],
            ["x" => $row["dx"], "y" => $row["dy"]]
        );
        $row["duration"] = gcDuration($row["distance"]);
        $row["code"] = $row["al_name"] . " (" . $row["code"] . ")";
        $note = $row["stops"] == "0"
            ? _("Direct")
            :  sprintf(_("% stops"), $row["stops"]);

        // TODO: This clobbers the $note set above... Suspect it should append?
        if ($row["codeshare"] == "Y") {
            $note = _("Codeshare");
        }
    } else {
        $note = $row["note"];
    }

    $al_code = format_alcode($row["al_iata"], $row["al_icao"], $row["mode"]);

    if ($export == "export" || $export == "backup") {
        $note = "\"$note\"";
        $src_time = $row["src_time"]
            // Pad time with space if it's known
            ? " " . $row["src_time"]
            : "";

        $rows[] = sprintf(
            "%s%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s",
            $row["src_date"],
            $src_time,
            $src_code,
            $dst_code,
            $row["code"],
            $row["al_name"],
            $row["distance"],
            $row["duration"],
            $row["seat"],
            $row["seat_type"],
            $row["class"],
            $row["reason"],
            $row["name"],
            $row["registration"],
            $row["trid"],
            $note,
            $src_apid,
            $dst_apid,
            $row["alid"],
            $row["plid"]
        );

        continue;
    }

    // Filter out any carriage returns or tabs
    $note = str_replace(["\n", "\r", "\t"], "", $note);

    // Convert mi to km if units=K *and* we're not loading a single flight
    if ($units == "K" && (!$fid || $fid == "0")) {
        $row["distance"] = round($row["distance"] * KM_PER_MILE);
    }

    $rows[] = [
        "src_code" => $src_code,
        "src_apid" => (int) $src_apid,
        "dst_code" => $dst_code,
        "dst_apid" => (int) $dst_apid,
        "code" => $row["code"],
        "date" => $row["src_date"],
        "distance" => (int) $row["distance"],
        "duration" => $row["duration"],
        "seat" => $row["seat"],
        "seat_type" => $row["seat_type"],
        "class" => $row["class"],
        "reason" => $row["reason"],
        "fid" => (int) $row["fid"],
        "plane" => $row["name"],
        "registration" => $row["registration"],
        "alid" => (int) $row["alid"],
        "note" => $note,
        "trid" => ($row["trid"] === null || $row["trid"] === "")
            ? null
            : (int) $row["trid"],
        "plid" => ($row["plid"] === null || $row["plid"] === "")
            ? null
            : (int) $row["plid"],
        "al_code" => $al_code,
        "src_time" => $row["src_time"],
        "mode" => $row["mode"],
    ];
}

if ($export == "export" || $export == "backup") {
    if (count($rows)) {
        echo implode("\r\n", $rows);
    }
} else {
    echo json_encode($rows);
}
