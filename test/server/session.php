<?php

include_once dirname(__FILE__) . '/config.php';
require_once dirname(__FILE__) . '/../../php/session.php';

/**
 * Login sessions are persistent and hardened: long-lived, HttpOnly, Secure on
 * HTTPS (including TLS-terminating proxies), and SameSite.
 */
class SessionCookieParamsTest extends UnitTestCase {
    public function test() {
        $http = of_session_cookie_params("Strict", ["REQUEST_SCHEME" => "http"]);
        $this->assertSame(OF_SESSION_LIFETIME, $http["lifetime"]);
        $this->assertGreaterThanOrEqual(
            60 * 60 * 24 * 30,
            $http["lifetime"],
            "session cookie lasts at least 30 days"
        );
        $this->assertTrue($http["httponly"]);
        $this->assertSame("Strict", $http["samesite"]);
        $this->assertSame("/", $http["path"]);
        $this->assertFalse($http["secure"]);

        // Direct TLS.
        $https = of_session_cookie_params("Lax", ["HTTPS" => "on"]);
        $this->assertTrue($https["secure"]);
        $this->assertSame("Lax", $https["samesite"]);

        // TLS terminated by a reverse proxy such as Cloudflare.
        $proxied = of_session_cookie_params("Strict", [
            "HTTP_X_FORWARDED_PROTO" => "https, http",
        ]);
        $this->assertTrue($proxied["secure"]);
    }
}

class SessionHttpsDetectionTest extends UnitTestCase {
    public function test() {
        $this->assertFalse(of_session_is_https([]));
        $this->assertFalse(of_session_is_https(["HTTPS" => "off"]));
        $this->assertTrue(of_session_is_https(["HTTPS" => "on"]));
        $this->assertTrue(of_session_is_https(["REQUEST_SCHEME" => "https"]));
        $this->assertFalse(
            of_session_is_https(["HTTP_X_FORWARDED_PROTO" => "http"])
        );
        $this->assertTrue(
            of_session_is_https(["HTTP_X_FORWARDED_PROTO" => "https"])
        );
    }
}

/**
 * A relaxed cookie goes back to Strict when the flow that needed it has come
 * back, or when that flow has taken too long, but not before.
 */
class SessionRelaxedCookieIsOverTest extends UnitTestCase {
    public function test() {
        $now = 1700000000;
        $this->assertFalse(of_session_relaxed_is_over(null, $now), "cookie was never relaxed");
        $this->assertFalse(
            of_session_relaxed_is_over($now + OF_SESSION_RELAXED_LIFETIME, $now),
            "flow has just left the site"
        );
        $this->assertFalse(of_session_relaxed_is_over($now + 1, $now), "flow is still under way");
        $this->assertTrue(of_session_relaxed_is_over($now, $now), "flow took too long");
        $this->assertTrue(of_session_relaxed_is_over(0, $now), "flow has come back");
    }
}

/**
 * The TripIt link flow leaves the site and comes back by a cross-site
 * navigation, which a Strict cookie is not sent with. A browser that already
 * holds the session cookie must be given it again as Lax before leaving. It
 * gets it back as Strict from the page it lands on after the callback, not from
 * the callback itself: that answers with a redirect, and a Strict cookie would
 * not be sent with the redirected request either.
 */
class SessionCookieReissuedForTripItCase extends WebTestCase {
    public function test() {
        global $webroot;

        // First visit creates the session, with the site-wide Strict policy
        $this->post($webroot . "php/map.php", []);
        $first = (string) $this->lastHeader("Set-Cookie");
        $this->assertStringContainsString("SameSite=Strict", $first);
        $this->assertSame(1, preg_match('/PHPSESSID=([^;]+)/', $first, $match));
        $sessionId = $match[1];

        // An ordinary page does not send the cookie again
        $this->post($webroot . "php/map.php", []);
        $this->assertSame("", (string) $this->lastHeader("Set-Cookie"));

        // Leaving for TripIt: same session, now Lax
        $this->get($webroot . "php/tripit_rendezvous_start.php");
        $leaving = (string) $this->lastHeader("Set-Cookie");
        $this->assertStringContainsString("PHPSESSID=" . $sessionId, $leaving);
        $this->assertStringContainsString("SameSite=Lax", $leaving);

        // An ordinary page meanwhile, eg. in another tab, leaves the cookie alone
        $this->post($webroot . "php/map.php", []);
        $this->assertSame("", (string) $this->lastHeader("Set-Cookie"));

        // Coming back: same session, and not Strict yet
        $this->get($webroot . "php/tripit_link.php");
        $back = (string) $this->lastHeader("Set-Cookie");
        $this->assertStringContainsString("PHPSESSID=" . $sessionId, $back);
        $this->assertStringContainsString("SameSite=Lax", $back);

        // The page the user lands on: same session, Strict again
        $this->post($webroot . "php/map.php", []);
        $landed = (string) $this->lastHeader("Set-Cookie");
        $this->assertStringContainsString("PHPSESSID=" . $sessionId, $landed);
        $this->assertStringContainsString("SameSite=Strict", $landed);

        // ...and that is the end of it
        $this->post($webroot . "php/map.php", []);
        $this->assertSame("", (string) $this->lastHeader("Set-Cookie"));
    }
}
