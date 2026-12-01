<?php

require_once __DIR__ . "/locale.php";
require_once __DIR__ . "/tripit_common.php";
require_once __DIR__ . "/tripit_profile_lib.php";

header("Content-Type: application/json; charset=utf-8");
header("Cache-Control: no-store");

function tripit_profile_json($data, $status = 200) {
    http_response_code($status);
    echo json_encode($data);
    exit();
}

function tripit_profile_response($linked, $display_name = "", $screen_name = "", $extra = array()) {
    tripit_profile_json(array_merge(array(
        "ok" => true,
        "configured" => true,
        "linked" => $linked,
        "display_name" => $display_name,
        "screen_name" => $screen_name,
        "profile_pending" => false,
        "needs_relink" => false,
        "error" => null,
    ), $extra));
}

if (!tripit_is_configured()) {
    tripit_profile_json(array(
        "ok" => true,
        "configured" => false,
        "linked" => false,
        "display_name" => "",
        "screen_name" => "",
        "profile_pending" => false,
        "needs_relink" => false,
        "error" => null,
    ));
}

$uid = $_SESSION["uid"] ?? null;
if (!$uid) {
    tripit_profile_json(array("ok" => false, "message" => "Not logged in."), 401);
}

$tokens = get_request_tokens($dbh, $uid);
if ($tokens === null) {
    tripit_profile_response(false);
}

$display_name = trim((string) ($tokens["display_name"] ?? ""));
$screen_name = trim((string) ($tokens["screen_name"] ?? ""));
if ($display_name !== "") {
    tripit_profile_response(true, $display_name, $screen_name);
}

// Claim the profile fetch for this user. This prevents every focus event or
// second tab from hitting TripIt when the profile is unavailable. Retry at most
// once a day.
try {
    $sth = $dbh->prepare(
        "UPDATE tripit_tokens SET profile_attempted_at = NOW()
         WHERE uid = ? AND active = 'Y'
           AND (profile_attempted_at IS NULL OR profile_attempted_at < DATE_SUB(NOW(), INTERVAL 1 DAY))"
    );
    $claimed = $sth->execute([$uid]);
} catch (PDOException $e) {
    error_log("tripit_profile: could not record attempt: " . $e->getMessage());
    $claimed = false;
}

if (!$claimed || $sth->rowCount() === 0) {
    // Another request may have just fetched it; re-read before giving up.
    $tokens = get_request_tokens($dbh, $uid);
    $display_name = trim((string) ($tokens["display_name"] ?? ""));
    $screen_name = trim((string) ($tokens["screen_name"] ?? ""));
    tripit_profile_response($tokens !== null, $display_name, $screen_name);
}

$oauth_credential = new OAuthConsumerCredential(
    $tripit_app_id,
    $tripit_app_secret,
    $tokens["token"],
    $tokens["secret"]
);
$tripit = new TripIt($oauth_credential, $tripit_api_url);

$response = null;
$parse_error = null;
try {
    $response = $tripit->get_profile();
} catch (Exception $e) {
    $parse_error = $e;
}

$http_code = (int) ($tripit->http_code ?? 0);
$body = (string) ($tripit->response ?? "");

if ($http_code === 401 || strpos($body, "<detailed_error_code>106.1</detailed_error_code>") !== false) {
    tripit_deactivate_tokens($dbh, $uid);
    tripit_profile_response(false, "", "", array(
        "needs_relink" => true,
        "error" => "Your TripIt link has expired. Reconnect TripIt.",
    ));
}

if ($http_code !== 200 || $parse_error !== null || !is_object($response) || !isset($response->Profile)) {
    error_log("tripit_profile: could not load profile for user $uid (HTTP $http_code)");
    tripit_profile_response(true, "", "", array(
        "error" => "Could not load your TripIt profile.",
    ));
}

$profile = $response->Profile;
$display_name = tripit_profile_display_name($profile);
$screen_name = tripit_profile_screen_name($profile);

try {
    $sth = $dbh->prepare(
        "UPDATE tripit_tokens SET display_name = ?, screen_name = ?, profile_fetched_at = NOW()
         WHERE uid = ? AND active = 'Y'"
    );
    $sth->execute(array(
        $display_name === "" ? null : $display_name,
        $screen_name === "" ? null : $screen_name,
        $uid,
    ));
} catch (PDOException $e) {
    error_log("tripit_profile: could not store profile for user $uid: " . $e->getMessage());
}

tripit_profile_response(true, $display_name, $screen_name);
