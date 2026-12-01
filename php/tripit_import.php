<?php

require_once __DIR__ . "/locale.php";
require_once __DIR__ . "/tripit_common.php";
require_once __DIR__ . "/tripit_segments.php";

header("Content-Type: application/json; charset=utf-8");
header("Cache-Control: no-store");

function tripit_import_json($data, $status = 200) {
    http_response_code($status);
    echo json_encode($data);
    exit();
}

function tripit_import_error($message, $extra = array()) {
    tripit_import_json(array_merge(array(
        "ok" => false,
        "configured" => true,
        "linked" => true,
        "needs_relink" => false,
        "message" => $message,
        "retryable" => false,
        "rate_limited" => false,
    ), $extra));
}

if (!tripit_is_configured()) {
    tripit_import_json(array(
        "ok" => true,
        "configured" => false,
        "linked" => false,
        "needs_relink" => false,
        "past" => false,
        "page" => 1,
        "max_page" => 1,
        "trips" => array(),
        "error" => null,
    ));
}

$uid = $_SESSION["uid"] ?? null;
if (!$uid) {
    tripit_import_json(array("ok" => false, "message" => "Not logged in."), 401);
}

$tokens = get_request_tokens($dbh, $uid);
if ($tokens === null) {
    tripit_import_json(array(
        "ok" => true,
        "configured" => true,
        "linked" => false,
        "needs_relink" => false,
        "past" => false,
        "page" => 1,
        "max_page" => 1,
        "trips" => array(),
        "error" => null,
    ));
}

$past_request = isset($_GET["past"]) && (string) $_GET["past"] === "1";
$page = isset($_GET["page"]) ? (int) $_GET["page"] : 1;
if ($page < 1) {
    $page = 1;
}
if ($page > 10000) {
    $page = 10000;
}

$oauth_credential = new OAuthConsumerCredential(
    $tripit_app_id,
    $tripit_app_secret,
    $tokens["token"],
    $tokens["secret"]
);
$tripit = new TripIt($oauth_credential, $tripit_api_url);

$trips = null;
$parse_error = null;
try {
    $trips = $tripit->list_trip(array(
        "traveler" => "true",
        "include_objects" => "true",
        "past" => $past_request ? "true" : "false",
        "page_num" => $page,
    ));
} catch (Exception $e) {
    $parse_error = $e;
}

$http_code = (int) ($tripit->http_code ?? 0);
$body = (string) ($tripit->response ?? "");

if ($http_code === 401 || strpos($body, "<detailed_error_code>106.1</detailed_error_code>") !== false) {
    tripit_deactivate_tokens($dbh, $uid);
    tripit_import_error("Your TripIt link has expired. Reconnect TripIt.", array(
        "linked" => false,
        "needs_relink" => true,
    ));
}

if ($http_code === 403) {
    tripit_import_error("Your TripIt account is not confirmed yet. Confirm it by email, then try again.");
}

if ($http_code === 409) {
    tripit_import_error("TripIt is busy right now. Try again in a minute.", array(
        "retryable" => true,
        "rate_limited" => true,
    ));
}

if ($http_code >= 500 || $http_code === 0) {
    tripit_import_error("Could not reach TripIt. Try again later.", array(
        "retryable" => true,
    ));
}

if ($parse_error !== null || !is_object($trips)) {
    error_log("TripIt import: parse failure for user $uid: " . ($parse_error ? $parse_error->getMessage() : "no response"));
    tripit_import_error("Could not read TripIt's response. Try again later.", array(
        "retryable" => true,
    ));
}

if ($http_code !== 200) {
    error_log("TripIt import: unexpected HTTP $http_code for user $uid");
    tripit_import_error("Could not load TripIt trips. Try again later.", array(
        "retryable" => true,
    ));
}

if (isset($trips->Error)) {
    error_log("TripIt import: TripIt returned an application error for user $uid");
    tripit_import_error("TripIt returned an error. Try again later.", array(
        "retryable" => true,
    ));
}

$max_page = isset($trips->max_page) ? (int) $trips->max_page : 1;
if ($max_page < 1) {
    $max_page = 1;
}
$response_page = isset($trips->page_num) ? (int) $trips->page_num : $page;

$segments_by_trip = tripit_group_segments($trips);
$out_trips = array();

if (isset($trips->Trip)) {
    foreach ($trips->Trip as $trip) {
        $trip_id = (string) $trip->id;
        $segments = array();
        if (isset($segments_by_trip[$trip_id])) {
            foreach ($segments_by_trip[$trip_id] as $segment) {
                $segments[] = tripit_segment_to_flight($dbh, $uid, $segment, $trip_id, true);
            }
        }

        $relative_url = isset($trip->relative_url) ? (string) $trip->relative_url : "";
        $url = "";
        if ($relative_url !== "") {
            $url = "https://www.tripit.com" . ($relative_url[0] === "/" ? "" : "/") . $relative_url;
        }

        $out_trips[] = array(
            "id" => $trip_id,
            "name" => isset($trip->display_name) ? (string) $trip->display_name : "",
            "start_date" => isset($trip->start_date) ? (string) $trip->start_date : "",
            "url" => $url,
            "segments" => $segments,
        );
    }
}

usort($out_trips, function ($a, $b) {
    return strcmp($a["start_date"], $b["start_date"]);
});
if ($past_request) {
    $out_trips = array_reverse($out_trips);
}

tripit_import_json(array(
    "ok" => true,
    "configured" => true,
    "linked" => true,
    "needs_relink" => false,
    "past" => $past_request,
    "page" => $response_page,
    "max_page" => $max_page,
    "trips" => $out_trips,
    "error" => null,
));
