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

// The session cookie is SameSite=Strict, except while a flow that leaves the site
// and comes back again (linking a TripIt account) is under way. This is how long
// such a flow may take before the cookie goes back to Strict anyway.
const OF_SESSION_RELAXED_LIFETIME = 60 * 30; // 30 minutes
const OF_SESSION_RELAXED_KEY = "samesite_relaxed_until";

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
    $presented = $_COOKIE[session_name()] ?? null;
    session_start();

    if ($samesite !== "Strict") {
        // PHP only sends the session cookie when it creates a session. A browser that
        // already has one keeps the attributes it was first given, so a page that needs
        // a different policy from the rest of the site has to send the cookie again.
        if ($presented !== null && $presented === session_id()) {
            of_session_send_cookie($samesite);
        }
        // Remember that the cookie is relaxed, so that it does not stay that way
        $_SESSION[OF_SESSION_RELAXED_KEY] = time() + OF_SESSION_RELAXED_LIFETIME;
    } elseif (of_session_relaxed_is_over($_SESSION[OF_SESSION_RELAXED_KEY] ?? null, time())) {
        if (of_session_send_cookie("Strict")) {
            unset($_SESSION[OF_SESSION_RELAXED_KEY]);
        }
    }
}

/**
 * Whether a relaxed session cookie is due to go back to Strict.
 *
 * @param mixed $until What a page that relaxed the cookie stored in the session, or null.
 * @param int $now The current time.
 * @return bool
 */
function of_session_relaxed_is_over($until, int $now): bool {
    return $until !== null && $now >= (int) $until;
}

/**
 * The flow that needed the relaxed cookie has come back: have the next ordinary
 * page return the cookie to Strict.
 *
 * The page the other site sends the user back to cannot do that itself when it
 * answers with a redirect. The navigation was started by the other site, so the
 * browser would not send a Strict cookie with the redirected request either, and
 * the user would arrive logged out.
 */
function of_session_relaxed_done(): void {
    $_SESSION[OF_SESSION_RELAXED_KEY] = 0;
}

/**
 * Send the cookie of the current session again, with the given SameSite policy.
 *
 * @param string $samesite SameSite policy ("Strict" or "Lax").
 * @return bool Whether the cookie could still be sent.
 */
function of_session_send_cookie(string $samesite): bool {
    if (headers_sent()) {
        return false;
    }
    $params = of_session_cookie_params($samesite);
    return setcookie(session_name(), session_id(), [
        "expires" => time() + $params["lifetime"],
        "path" => $params["path"],
        "secure" => $params["secure"],
        "httponly" => $params["httponly"],
        "samesite" => $params["samesite"],
    ]);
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
