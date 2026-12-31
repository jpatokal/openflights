<?php

/**
 * Shared session configuration for every authenticated entry point.
 *
 * The default PHP session cookie is a browser-session cookie whose server-side
 * data is garbage-collected after 24 minutes of inactivity. That logs users
 * out far too quickly. We persist the login for 30 days and add the standard
 * cookie hardening flags (HttpOnly, Secure when on HTTPS, SameSite).
 */

const OF_SESSION_LIFETIME = 60 * 60 * 24 * 30; // 30 days

/**
 * Determine whether a request arrived over HTTPS, honouring reverse proxies
 * such as Cloudflare or a TLS-terminating nginx.
 *
 * @param array $server The $_SERVER array (or a test double).
 * @return bool
 */
function of_session_is_https(array $server): bool {
    if (!empty($server["HTTP_X_FORWARDED_PROTO"])) {
        $proto = strtolower(trim(explode(",", (string) $server["HTTP_X_FORWARDED_PROTO"])[0]));
        if ($proto === "https") {
            return true;
        }
        if ($proto === "http") {
            return false;
        }
    }
    if (!empty($server["HTTPS"]) && strtolower((string) $server["HTTPS"]) !== "off") {
        return true;
    }
    if (!empty($server["REQUEST_SCHEME"])) {
        return strtolower((string) $server["REQUEST_SCHEME"]) === "https";
    }

    return false;
}

/**
 * Build the session cookie parameters.
 *
 * @param string $samesite SameSite policy ("Strict" or "Lax").
 * @param array|null $server Optional $_SERVER override for tests.
 * @return array
 */
function of_session_cookie_params(string $samesite, ?array $server = null): array {
    if ($server === null) {
        $server = $_SERVER;
    }

    return [
        "lifetime" => OF_SESSION_LIFETIME,
        "path" => "/",
        "secure" => of_session_is_https($server),
        "httponly" => true,
        "samesite" => $samesite,
    ];
}

/**
 * Start a hardened, long-lived PHP session.
 *
 * @param string $samesite SameSite policy ("Strict" or "Lax").
 */
function of_session_start(string $samesite = "Strict"): void {
    // Keep server-side session data for as long as the cookie may live.
    ini_set("session.gc_maxlifetime", (string) OF_SESSION_LIFETIME);
    ini_set("session.use_strict_mode", "1");
    ini_set("session.use_only_cookies", "1");
    session_set_cookie_params(of_session_cookie_params($samesite));
    session_start();
}

/**
 * Destroy the current session and expire its cookie.
 */
function of_session_destroy(): void {
    $_SESSION = [];

    if (ini_get("session.use_cookies")) {
        $params = session_get_cookie_params();
        setcookie(session_name(), "", [
            "expires" => time() - 42000,
            "path" => $params["path"],
            "domain" => $params["domain"],
            "secure" => $params["secure"],
            "httponly" => $params["httponly"],
            "samesite" => $params["samesite"] ?? "Strict",
        ]);
    }

    session_destroy();
}
