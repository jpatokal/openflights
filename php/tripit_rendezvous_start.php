<?php

// The TripIt callback is a cross-site top-level navigation. Reissue the session
// cookie as Lax before the user leaves for tripit.com, otherwise a Strict
// cookie would not be sent to tripit_link.php and the rendezvous would be lost.
$OF_SAMESITE_LAX = true;

require_once "locale.php";
require_once "db_pdo.php";
require_once "tripit_common.php";

if (!tripit_is_configured()) {
    print _("TripIt is not configured on this server.");
    exit();
}

$uid = $_SESSION["uid"];
if (!$uid || empty($uid)) {
    print _("Not logged in, aborting");
    exit();
}

$return_path = tripit_safe_return_path($_GET["return"] ?? null);
$callback_url = tripit_callback_url();
if ($callback_url === "") {
    die(_("Could not determine the TripIt callback URL. Set \$tripit_callback_url in php/secrets.php."));
}

$oauth_credential = new OAuthConsumerCredential($tripit_app_id, $tripit_app_secret);

$tripit = new TripIt($oauth_credential, $tripit_api_url);

$tokens = null;
try {
    $tokens = $tripit->get_request_token();
} catch (Exception $e) {
    error_log("Could not get rendezvous tokens: " . $e);
    die(_("Could not connect to TripIt. Please try again later."));
}
if (!is_array($tokens)) {
    error_log("Could not get rendezvous tokens: not an array");
    die(_("Could not connect to TripIt. Please try again later."));
}
$_SESSION["tripit_rendezvous"] = array(
  "token" => $tokens["oauth_token"],
  "secret" => $tokens["oauth_token_secret"],
  "return" => $return_path
);

header(
    "Location: " . tripit_authorize_url(
        $tokens["oauth_token"],
        $tokens["oauth_token_secret"],
        $callback_url
    )
);
