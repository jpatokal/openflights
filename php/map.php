<?php

include_once 'locale.php';
include_once 'db_pdo.php';
include_once 'helper.php';
include_once 'filter.php';

// This applies only when viewing another user's flights
$user = $_POST["user"] ?? ($_GET["user"] ?? null);
$trid = $_POST["trid"] ?? ($_GET["trid"] ?? null);

$uid = $_SESSION["uid"] ?? null;
$challenge = $_SESSION["challenge"] ?? null;
// Own profile visibility settings, exposed only to the signed-in owner.
$profile_public = null;
$guestpw_set = false;
if (!$uid || empty($uid)) {
    // If not logged in, default to demo mode and warn app that we're (no longer?) logged in
    $uid = $OF_DEMO_UID;
    $logged_in = "demo";
    $elite = null;
    $editor = null;
    if (!$challenge || empty($challenge)) {
        $challenge = md5(rand(1, 100000));
        $_SESSION["challenge"] = $challenge;
    }
} else {
    $logged_in = $_SESSION["name"]; // username
    $elite = $_SESSION["elite"];
    $editor = $_SESSION["editor"];

    // Elite/editor can change outside the login flow (for example after a
    // donation). Refresh them so a session does not pin an outdated badge.
    $sth = $dbh->prepare("SELECT elite, editor, public, guestpw FROM users WHERE uid = ?");
    $sth->execute([$uid]);
    $row = $sth->fetch();
    if ($row) {
        $elite = $row["elite"];
        $editor = $row["editor"];
        $_SESSION["elite"] = $elite;
        $_SESSION["editor"] = $editor;
        $profile_public = $row["public"] ?? "Y";
        $guestpw_set = !empty($row["guestpw"]);
    }
}

$init = $_POST["param"] ?? ($_GET["init"] ?? null);
$guestpw = $_POST["guestpw"] ?? null;

// Verify that this trip and user are public
$public = "O"; // default to full access

if ($trid && $trid != "0" && $trid != "null") {
    // Verify that we're allowed to access this trip
    // NB: a "trid" filter can mean logged-in *and* filtered, or not logged in!
    $sth = $dbh->prepare('SELECT * FROM trips WHERE trid = ?');
    $sth->execute([$trid]);
    $row = $sth->fetch();
    if (!$row) {
        die('Error;' . _("No such trip."));
    }

    if ($row["uid"] != $uid and $row["public"] == "N") {
        die('Error;' . _("This trip is not public."));
    }

    // Check if we're viewing out own trip
    if ($uid != $row["uid"]) {
        // Nope, we are *not* this user
        $uid = $row["uid"];
        $public = $row["public"];
        $logged_in = "demo";
        if ($public == "O") {
            $_SESSION["openuid"] = $uid;
            $_SESSION["opentrid"] = $trid;
        }
        // Increment view counter
        $sth = $dbh->prepare('UPDATE users SET count = count + 1 WHERE uid = ?');
        $sth->execute([$uid]);
    }
}

if ($user && $user != "0") {
    // Verify that we're allowed to view this user's flights
    // if $user is set, we are never logged in
    $sth = $dbh->prepare(
        "SELECT uid, public, elite, guestpw, IF(guestpw = ?, 'Y', 'N') AS pwmatch FROM users WHERE name = ?"
    );
    $sth->execute([$guestpw, $user]);
    $row = $sth->fetch();
    if (!$row) {
        die('Error;' . _("No such user."));
    }

    if ($row["public"] == "N" && $row["pwmatch"] == "N") {
        if (!$row["guestpw"]) {
            die('Error;' . _("This user's flights are not public."));
        }

        die(
            "Error;" . _("This user's flights are password-protected.") . "<br><br>" .
            _("Password") . ": <input type='password' id='guestpw' size='10'>" .
            "<input type='button' value='Submit' align='middle' onclick='JavaScript:refresh(true)'>"
        );
    }

    $uid = $row["uid"];
    $public = $row["public"];
    $elite = $row["elite"];
    $logged_in = "demo"; // we are *not* this user
    if ($public == "O" || ($public == "N" && $row["pwmatch"] == "Y")) {
        $_SESSION["openuid"] = $uid;
        $_SESSION["opentrid"] = null;
    }
    // Increment view counter
    $sth = $dbh->prepare('UPDATE users SET count = count + 1 WHERE uid = ?');
    $sth->execute([$uid]);
}

// Load up all information needed by this user
$filter = getFilterString($dbh, $_POST);

