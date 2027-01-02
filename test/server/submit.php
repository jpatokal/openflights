<?php

include_once dirname(__FILE__) . '/config.php';

// Test cases for php/submit.php and php/flights.php
// NB: Assumes the test user exists and there are no flights entered yet (run settings.php first!)

$fid = null; // global for newly added flight

/**
 * Try to add a flight when not logged in
 */
class AddSingleFlightWithoutLoggingInTest extends WebTestCase {
    public function test() {
        global $webroot, $flight;

        $msg = $this->post($webroot . "php/submit.php", $flight);
        $this->assertText('Not logged in');
    }
}

/**
 * Add loop flight (src==dest)
 */
class AddLoopFlightTest extends WebTestCase {
    public function test() {
        global $webroot, $loopflight;

        assert_login($this);

        $msg = $this->post($webroot . "php/submit.php", $loopflight);
        $this->assertText('1;');

        // Check that one flight was added
        $map = $this->post($webroot . "php/map.php");
        $data = json_decode($map, true);
        $this->assertSame(1, $data["stats"]["count"], "Flight count should be 1");
    }
}

/**
 * Add multiple flights at once
 */
class AddMultiFlightTest extends WebTestCase {
    public function test() {
        global $webroot, $multiflight;

        assert_login($this);

        $msg = $this->post($webroot . "php/submit.php", $multiflight);
        $this->assertText('1;');

        // Check that flights were added
        $map = $this->post($webroot . "php/map.php");
        $data = json_decode($map, true);
        $this->assertSame(
            1 + $multiflight["multi"],
            $data["stats"]["count"],
            "Flight count should be " . ($multiflight["multi"] + 1)
        );

        // Each row has its own airport pair, so distance and duration must be
        // calculated per row rather than copied from the first row.
        $dbh = db_connect();
        $sth = $dbh->prepare(
            "SELECT COUNT(DISTINCT distance) AS distances, COUNT(DISTINCT duration) AS durations
             FROM flights WHERE uid = ? AND src_date IN (?, ?, ?, ?)"
        );
        $sth->execute([
            db_uid($dbh),
            $multiflight["src_date1"],
            $multiflight["src_date2"],
            $multiflight["src_date3"],
            $multiflight["src_date4"],
        ]);
        $row = $sth->fetch(PDO::FETCH_ASSOC);
        $this->assertSame(4, (int)$row["distances"], "Each row should get its own distance");
        $this->assertSame(4, (int)$row["durations"], "Each row should get its own duration");
    }
}

/**
 * Not an actual test, just cleaning up
 */
class DeleteExtraFlightsTest extends WebTestCase {
    public function test() {
        global $settings;

        $dbh = db_connect();
        $sth = $dbh->prepare("DELETE FROM flights WHERE uid IN (SELECT uid FROM users WHERE name = ?)");
        $sth->execute([$settings["name"]]);
        $this->assertTrue($sth->rowCount() >= 1, "Flights deleted");
    }
}

/**
 * Add a single flight
 */
class AddSingleFlightTest extends WebTestCase {
    public function test() {
        global $webroot, $flight, $fid;

        assert_login($this);

        $msg = $this->post($webroot . "php/submit.php", $flight);
        $this->assertText('1;');

        // Check that one flight was added
        $map = $this->post($webroot . "php/map.php");
        $data = json_decode($map, true);
        $this->assertSame(1, $data["stats"]["count"], "One flight recorded");

        // Get the ID of the newly added flight
        $dbh = db_connect();
        $sth = $dbh->prepare("SELECT fid FROM flights WHERE note = ?");
        $sth->execute([$flight["note"]]);
        $row = $sth->fetch();
        $fid = $row["fid"];
        $this->assertTrue($fid != null && $fid != "");
    }
}

/**
 * Fetch and validate newly added flight
 */
