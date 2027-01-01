<?php
// This is where TripIt sends the user back: a cross-site navigation, which only a
// Lax session cookie is sent with. tripit_rendezvous_start.php relaxed the cookie
// for that. It stays Lax for the redirect this page answers with, and the page the
// user lands on returns it to the site's Strict policy.
$OF_SAMESITE_LAX = true;

require_once "locale.php";
of_session_relaxed_done();
require_once "db_pdo.php";
require_once "tripit_common.php";

if (!tripit_is_configured()) {
    print _("TripIt is not configured on this server.");
    exit();
}

$uid = $_SESSION["uid"];
if (!$uid || empty($uid)) {
    print _("Session expired. Please try re-linking after logging back in.");
    exit();
}

$rendezvous = $_SESSION["tripit_rendezvous"] ?? null;
$return_path = is_array($rendezvous)
    ? tripit_safe_return_path($rendezvous["return"] ?? null)
    : tripit_safe_return_path(null);
$has_custom_return = is_array($rendezvous)
    && isset($rendezvous["return"])
    && $return_path !== "/php/tripit_list_trips.php";

/**
 * Redirect back to the app with a short, whitelisted reason code, or print the
 * legacy message when this is the classic desktop rendezvous.
 */
function tripit_link_fail($message, $reason, $return_path, $has_custom_return) {
    unset($_SESSION["tripit_rendezvous"]);
    if ($has_custom_return) {
        header("Location: " . tripit_append_query($return_path, array(
            "tripit" => "error",
            "reason" => $reason,
        )));
        exit();
    }
    print $message;
    exit();
}

if (!is_array($rendezvous)) {
    error_log("$uid attempted to rendezvous, but no rendezvous token was found in the session.");
    tripit_link_fail(
        _("Invalid token, giving up."),
        "session",
        $return_path,
        $has_custom_return
    );
}

if (!isset($_GET["oauth_token"]) || empty($_GET["oauth_token"]) || $_GET["oauth_token"] !== $rendezvous["token"]) {
    error_log("$uid attempted to rendezvous, but no token was passed in.");
    tripit_link_fail(
        _("Invalid token, giving up."),
        "token",
        $return_path,
        $has_custom_return
    );
}

// We have the token and secret; attempt to get an access token.
$oauth_credential = new OAuthConsumerCredential(
    $tripit_app_id,
    $tripit_app_secret,
    $rendezvous["token"],
    $rendezvous["secret"]
);
$tripit = new TripIt($oauth_credential, $tripit_api_url);
try {
    $access_token = $tripit->get_access_token();
} catch (Exception $e) {
    error_log("Could not get access token: " . $e);
    tripit_link_fail(
        _("Could not connect to TripIt. Please try again later."),
        "unavailable",
        $return_path,
        $has_custom_return
    );
}

if ($access_token == null || !is_array($access_token)) {
    error_log("$uid attempted to rendezvous, but TripIt said the token was not authorized: " . $access_token);
    tripit_link_fail(
        _("Invalid token, giving up."),
        "denied",
        $return_path,
        $has_custom_return
    );
}

// Make sure it's not the same token as what we already have in the db.
$existing_tripit_tokens = get_request_tokens($dbh, $uid);
if ($existing_tripit_tokens == null || $existing_tripit_tokens["token"] !== $access_token["oauth_token"]) {
    // No tokens or different token; add a new one.

    // Disable any existing TripIt links for this user.
    try {
        tripit_deactivate_tokens($dbh, $uid);
    } catch (PDOException $e) {
        tripit_link_fail(
            _("Failed to disable old TripIt links."),
            "server",
            $return_path,
            $has_custom_return
        );
    }

    // Add the new link.
    try {
        $sth = $dbh->prepare(
            "INSERT INTO tripit_tokens (uid, auth_token, auth_token_secret, active) VALUES(?, ?, ?, 'Y')"
        );
        $sth->execute([$uid, $access_token["oauth_token"], $access_token["oauth_token_secret"]]);
    } catch (PDOException $e) {
        tripit_link_fail(
            _("Failed to link new TripIt account."),
            "server",
            $return_path,
            $has_custom_return
        );
    }
}

unset($_SESSION["tripit_rendezvous"]);

// All good, redirect back to the app (or the legacy listing).
if ($has_custom_return) {
    header("Location: " . tripit_append_query($return_path, array("tripit" => "linked")));
} else {
    header("Location: /php/tripit_list_trips.php");
}
