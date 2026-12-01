<?php

require_once __DIR__ . "/tripit_api.php";
require_once __DIR__ . "/db_pdo.php";

// TripIt is optional. Keep the rest of the app (and the status endpoint) working
// when an install has not created php/secrets.php.
$tripit_secrets_file = __DIR__ . "/secrets.php";
if (is_readable($tripit_secrets_file)) {
    require_once $tripit_secrets_file;
}

$tripit_api_url = "https://api.tripit.com";

require_once __DIR__ . "/tripit_urls.php";

/**
 * Validates that a user has a valid linked TripIt account.  If not, redirect the user to
 * rendezvous start.
 * @param $dbh PDO Database handle
 * @param $uid int User ID
 * @return array|null Tokens if linked, redirection if not.
 */
function require_tripit_link($dbh, $uid) {
    $tripit_tokens = get_request_tokens($dbh, $uid);
    if ($tripit_tokens == null) {
        header("Location: /php/tripit_rendezvous.php");
        exit();
    } else {
        return $tripit_tokens;
    }
}

/**
 * @param $dbh PDO Database handle
 * @param $uid int User ID
 * @return array|null Tokens if linked, null if not.
 */
function get_request_tokens($dbh, $uid) {
    try {
        // SELECT * keeps this working for installs that have not yet run the
        // profile-column migration; missing keys are treated as null below.
        $sql = "SELECT * FROM tripit_tokens WHERE uid = ? AND active = 'Y'";
        $sth = $dbh->prepare($sql);
        $sth->execute([$uid]);
    } catch (PDOException $e) {
        die("Internal error.");
    }

    if ($sth->rowCount()) {
        // User has a token.
        $row = $sth->fetch();
        return [
            "token" => $row["auth_token"],
            "secret" => $row["auth_token_secret"],
            "display_name" => $row["display_name"] ?? null,
            "screen_name" => $row["screen_name"] ?? null,
            "profile_fetched_at" => $row["profile_fetched_at"] ?? null,
            "profile_attempted_at" => $row["profile_attempted_at"] ?? null,
        ];
    } else {
        return null;
    }
}

/**
 * Deactivate every TripIt link for a user.
 *
 * @param PDO $dbh
 * @param int $uid
 * @return void
 */
function tripit_deactivate_tokens($dbh, $uid) {
    $sth = $dbh->prepare("UPDATE tripit_tokens SET active='N' WHERE uid = ?");
    $sth->execute([$uid]);
}

/**
 * Handle TripIt error responses in potentially a user-friendly way.  Does nothing if it can't handle it.
 *
 * @param $response string Error response body from TripIt
 */
function handle_tripit_response($response) {
    global $dbh;

    if (strpos($response, "<detailed_error_code>106.1</detailed_error_code>") !== false) {
        # 106.1 - Token invalid.  Ask user to rendezvous again.

        # This shouldn't happen, but let's be paranoid.
        $uid = $_SESSION["uid"];
        if (!$uid || empty($uid)) {
            print _("Not logged in, aborting");
            exit();
        }

        # Disable the old tokens.
        tripit_deactivate_tokens($dbh, $uid);

        header("Location: /php/tripit_rendezvous.php");
        exit();
    }
}
