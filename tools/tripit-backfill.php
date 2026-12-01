#!/usr/bin/env php
<?php

/**
 * Backfill tripit_imported mappings for flights imported before the mapping
 * table existed (or before the mobile importer started sending segment ids).
 *
 * Usage:
 *   php tools/tripit-backfill.php             # all linked users
 *   php tools/tripit-backfill.php --uid=123   # one user
 *   php tools/tripit-backfill.php --dry-run   # report only, write nothing
 *
 * The script only maps existing flights; it never creates new ones. For each
 * TripIt segment it finds the matching flight, preferring an exact flight-number
 * match and falling back to the legacy date + route + direction check when that
 * points at exactly one flight.
 */

if (PHP_SAPI !== "cli") {
    fwrite(STDERR, "This script must be run from the command line.\n");
    exit(1);
}

// helper.php -> locale.php starts a session; keep that harmless under CLI.
ini_set("session.use_cookies", "0");
ini_set("session.save_path", sys_get_temp_dir());
$_SERVER["SCRIPT_NAME"] = "/php/tripit-backfill.php";
$_SERVER["HTTP_ACCEPT_LANGUAGE"] = "en_US";
$_GET = array();

require_once __DIR__ . "/../php/tripit_common.php";
require_once __DIR__ . "/../php/tripit_segments.php";

$options = getopt("", array("uid:", "dry-run"));
$only_uid = isset($options["uid"]) ? (int) $options["uid"] : null;
$dry_run = isset($options["dry-run"]);

if (!tripit_is_configured()) {
    fwrite(STDERR, "TripIt is not configured (php/secrets.php is missing or empty).\n");
    exit(1);
}

try {
    $dbh->query("SELECT 1 FROM tripit_imported LIMIT 1");
} catch (PDOException $e) {
    fwrite(STDERR, "The tripit_imported table is missing; run sql/upgrade-tripit-imported.sql first.\n");
    exit(1);
}

$sql = "SELECT uid, auth_token, auth_token_secret FROM tripit_tokens WHERE active = 'Y'";
if ($only_uid !== null) {
    $sql .= " AND uid = ?";
    $sth = $dbh->prepare($sql);
    $sth->execute(array($only_uid));
} else {
    $sth = $dbh->query($sql);
}
$users = $sth->fetchAll(PDO::FETCH_ASSOC);

echo "TripIt backfill" . ($dry_run ? " (dry run)" : "") . "\n";
echo "Users with an active link: " . count($users) . "\n";

$total_matched = 0;
$total_ambiguous = 0;
$total_unmatched = 0;
$failed = false;

foreach ($users as $user) {
    $uid = (int) $user["uid"];
    $credential = new OAuthConsumerCredential(
        $tripit_app_id,
        $tripit_app_secret,
        $user["auth_token"],
        $user["auth_token_secret"]
    );
    $tripit = new TripIt($credential, $tripit_api_url);

    $matched = 0;
    $ambiguous = 0;
    $unmatched = 0;
    $segments_seen = 0;
    $aborted = false;

    foreach (array(false, true) as $past) {
        if ($aborted) {
            break;
        }
        $page = 1;
        do {
            try {
                $trips = $tripit->list_trip(array(
                    "traveler" => "true",
                    "include_objects" => "true",
                    "past" => $past ? "true" : "false",
                    "page_num" => $page,
                ));
            } catch (Exception $e) {
                fwrite(STDERR, "  uid $uid: could not fetch TripIt trips: " . $e->getMessage() . "\n");
                $aborted = true;
                $failed = true;
                break;
            }

            $http_code = (int) ($tripit->http_code ?? 0);
            $body = (string) ($tripit->response ?? "");
            if ($http_code === 401 || strpos($body, "<detailed_error_code>106.1</detailed_error_code>") !== false) {
                fwrite(STDERR, "  uid $uid: TripIt link is no longer valid; deactivating.\n");
                tripit_deactivate_tokens($dbh, $uid);
                $aborted = true;
                $failed = true;
                break;
            }
            if ($http_code >= 400 || $http_code === 0) {
                fwrite(STDERR, "  uid $uid: TripIt returned HTTP $http_code; skipping.\n");
                $aborted = true;
                $failed = true;
                break;
            }

            $all_segments = tripit_group_segments($trips);
            if (isset($trips->Trip)) {
                foreach ($trips->Trip as $trip) {
                    $trip_id = (string) $trip->id;
                    if (!isset($all_segments[$trip_id])) {
                        continue;
                    }
                    foreach ($all_segments[$trip_id] as $segment) {
                        $segments_seen++;
                        $flight = tripit_segment_to_flight($dbh, $uid, $segment, $trip_id, !$dry_run);
                        if ($flight["valid"] && $flight["duplicate"] && $flight["fid"] !== null) {
                            $matched++;
                        } elseif ($flight["valid"] && $flight["ambiguous"]) {
                            $ambiguous++;
                        } else {
                            $unmatched++;
                        }
                    }
                }
            }

            $max_page = isset($trips->max_page) ? (int) $trips->max_page : 1;
            $page++;
            if ($page <= $max_page) {
                usleep(300000);
            }
        } while ($page <= $max_page && $page <= 200);
    }

    $total_matched += $matched;
    $total_ambiguous += $ambiguous;
    $total_unmatched += $unmatched;

    $status = $aborted ? "aborted" : "ok";
    echo "uid $uid: $status, segments=$segments_seen, matched=$matched, ambiguous=$ambiguous, unmatched=$unmatched\n";
    usleep(300000);
}

echo "Total: matched=$total_matched, ambiguous=$total_ambiguous, unmatched=$total_unmatched\n";
if ($dry_run) {
    echo "Dry run: no mappings were written.\n";
}
if ($failed) {
    exit(1);
}
exit(0);
