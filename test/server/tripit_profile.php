<?php

include_once dirname(__FILE__) . '/config.php';
require_once dirname(__FILE__) . '/../../php/tripit_profile_lib.php';

/**
 * Pure TripIt Profile parsing; no database is needed.
 */
class TripitProfileDisplayNameTest extends UnitTestCase {
    public function test() {
        $profile = simplexml_load_string(
            '<Profile>
               <screen_name>denmark</screen_name>
               <public_display_name>Andy Denmark</public_display_name>
             </Profile>'
        );
        $this->assertSame('Andy Denmark', tripit_profile_display_name($profile));
        $this->assertSame('denmark', tripit_profile_screen_name($profile));

        $profile = simplexml_load_string(
            '<Profile>
               <first_name>Ada</first_name>
               <last_name>Lovelace</last_name>
               <screen_name>ada</screen_name>
             </Profile>'
        );
        $this->assertSame('Ada Lovelace', tripit_profile_display_name($profile));

        $profile = simplexml_load_string(
            '<Profile><screen_name>handle-only</screen_name></Profile>'
        );
        $this->assertSame('handle-only', tripit_profile_display_name($profile));

        $profile = simplexml_load_string('<Profile></Profile>');
        $this->assertSame('', tripit_profile_display_name($profile));
        $this->assertSame('', tripit_profile_screen_name($profile));

        $profile = simplexml_load_string(
            '<Profile><public_display_name>A &amp; B</public_display_name></Profile>'
        );
        $this->assertSame('A & B', tripit_profile_display_name($profile));
        $this->assertStringNotContainsString('&amp;', tripit_profile_display_name($profile));

        $this->assertSame('', tripit_profile_display_name(null));
        $this->assertSame('', tripit_profile_screen_name(null));
    }
}
