<?php

include_once dirname(__FILE__) . '/config.php';

// Store temporary airline, railway ID
$new_alid = null;
$new_rlid = null;

/**
 * Try to add airline before logging in
 */
class RecordAirlineNotLoggedInTest extends WebTestCase {
    public function test() {
        global $webroot;

        $params = array("action" => "RECORD");
        $msg = $this->post($webroot . "php/alsearch.php", $params);
        $this->assertText("0;");
    }
}

/**
 * Try to reuse an existing airline's code
 */
class RecordAirlineDuplicateICAOTest extends WebTestCase {
    public function test() {
        global $webroot, $airline;

        login($this);
        $params = $airline;
        $params["icao"] = "SIA"; // existing airline (Singapore Airlines)
        $params += array("action" => "RECORD");
        $msg = $this->post($webroot . "php/alsearch.php", $params);
        $this->assertText('0;');
    }
}

/**
 * Add new airline
 */
class RecordNewAirlineTest extends WebTestCase {
    public function test() {
        global $webroot, $airline, $new_alid;

        login($this);
        $params = $airline;
        $params["action"] = "RECORD";
        $msg = $this->post($webroot . "php/alsearch.php", $params);
        $this->assertText('1;');

        $cols = preg_split('/[;\n]/', $msg);
        if ($cols[0] == "1") {
            $new_alid = $cols[1];
        }
    }
}

/**
 * Try to record it again
 */
class RecordAirlineDuplicateTest extends WebTestCase {
    public function test() {
        global $webroot, $airline;

        login($this);
        $params = $airline;
        $params += array("action" => "RECORD");
        $msg = $this->post($webroot . "php/alsearch.php", $params);
        $this->assertText('0;');
    }
}

/**
 * Add new railway
 */
class RecordNewRailwayTest extends WebTestCase {
    public function test() {
        global $webroot, $railway, $new_rlid;

        login($this);
        $params = $railway;
        $params["action"] = "RECORD";
        $msg = $this->post($webroot . "php/alsearch.php", $params);
        $this->assertText('1;');

        $cols = preg_split('/[;\n]/', $msg);
        $new_rlid = $cols[1];
    }
}

/**
 * Try to add the railway again
 */
class RecordRailwayDuplicateTest extends WebTestCase {
    public function test() {
        global $webroot, $railway;

        login($this);
        $params = $railway;
        $params["action"] = "RECORD";
        $msg = $this->post($webroot . "php/alsearch.php", $params);
        $this->assertText('0;');
    }
}

/**
 * Try to edit an airline not belonging to us
 */
class EditWrongAirlineTest extends WebTestCase {
    public function test() {
        global $webroot, $airline;

        login($this);
        $params = $airline;
        $params["alid"] = 1; // this airline should not be "owned" by this user
        $params["icao"] = "ZZZY";
        $params += array("action" => "RECORD");
        $msg = $this->post($webroot . "php/alsearch.php", $params);
        $this->assertText('0;');
    }
}

/**
 * Try to reuse an existing airline's code
 */
class EditAirlineDuplicateICAOTest extends WebTestCase {
    public function test() {
        global $webroot, $airline, $new_alid;

        login($this);
        $params = $airline;
        $params["icao"] = "SIA"; // existing airline (Singapore Airlines)
        $params["alid"] = $new_alid;
        $params += array("action" => "RECORD");
        $msg = $this->post($webroot . "php/alsearch.php", $params);
        $this->assertText('0;');
    }
}

/**
 * Try to edit to overwrite existing airline
 */
class EditAirlineSuccessfulTest extends WebTestCase {
    public function test() {
        global $webroot, $airline, $new_alid;

        login($this);
        $params = $airline;
        $params["alid"] = $new_alid;
        $params["name"] = $airline["name"] . " Edited";
        $params += array("action" => "RECORD");
        $msg = $this->post($webroot . "php/alsearch.php", $params);
        $this->assertText('1;');
    }
}


/**
 * Search for an airline by IATA code
 */
class SearchAirlineByIATATest extends WebTestCase {
    public function test() {
        global $webroot, $airline;

        login($this);
        $params = array("iata" => $airline["iata"]);
        $msg = $this->post($webroot . "php/alsearch.php", $params);
        $this->assertText('0;1');
        $this->assertText('"name":"' . $airline["name"] . ' Edited"');
        $this->assertText('"alias":"' . $airline["alias"] . '"');
        $this->assertText('"iata":"' . $airline["iata"] . '"');
        $this->assertText('"icao":"' . $airline["icao"] . '"');
        $this->assertText('"mode":"' . $airline["mode"] . '"');
        $this->assertText('"active":"' . $airline["active"] . '"');
        $this->assertText('"callsign":"' . $airline["callsign"] . '"');
    }
}

/**
 * Search for an airline by ICAO code
 */
class SearchAirlineByICAOTest extends WebTestCase {
    public function test() {
        global $webroot, $airline;

        login($this);
        $params = array("icao" => $airline["icao"]);
        $msg = $this->post($webroot . "php/alsearch.php", $params);
        $this->assertText('0;1');
        $this->assertText('"name":"' . $airline["name"] . ' Edited"');
        $this->assertText('"alias":"' . $airline["alias"] . '"');
        $this->assertText('"iata":"' . $airline["iata"] . '"');
        $this->assertText('"icao":"'. $airline["icao"] . '"');
    }
}

/**
 * Search railway by name
 */
class SearchRailwayByNameTest extends WebTestCase {
    public function test() {
        global $webroot, $railway;

        login($this);
        $params = array(
            "name" => $railway["name"],
            "mode" => "T"
        );
        $msg = $this->post($webroot . "php/alsearch.php", $params);
        $this->assertText('0;1');
        $this->assertText('"name":"' . $railway["name"] . '"');
        $this->assertText('"alias":"' . $railway["alias"] . '"');
    }
}

/**
 * Paging through search results returns the next page, not the first again
 */
class SearchAirlinePagingTest extends WebTestCase {
    public function test() {
        global $webroot;

        // A search broad enough to need several pages of 10
        $params = array("action" => "SEARCH", "name" => "Air", "mode" => "F", "iatafilter" => "false");

        $first = explode("\n", $this->post($webroot . "php/alsearch.php", $params));
        [$offset, $max] = explode(";", $first[0]);
        $this->assertSame("0", $offset);
        $this->assertGreaterThan(20, (int)$max, "Search should span several pages");

        $second = explode("\n", $this->post($webroot . "php/alsearch.php", $params + ["offset" => "10"]));
        $this->assertSame("10", explode(";", $second[0])[0], "Second page reports its offset");
        $this->assertCount(11, $second, "Second page has its header plus 10 airlines");
        $this->assertNotSame($first[1], $second[1], "Second page does not repeat the first");

        // Junk offsets fall back to the first page
        $junk = explode("\n", $this->post($webroot . "php/alsearch.php", $params + ["offset" => "abc"]));
        $this->assertSame($first[1], $junk[1]);
    }
}