class FetchAddSingleFlightTest extends WebTestCase {
    public function test() {
        global $webroot, $flight, $fid;

        assert_login($this);

        $params = array("fid" => $fid);
        $json = $this->post($webroot . "php/flights.php", $params);
        $this->assertStringStartsWith(
            "application/json",
            (string) $this->lastHeader("Content-Type")
        );

        $flights = json_decode($json, true);
        $this->assertIsArray($flights, "Flights response is a JSON array");
        $this->assertCount(1, $flights);
        $row = $flights[0];

        $apids = [$row["src_apid"], $row["dst_apid"]];
        sort($apids);
        $this->assertSame(
            [(int) $flight["src_apid"], (int) $flight["dst_apid"]],
            $apids
        );
        $this->assertSame($flight["src_date"], $row["date"]);
        $this->assertSame((int) $flight["alid"], $row["alid"]);
        $this->assertSame("01:00", $row["duration"]);
        $this->assertSame((int) $flight["distance"], $row["distance"]);
        $this->assertSame($flight["number"], $row["code"]);
        $this->assertSame($flight["plane"], $row["plane"]);
        $this->assertSame($flight["seat"], $row["seat"]);
        $this->assertSame($flight["type"], $row["seat_type"]);
        $this->assertSame($flight["class"], $row["class"]);
        $this->assertSame($flight["reason"], $row["reason"]);
        $this->assertSame($flight["registration"], $row["registration"]);
        $this->assertSame($flight["note"], $row["note"]);
        $this->assertSame($flight["src_time_formatted"], $row["src_time"]);
    }
}

/**
 * Edit new flight, altering all fields into flight2
 */
class EditFlightTest extends WebTestCase {
    public function test() {
        global $webroot, $flight2, $fid;

        assert_login($this);

        $params = $flight2;
        $params["fid"] = $fid;
        $msg = $this->post($webroot . "php/submit.php", $params);
        $this->assertText('2;');
    }
}

/**
 * Fetch and validate newly added flight
 */
class FetchEditedFlightTest extends WebTestCase {
    public function test() {
        global $webroot, $flight2, $fid;

        assert_login($this);

        $params = array("fid" => $fid);
        $json = $this->post($webroot . "php/flights.php", $params);
        $flights = json_decode($json, true);
        $this->assertIsArray($flights, "Flights response is a JSON array");
        $this->assertCount(1, $flights);
        $row = $flights[0];

        $apids = [$row["src_apid"], $row["dst_apid"]];
        sort($apids);
        $this->assertSame(
            [(int) $flight2["src_apid"], (int) $flight2["dst_apid"]],
            $apids
        );
        $this->assertSame($flight2["src_date"], $row["date"]);
        $this->assertSame((int) $flight2["alid"], $row["alid"]);
        $this->assertSame("02:00", $row["duration"]);
        $this->assertSame((int) $flight2["distance"], $row["distance"]);
        $this->assertSame($flight2["number"], $row["code"]);
        $this->assertSame($flight2["plane"], $row["plane"]);
        $this->assertSame($flight2["seat"], $row["seat"]);
        $this->assertSame($flight2["type"], $row["seat_type"]);
        $this->assertSame($flight2["class"], $row["class"]);
        $this->assertSame($flight2["reason"], $row["reason"]);
        $this->assertSame($flight2["registration"], $row["registration"]);
        $this->assertSame($flight2["note"], $row["note"]);
        $this->assertSame("10:02:00", $row["src_time"]);
    }
}

/**
 * CSV export and validate edited flight
 */
class CSVExportFlightTest extends WebTestCase {
    public function test() {
        global $webroot, $flight2;

        assert_login($this);

        $params = array("export" => "export");
        $msg = $this->get($webroot . "php/flights.php", $params);
        $this->assertText($flight2["src_date"] . " " . $flight2["src_time"] . ":00,");
        $this->assertText($flight2["alid"] . ",");
        $this->assertText($flight2["duration"] . ",");
        $this->assertText($flight2["distance"] . ",");
        $this->assertText($flight2["number"] . ",");
        $this->assertText($flight2["plane"] . ",");
        $this->assertText($flight2["seat"] . ",");
        $this->assertText($flight2["type"] . ",");
        $this->assertText($flight2["class"] . ",");
        $this->assertText($flight2["reason"] . ",");
        $this->assertText($flight2["registration"] . ",");
        $this->assertText($flight2["note"]); // may or may not be quote-wrapped
        $this->assertText($flight2["src_apid"] . ",");
        $this->assertText($flight2["dst_apid"] . ",");
        $this->assertText($flight2["alid"] . ",");
    }
}
