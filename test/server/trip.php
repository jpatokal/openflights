<?php

include_once dirname(__FILE__) . '/config.php';

// Test cases for php/trip.php

$trid = null;

/**
 * Create a new trip without logging in
 */
class NewTripNotLoggedInTest extends WebTestCase {
    public function test() {
        global $webroot, $trip;

        $trip["type"] = "NEW";
        $this->post($webroot . "php/trip.php", $trip);
        $this->assertText('0;');
    }
}

/**
 * Create a new trip
 */
class SuccessfulNewTripTest extends WebTestCase {
    public function test() {
        global $webroot, $trip, $trid;

        login($this);
        $trip["type"] = "NEW";
        $msg = $this->post($webroot . "php/trip.php", $trip);
        $this->assertText('1;');

        $cols = preg_split('/[;\n]/', $msg);
        $trid = $cols[1];
    }
}

/**
 * Try to edit when not logged in
 */
class EditTripWithoutLoggingInTest extends WebTestCase {
    public function test() {
        global $webroot, $trip, $trid;

        $trip["type"] = "EDIT";
        $trip["trid"] = $trid;
        $this->post($webroot . "php/trip.php", $trip);
        $this->assertText('0;');
    }
}

/**
 * Try to manipulate the wrong trip id
 */
class EditWrongTridTripTest extends WebTestCase {
    public function test() {
        global $webroot, $trip;

        login($this);
        $trip["type"] = "EDIT";
        $trip["trid"] = -1;
        $this->post($webroot . "php/trip.php", $trip);
        $this->assertText('0;');
    }
}

/**
 * Check a public trip
 */
class CheckPublicFullTripMap extends WebTestCase {
    public function test() {
        global $webroot, $trip, $trid;

        $params = array("param" => "true",
            "trid" => $trid);
        $map = $this->post($webroot . "php/map.php", $params);
        $data = json_decode($map, true);
        $this->assertIsArray($data, "Trip map response is JSON");

        // Statistics
        $stats = $data["stats"];
        $this->assertSame(0, $stats["count"], "Flight count");
        $this->assertStringContainsString("0", $stats["distance"], "Distance");
        $this->assertSame($trip["privacy"], $stats["public"], "Public");
        $this->assertSame("demo", $stats["logged_in"], "Username"); // we are not this user!
    }
}

/**
 * Change trip settings
 */
class SuccessfulEditTripTest extends WebTestCase {
    public function test() {
        global $webroot, $trip, $trid;

        login($this);
        $params = array(
            "trid" => $trid,
            "type" => "EDIT",
            "name" => "New AutoTest Trip",
            "url" => "http://new.autotest.example",
            "privacy" => "N"
        );
        $msg = $this->post($webroot . "php/trip.php", $params);
        $this->assertText('2;');

        // Validate changes
        $dbh = db_connect();
        $sth = $dbh->prepare("SELECT * FROM trips WHERE trid = ?");
        $sth->execute([$trid]);
        $row = $sth->fetch();
        $this->assertTrue($row["name"] == "New AutoTest Trip", "Name");
        $this->assertTrue($row["public"] == "N", "Public");
        $this->assertTrue($row["url"] == "http://new.autotest.example", "URL");
    }
}

/**
 * The edit page selects the privacy the trip has: saving it with none selected
 * would store an invalid value
 */
class EditTripPageShowsPrivacyTest extends WebTestCase {
    public function test() {
        global $webroot, $trid;

        login($this);
        // Ends with the private trip the following tests expect
        foreach (["Y", "O", "N"] as $privacy) {
            $params = array(
                "trid" => $trid,
                "type" => "EDIT",
                "name" => "New AutoTest Trip",
                "url" => "http://new.autotest.example",
                "privacy" => $privacy
            );
            $this->post($webroot . "php/trip.php", $params);
            $this->assertText('2;');

            $html = $this->get($webroot . "html/trip.php?trid=" . $trid);
            preg_match_all('/name="privacy" value="(.)"\s*CHECKED/', $html, $checked);
            $this->assertSame([$privacy], $checked[1], "Selected privacy");
        }
    }
}

/** Check loading a private trip; it should fail */
class CheckPrivateFullTripMap extends WebTestCase {
    public function test() {
        global $webroot, $trip, $trid;

        $params = array("param" => "true",
            "trid" => $trid);
        $map = $this->post($webroot . "php/map.php", $params);
        $this->assertStringStartsWith("Error", $map, "Private trip blocked");
    }
}

/**
 * Check an invalid Trip ID trip map; it should fail
 */
class CheckNonExistentFullTripMap extends WebTestCase {
    public function test() {
        global $webroot, $trip, $trid;

        $params = array("param" => "true",
            "trid" => "-1");
        $map = $this->post($webroot . "php/map.php", $params);
        $this->assertStringStartsWith("Error", $map, "Invalid trid blocked");
    }
}

/**
 * Delete trip
 */
class DeleteTripTest extends WebTestCase {
    public function test() {
        global $webroot, $trip, $trid;

        login($this);
        $trip["type"] = "DELETE";
        $trip["trid"] = $trid;
        $msg = $this->post($webroot . "php/trip.php", $trip);
        $this->assertText('100;');

        // Verify
        $dbh = db_connect();
        $sth = $dbh->prepare("SELECT * FROM trips WHERE trid = ?");
        $sth->execute([$trid]);
        $this->assertFalse($sth->fetch(), "Deleting failed");
    }
}
