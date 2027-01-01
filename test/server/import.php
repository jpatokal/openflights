<?php

include_once dirname(__FILE__) . '/config.php';

// Test cases for php/import.php
// NB: Assumes the test user exists

class ImportUnknownFiletypeTest extends WebTestCase {
    public function test() {
        cleanup();

        $result = login($this);
        $this->assertEqual($result->status, "1");

        upload_fixture($this, "fm-standard.html", "XYZ");
        $this->assertText("Unknown file type XYZ");
    }
}

class ImportCSVRoundtripTest extends WebTestCase {
    public function test() {
        cleanup();

        $result = login($this);
        $this->assertEqual($result->status, "1");

        upload_fixture($this, "fm-standard.csv", "CSV");
        $this->assertText("Flights successfully imported");

        export_to_csv_and_validate($this, "fm-standard.csv");
    }
}

class ImportCSVWithVariantsTest extends WebTestCase {
    public function test() {
        cleanup();

        $result = login($this);
        $this->assertEqual($result->status, "1");

        upload_fixture($this, "of-variants.csv", "CSV");
        $this->assertText("Flights successfully imported");

        export_to_csv_and_validate($this, "of-variants-parsed.csv");
    }
}

class ImportCSVWithCROnlyTerminators extends WebTestCase {
    public function test() {
        cleanup();

        $result = login($this);
        $this->assertEqual($result->status, "1");

        upload_fixture($this, "cr-only.csv", "CSV");
        $this->assertText("Flights successfully imported");

        // The "success" message alone proves nothing: a file read as a single
        // line is all header. Every row after the first must become a flight.
        global $webroot;
        $lines = count(array_filter(explode("\r", file_get_contents("./fixtures/cr-only.csv"))));
        $flights = json_decode($this->post($webroot . "php/flights.php", []), true);
        $this->assertCount($lines - 1, $flights, "One flight per CSV row after the header");
    }
}

/**
 * Exports made before quotes were escaped can hold a note like "Seat pitch 34"", which
 * a CSV reader takes for a field that is still open. Every line stays a flight of its own.
 */
class ImportCSVFromOldExportWithLoneQuoteTest extends WebTestCase {
    public function test() {
        global $webroot;

        cleanup();

        $result = login($this);
        $this->assertEqual($result->status, "1");

        upload_fixture($this, "of-old-export-lone-quote.csv", "CSV");
        $this->assertText("Flights successfully imported");

        $flights = json_decode($this->post($webroot . "php/flights.php", []), true);
        $routes = [];
        foreach ($flights as $flight) {
            $routes[$flight["date"]] = $flight["src_code"] . "-" . $flight["dst_code"];
        }
        ksort($routes);
        $this->assertEquals(
            [
                "2019-03-01" => "SIN-NRT",
                "2019-03-09" => "NRT-SIN",
                "2020-01-15" => "LHR-JFK",
                "2022-11-11" => "SYD-MEL",
            ],
            $routes,
            "One flight per line, each with its own airports"
        );
    }
}

/**
 * A file with an unusable row must import nothing, not the rows before it
 */
class ImportCSVWithBadRowImportsNothingTest extends WebTestCase {
    public function test() {
        global $webroot;

        cleanup();

        $result = login($this);
        $this->assertEqual($result->status, "1");

        upload_fixture($this, "of-bad-airport.csv", "CSV");
        $this->assertText("Nothing was imported");
        $this->assertNoText("Flights successfully imported");

        $flights = json_decode($this->post($webroot . "php/flights.php", []), true);
        $this->assertCount(0, $flights);
    }
}

/**
 * A row may stop at the last cell it has a value for, and a file may hold blank lines
 * and rows of nothing but commas, as a spreadsheet writes an empty row.
 * A row without an airline gets none, instead of whichever airline a search for "" finds.
 */
class ImportCSVWithShortRowsAndBlankLinesTest extends WebTestCase {
    public function test() {
        cleanup();

        $result = login($this);
        $this->assertEqual($result->status, "1");

        upload_fixture($this, "of-short-rows.csv", "CSV");
        $this->assertText("Flights successfully imported");

        $dbh = db_connect();
        $sth = $dbh->prepare("SELECT alid FROM flights WHERE uid = ? ORDER BY src_date");
        $sth->execute([db_uid($dbh)]);
        $alids = $sth->fetchAll(PDO::FETCH_COLUMN);
        $this->assertCount(3, $alids, "One flight per row that is not empty");
        $this->assertEquals(-1, $alids[0], "No airline for the row without one");
        $this->assertNotEquals(-1, $alids[1]);
        $this->assertEquals($alids[1], $alids[2], "The same airline by flight number and by name");
    }
}

/**
 * A plane type that is new to the database and used by several rows is added
 * once, and every row is imported
 */