// Statistics
// Number of flights, total distance (mi), total duration (minutes), public/open
$sql = "SELECT COUNT(*) AS count, SUM(distance) AS distance, SUM(TIME_TO_SEC(duration)) / 60 AS duration
    FROM flights AS f
    WHERE uid = ? $filter
";
$sth = $dbh->prepare($sql);
if (!$sth->execute([$uid])) {
    die('Error;Database error. ' . $filter . ' ' . $sql);
}
$row = $sth->fetch();
$stats = [
    "count" => 0,
    "distance" => "0",
    "duration" => 0,
    "public" => $public,
    "elite" => $elite ?? "",
    "logged_in" => $logged_in,
    "editor" => $editor ?? "",
    "challenge" => $challenge,
];
if ($row) {
    if ($row["count"] == "0" && $user && $user != "0") {
        die('Error;' . _("This user has no flights."));
    }
    $distance = $row["distance"] ?? "0";
    if (($_SESSION["units"] ?? null) == "K") {
        $distance = number_format(round($distance * KM_PER_MILE)) . " " . _("km");
    } else {
        $distance = number_format($distance) . " " . _("miles");
    }
    $stats = [
        "count" => (int) $row["count"],
        "distance" => $distance,
        "duration" => $row["duration"] === null ? 0 : (float) $row["duration"],
        "public" => $public,
        "elite" => $elite ?? "",
        "logged_in" => $logged_in,
        "editor" => $editor ?? "",
        "challenge" => $challenge,
    ];
}

if ($logged_in !== "demo") {
    $stats["profile_public"] = $profile_public ?? "Y";
    $stats["guestpw_set"] = $guestpw_set;
}

// List of all flights (unique by airport pair)
$sql = "SELECT DISTINCT s.apid, s.x, s.y, d.apid, d.x, d.y, COUNT(fid) as visits, AVG(distance), IF(MIN(src_date) > NOW(), 'Y', 'N') AS future, f.mode
    FROM flights AS f, airports AS s, airports AS d
    WHERE f.src_apid = s.apid AND f.dst_apid = d.apid AND f.uid = ?
    $filter
    GROUP BY s.apid, s.x, s.y, d.apid, d.x, d.y, f.mode
";
$sth = $dbh->prepare($sql);
if (!$sth->execute([$uid])) {
    die('Error;Database error.');
}

$flights = [];
foreach ($sth as $row) {
    $flights[] = [
        "src_apid" => (int) $row[0],
        "src_lon" => (float) $row[1],
        "src_lat" => (float) $row[2],
        "dst_apid" => (int) $row[3],
        "dst_lon" => (float) $row[4],
        "dst_lat" => (float) $row[5],
        "count" => (int) $row[6],
        "distance" => $row[7] === null ? 0 : (int) round($row[7]),
        "future" => $row[8],
        "mode" => $row[9],
    ];
}

// List of all airports
$sql = "SELECT DISTINCT a.apid, x, y, name, iata, icao, city, country, timezone, dst, count(name) AS visits, IF(MIN(src_date) > NOW(), 'Y', 'N') AS future
    FROM flights AS f, airports AS a
    WHERE (f.src_apid = a.apid OR f.dst_apid = a.apid) AND f.uid = ?
    $filter
    GROUP BY a.apid, x, y, name, icao, city, country, timezone, dst
    ORDER BY visits ASC
";

$sth = $dbh->prepare($sql);
if (!$sth->execute([$uid])) {
    die('Error;Database error.');
}

$airports = [];
foreach ($sth as $row) {
    $airports[] = format_airport_data($row) + [
        "name" => $row["name"],
        "city" => $row["city"],
        "country" => $row["country"],
        "count" => (int) $row["visits"],
        "formatted" => format_airport($row),
        "future" => $row["future"],
    ];
}

$result = [
    "stats" => $stats,
    "flights" => $flights,
    "airports" => $airports,
    "trips" => [],
    "airlines" => [],
    "airlines_all" => true,
    "years" => [],
    "modes" => [],
    "classes" => [],
];

// When running for the first time, load up possible filter settings for this user
if ($init == "true") {
    $lists = loadFilter(
        $dbh,
        $uid,
        $trid,
        $logged_in,
        $_POST["year"] ?? null,
        $_POST["alid"] ?? null,
        $_POST["fmode"] ?? null,
        $_POST["class"] ?? null
    );
    $result = array_merge($result, $lists);
}

header("Content-Type: application/json; charset=utf-8");
echo json_encode($result);
