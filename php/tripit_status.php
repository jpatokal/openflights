<?php

require_once __DIR__ . "/locale.php";
require_once __DIR__ . "/tripit_common.php";

header("Content-Type: application/json; charset=utf-8");
header("Cache-Control: no-store");

function tripit_status_json($data, $status = 200) {
    http_response_code($status);
    echo json_encode($data);
    exit();
}

if (!tripit_is_configured()) {
    tripit_status_json(array(
        "ok" => true,
        "configured" => false,
        "linked" => false,
        "display_name" => "",
        "profile_pending" => false,
        "needs_relink" => false,
    ));
}

$uid = $_SESSION["uid"] ?? null;
if (!$uid) {
    tripit_status_json(array("ok" => false, "message" => "Not logged in."), 401);
}

$method = $_SERVER["REQUEST_METHOD"] ?? "GET";
if ($method === "POST") {
    $action = $_POST["action"] ?? "";
    if ($action !== "unlink") {
        tripit_status_json(array("ok" => false, "message" => "Unknown action."), 400);
    }

    tripit_deactivate_tokens($dbh, $uid);
    unset($_SESSION["tripit_rendezvous"]);
    tripit_status_json(array(
        "ok" => true,
        "configured" => true,
        "linked" => false,
        "display_name" => "",
        "profile_pending" => false,
        "needs_relink" => false,
    ));
}

$tokens = get_request_tokens($dbh, $uid);
$display_name = $tokens !== null ? trim((string) ($tokens["display_name"] ?? "")) : "";
$profile_pending = false;
if ($tokens !== null && $display_name === "") {
    $attempted = $tokens["profile_attempted_at"] ?? null;
    // Retry a failed/empty profile lookup after a day, not on every focus.
    $profile_pending = empty($attempted) || strtotime($attempted) < time() - 86400;
}
tripit_status_json(array(
    "ok" => true,
    "configured" => true,
    "linked" => $tokens !== null,
    "display_name" => $display_name,
    "profile_pending" => $profile_pending,
    "needs_relink" => false,
));
