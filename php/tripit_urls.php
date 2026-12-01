<?php

/**
 * Pure TripIt URL/config helpers.
 *
 * This file must not touch the database or the session so it can be unit
 * tested and reused from both web endpoints and CLI scripts.
 */

/**
 * Whether this install has usable TripIt app credentials.
 *
 * @return bool
 */
function tripit_is_configured() {
    global $tripit_app_id, $tripit_app_secret;
    return !empty($tripit_app_id) && !empty($tripit_app_secret)
        && $tripit_app_id !== "[YOUR-ID]"
        && $tripit_app_secret !== "[YOUR-APP-SECRET]";
}

/**
 * Validate a post-OAuth return path.
 *
 * Only same-origin absolute paths are allowed, so the callback cannot be turned
 * into an open redirect.
 *
 * @param mixed $path
 * @param string $default
 * @return string
 */
function tripit_safe_return_path($path, $default = "/php/tripit_list_trips.php") {
    if (!is_string($path) || $path === "") {
        return $default;
    }
    if ($path[0] !== "/" || substr($path, 0, 2) === "//") {
        return $default;
    }
    if (strpos($path, "\\") !== false || preg_match('/[\r\n]/', $path)) {
        return $default;
    }
    return $path;
}

/**
 * Append query parameters to a URL that is known to be a local path.
 *
 * @param string $url
 * @param array $params
 * @return string
 */
function tripit_append_query($url, $params) {
    $separator = strpos($url, "?") === false ? "?" : "&";
    return $url . $separator . http_build_query($params);
}

/**
 * Determine the request scheme, honouring a reverse proxy.
 *
 * @param array $server
 * @return string "http" or "https"
 */
function tripit_request_scheme($server) {
    if (!empty($server["HTTP_X_FORWARDED_PROTO"])) {
        $proto = strtolower(trim(explode(",", $server["HTTP_X_FORWARDED_PROTO"])[0]));
        if ($proto === "https" || $proto === "http") {
            return $proto;
        }
    }
    if (!empty($server["HTTPS"]) && strtolower((string) $server["HTTPS"]) !== "off") {
        return "https";
    }
    if (!empty($server["REQUEST_SCHEME"])) {
        $scheme = strtolower((string) $server["REQUEST_SCHEME"]);
        if ($scheme === "https" || $scheme === "http") {
            return $scheme;
        }
    }
    return "http";
}

/**
 * Build the absolute OAuth callback URL.
 *
 * Prefer the request Host header (which includes a non-default port) over
 * SERVER_NAME, which is often empty behind nginx. Set $tripit_callback_url in
 * php/secrets.php to override this, e.g. when using a public HTTPS tunnel for
 * local development.
 *
 * @param array|null $server Defaults to $_SERVER
 * @return string Absolute URL, or "" when no safe host is available
 */
function tripit_callback_url($server = null) {
    global $tripit_callback_url;
    if (!empty($tripit_callback_url)) {
        return $tripit_callback_url;
    }

    if ($server === null) {
        $server = $_SERVER;
    }

    $host = "";
    foreach (array("HTTP_X_FORWARDED_HOST", "HTTP_HOST") as $key) {
        if (!empty($server[$key])) {
            $host = trim(explode(",", (string) $server[$key])[0]);
            break;
        }
    }

    $scheme = tripit_request_scheme($server);
    if ($host === "" && !empty($server["SERVER_NAME"])) {
        $host = (string) $server["SERVER_NAME"];
        $port = (string) ($server["SERVER_PORT"] ?? "");
        if ($port !== "" && !(($scheme === "https" && $port === "443") || ($scheme === "http" && $port === "80"))) {
            $host .= ":" . $port;
        }
    }

    $host = trim($host);
    // Hostnames, IPv4, bracketed IPv6 and an optional port. Reject anything
    // that could inject a path, userinfo or CRLF into the callback URL.
    if ($host === "" || !preg_match('/^[A-Za-z0-9.\-\[\]:]+$/', $host)) {
        return "";
    }

    return $scheme . "://" . $host . "/php/tripit_link.php";
}

/**
 * Build the TripIt authorize URL for a request token.
 *
 * @param string $token
 * @param string $secret
 * @param string $callback
 * @return string
 */
function tripit_authorize_url($token, $secret, $callback) {
    return "https://www.tripit.com/oauth/authorize?" . http_build_query(array(
        "oauth_token" => $token,
        "oauth_token_secret" => $secret,
        "oauth_callback" => $callback,
        // Ask TripIt for the sign-in form instead of the create-account dialog.
        "is_sign_in" => "1",
    ));
}
