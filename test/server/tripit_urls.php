<?php

include_once dirname(__FILE__) . '/config.php';
require_once dirname(__FILE__) . '/../../php/tripit_urls.php';

/**
 * Pure URL/config helpers; no database is needed for these tests.
 */
abstract class TripitUrlsTestCase extends UnitTestCase {
    protected function setUp(): void {
        parent::setUp();
        unset($GLOBALS['tripit_callback_url']);
    }

    protected function tearDown(): void {
        unset($GLOBALS['tripit_callback_url']);
        parent::tearDown();
    }
}

class TripitCallbackUrlTest extends TripitUrlsTestCase {
    public function test() {
        $this->assertSame(
            'http://localhost:8007/php/tripit_link.php',
            tripit_callback_url(array(
                'HTTP_HOST' => 'localhost:8007',
                'REQUEST_SCHEME' => 'http',
            ))
        );

        $this->assertSame(
            'https://openflights.org/php/tripit_link.php',
            tripit_callback_url(array(
                'HTTP_HOST' => 'openflights.org',
                'HTTPS' => 'on',
            ))
        );

        $this->assertSame(
            'https://example.com/php/tripit_link.php',
            tripit_callback_url(array(
                'HTTP_X_FORWARDED_HOST' => 'example.com',
                'HTTP_X_FORWARDED_PROTO' => 'https',
            ))
        );

        $this->assertSame(
            'https://example.com:8443/php/tripit_link.php',
            tripit_callback_url(array(
                'SERVER_NAME' => 'example.com',
                'SERVER_PORT' => '8443',
                'HTTPS' => 'on',
            ))
        );

        $this->assertSame(
            'https://example.com/php/tripit_link.php',
            tripit_callback_url(array(
                'SERVER_NAME' => 'example.com',
                'SERVER_PORT' => '443',
                'HTTPS' => 'on',
            ))
        );

        $this->assertSame(
            'http://example.com/php/tripit_link.php',
            tripit_callback_url(array(
                'SERVER_NAME' => 'example.com',
                'SERVER_PORT' => '80',
                'REQUEST_SCHEME' => 'http',
            ))
        );

        // A path in the Host header must not make it into the callback.
        $this->assertSame(
            '',
            tripit_callback_url(array('HTTP_HOST' => 'evil.example/path'))
        );
        $this->assertSame('', tripit_callback_url(array()));

        $GLOBALS['tripit_callback_url'] = 'https://tunnel.example/php/tripit_link.php';
        $this->assertSame(
            'https://tunnel.example/php/tripit_link.php',
            tripit_callback_url(array('HTTP_HOST' => 'localhost:8007'))
        );
    }
}

class TripitAuthorizeUrlTest extends TripitUrlsTestCase {
    public function test() {
        $url = tripit_authorize_url(
            'request-token',
            'request-secret',
            'https://example.com/php/tripit_link.php'
        );
        $parts = parse_url($url);
        $this->assertSame('https', $parts['scheme']);
        $this->assertSame('www.tripit.com', $parts['host']);
        $this->assertSame('/oauth/authorize', $parts['path']);

        parse_str($parts['query'], $query);
        $this->assertSame('request-token', $query['oauth_token']);
        $this->assertSame('request-secret', $query['oauth_token_secret']);
        $this->assertSame(
            'https://example.com/php/tripit_link.php',
            $query['oauth_callback']
        );
        $this->assertSame('1', $query['is_sign_in']);
    }
}

class TripitSafeReturnPathTest extends TripitUrlsTestCase {
    public function test() {
        $this->assertSame('/mobile/', tripit_safe_return_path('/mobile/'));
        $this->assertSame(
            '/mobile/?a=1',
            tripit_safe_return_path('/mobile/?a=1')
        );
        $this->assertSame(
            '/php/tripit_list_trips.php',
            tripit_safe_return_path('//evil.example')
        );
        $this->assertSame(
            '/php/tripit_list_trips.php',
            tripit_safe_return_path('https://evil.example')
        );
        $this->assertSame(
            '/php/tripit_list_trips.php',
            tripit_safe_return_path('/\\evil.example')
        );
        $this->assertSame(
            '/php/tripit_list_trips.php',
            tripit_safe_return_path("/mobile/\r\nX: y")
        );
        $this->assertSame(
            '/default',
            tripit_safe_return_path(null, '/default')
        );
    }
}

class TripitConfiguredTest extends TripitUrlsTestCase {
    public function test() {
        $this->assertFalse(tripit_is_configured());

        $GLOBALS['tripit_app_id'] = '[YOUR-ID]';
        $GLOBALS['tripit_app_secret'] = '[YOUR-APP-SECRET]';
        $this->assertFalse(tripit_is_configured());

        $GLOBALS['tripit_app_id'] = 'app-id';
        $GLOBALS['tripit_app_secret'] = 'app-secret';
        $this->assertTrue(tripit_is_configured());

        unset($GLOBALS['tripit_app_id'], $GLOBALS['tripit_app_secret']);
    }
}
