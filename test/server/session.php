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