class ImportCSVWithRepeatedNewPlaneTest extends WebTestCase {
    public function test() {
        global $webroot;

        cleanup();
        $dbh = db_connect();
        $dbh->exec("DELETE FROM planes WHERE name LIKE 'AutoTest Jet%'");

        $result = login($this);
        $this->assertEqual($result->status, "1");

        upload_fixture($this, "of-repeated-new-plane.csv", "CSV");
        $this->assertText("Flights successfully imported");

        $flights = json_decode($this->post($webroot . "php/flights.php", []), true);
        $this->assertCount(3, $flights, "One flight per row");
        $sth = $dbh->query("SELECT COUNT(*) FROM planes WHERE name LIKE 'AutoTest Jet%'");
        $this->assertEquals(2, $sth->fetchColumn(), "Each new plane added once");

        $dbh->exec("DELETE FROM planes WHERE name LIKE 'AutoTest Jet%'");
    }
}

/**
 * If the database refuses a row, the rows of the same file that were already
 * added are taken out again
 */
class ImportCSVRefusedByDatabaseImportsNothingTest extends WebTestCase {
    public function test() {
        global $webroot;

        $dbh = db_connect();
        if (strpos($dbh->query("SELECT @@sql_mode")->fetchColumn(), "STRICT") === false) {
            $this->markTestSkipped("Needs a strict SQL mode: otherwise the database accepts these rows");
        }

        // The second row's plane name is longer than planes.name can hold, or its duration is not a time
        foreach (["of-db-refuses.csv", "of-bad-duration.csv"] as $fixture) {
            cleanup();
            $dbh->exec("DELETE FROM planes WHERE name LIKE 'AutoTest Jet%'");

            $result = login($this);
            $this->assertEqual($result->status, "1");

            upload_fixture($this, $fixture, "CSV");
            $this->assertText("Nothing was imported");
            $this->assertNoText("Flights successfully imported");

            $flights = json_decode($this->post($webroot . "php/flights.php", []), true);
            $this->assertCount(0, $flights, "The first row of " . $fixture . " is not left behind");
        }
    }
}

/**
 * Import a normal set of Flight Memory flights
 */
class ImportFlightMemoryStandardTest extends WebTestCase {
    public function test() {
        cleanup();

        $result = login($this);
        $this->assertEqual($result->status, "1");

        upload_fixture($this, "fm-standard.html", "FM");
        $this->assertText("Flights successfully imported");

        export_to_csv_and_validate($this, "fm-standard.csv");
    }
}

/**
 * Import a set of FM flights with data in km
 */
class ImportFlightMemoryKilometerTest extends WebTestCase {
    public function test() {
        cleanup();

        $result = login($this);
        $this->assertEqual($result->status, "1");

        upload_fixture($this, "fm-kilometer.html", "FM");
        $this->assertText("Flights successfully imported");

        export_to_csv_and_validate($this, "fm-kilometer.csv");
    }
}

/**
 * Import a set of FM flights with Latin1 data
 */
class ImportFlightMemoryLatin1Test extends WebTestCase {
    public function test() {
        cleanup();

        $result = login($this);
        $this->assertEqual($result->status, "1");

        upload_fixture($this, "fm-latin1.html", "FM");
        $this->assertText("Flights successfully imported");

        export_to_csv_and_validate($this, "fm-latin1.csv");
    }
}

/**
 * Import a set of FM flights with new airlines
 */
class ImportFlightMemoryNewAirlinesTest extends WebTestCase {
    public function test() {
        cleanup();

        $result = login($this);
        $this->assertEqual($result->status, "1");

        upload_fixture($this, "fm-newairlines.html", "FM");
        $this->assertText("Flights successfully imported");

        export_to_csv_and_validate($this, "fm-newairlines.csv");
    }
}

/**
 * Import a set of FM flights using slightly tweaked 2015 format
 */
class ImportFlightMemoryNewStyleTest extends WebTestCase {
    public function test() {
        cleanup();

        $result = login($this);
        $this->assertEqual($result->status, "1");

        upload_fixture($this, "fm-newstyle.html", "FM");
        $this->assertText("Flights successfully imported");

        export_to_csv_and_validate($this, "fm-newstyle.csv");
    }
}

function upload_fixture($context, $fixture, $filetype) {
    global $webroot, $uploadDir;

    $context->assertTrue(copy("./fixtures/" . $fixture, $uploadDir . $fixture));
    $opts = array('action' => 'Import', 'tmpfile' => $fixture, 'fileType' => $filetype);
    return $context->post($webroot . "php/import.php", $opts);
}

function export_to_csv_and_validate($context, $fixture) {
    global $webroot, $uploadDir;

    $expected_csv = sort_string(file_get_contents("./fixtures/" . $fixture));
    $params = array("export" => "export");
    $csv = $context->get($webroot . "php/flights.php", $params);
    $csv = sort_string($csv);
    #file_put_contents("gen-" . $fixture, $csv); # DEBUG
    #file_put_contents("expected-" . $fixture, $expected_csv); # DEBUG

    $context->assertEqual($csv, $expected_csv);
}

function sort_string($string) {
    $array = preg_split("/\r\n|\n/", $string);
    sort($array);
    return implode("\n", $array);
}
