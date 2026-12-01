<?php

include_once dirname(__FILE__) . '/config.php';
require_once dirname(__FILE__) . '/../../php/tripit_segments.php';

/**
 * Shared fixtures for the TripIt helper tests.
 *
 * These tests use the disposable `autotest` user created by settings.php. Each
 * test cleans up its own flights and mappings so it can run before the
 * suite-wide cleanup without leaking state into later tests.
 */
abstract class TripitTestCase extends UnitTestCase {
    const TEST_DATE = '2032-01-15';

    /** @var PDO */
    protected $dbh;

    /** @var int */
    protected $uid;

    /** @var int */
    protected $src;

    /** @var int */
    protected $dst;

    protected function setUp(): void {
        parent::setUp();
        $this->dbh = db_connect();
        $this->uid = (int) db_uid($this->dbh);
        if (!$this->uid) {
            $this->markTestSkipped('test user missing');
        }
        $this->cleanupFixtures();

        $this->src = $this->apidFor('SFO');
        $this->dst = $this->apidFor('HND');
        if (!$this->src || !$this->dst) {
            $this->markTestSkipped('SFO/HND airports missing');
        }
    }

    protected function tearDown(): void {
        $this->cleanupFixtures();
        parent::tearDown();
    }

    protected function apidFor($iata) {
        $sth = $this->dbh->prepare("SELECT apid FROM airports WHERE iata = ? LIMIT 1");
        $sth->execute([$iata]);
        return (int) $sth->fetchColumn();
    }

    protected function cleanupFixtures() {
        $this->dbh->prepare("DELETE FROM tripit_imported WHERE uid = ?")->execute([$this->uid]);
        $this->dbh->prepare("DELETE FROM flights WHERE uid = ? AND src_date IN (?, ?)")
            ->execute([$this->uid, self::TEST_DATE, '2032-01-17']);
    }

    protected function addFlight($code, $date = self::TEST_DATE) {
        list($src, $dst, $opp) = orderAirports($this->src, $this->dst);
        $sth = $this->dbh->prepare(
            "INSERT INTO flights
                (uid, src_apid, src_date, src_time, dst_apid, duration, distance, code, class, reason, mode, opp, note, upd_time)
             VALUES (?, ?, ?, '11:30:00', ?, '11:15:00', 5150, ?, 'Y', 'B', 'F', ?, 'TripItUnitTest', NOW())"
        );
        $sth->execute([$this->uid, $src, $date, $dst, $code, $opp]);
        return (int) $this->dbh->lastInsertId();
    }

    protected function segmentXml($id, $date, $depTime, $arrDate, $arrTime, $src, $dst, $airline, $number, $serviceClass) {
        return simplexml_load_string(
            '<AirSegment>' .
            '<id>' . $id . '</id>' .
            '<StartDateTime><date>' . $date . '</date><time>' . $depTime . '</time>' .
            '<utc_offset>-0800</utc_offset><timezone>America/Los_Angeles</timezone></StartDateTime>' .
            '<EndDateTime><date>' . $arrDate . '</date><time>' . $arrTime . '</time>' .
            '<utc_offset>+0900</utc_offset><timezone>Asia/Tokyo</timezone></EndDateTime>' .
            '<start_airport_code>' . $src . '</start_airport_code>' .
            '<end_airport_code>' . $dst . '</end_airport_code>' .
            '<marketing_airline_code>' . $airline . '</marketing_airline_code>' .
            '<marketing_flight_number>' . $number . '</marketing_flight_number>' .
            '<service_class>' . $serviceClass . '</service_class>' .
            '<aircraft_display_name>Boeing 777</aircraft_display_name>' .
            '</AirSegment>'
        );
    }
}

class TripitResolveRawNamesTest extends TripitTestCase {
    public function test() {
        $airport = tripit_resolve_airport($this->dbh, 'LIT');
        $airline = tripit_resolve_airline($this->dbh, '&T');
        if ($airport === null || $airline === null) {
            $this->markTestSkipped('LIT/&T core data missing');
        }

        $this->assertStringContainsString('&', $airport['name']);
        $this->assertStringNotContainsString('&amp;', $airport['name']);

        $this->assertStringContainsString('&', $airline['name']);
        $this->assertStringNotContainsString('&amp;', $airline['name']);

        $this->assertNull(tripit_resolve_airport($this->dbh, ''));
        $this->assertNull(tripit_resolve_airline($this->dbh, ''));

        $this->assertSame('Y', tripit_detect_class_code(''));
        $this->assertSame('Y', tripit_detect_class_code('Economy'));
        $this->assertSame('P', tripit_detect_class_code('Premium Economy'));
        $this->assertSame('C', tripit_detect_class_code('Business'));
        $this->assertSame('F', tripit_detect_class_code('First'));
        $this->assertSame('C', tripit_detect_class_code('J'));
        $this->assertSame('F', tripit_detect_class_code('R'));

        $this->assertSame('2032-01-15', tripit_normalize_date(new DateTime('2032-01-15')));
        $this->assertSame('2032-01-15', tripit_normalize_date('2032-01-15T10:00:00'));
        $this->assertSame('', tripit_normalize_date(''));
    }
}

class TripitDuplicateDetectionTest extends TripitTestCase {
    public function test() {
        $fid = $this->addFlight('UA875');

        $exact = tripit_lookup_duplicate(
            $this->dbh,
            $this->uid,
            self::TEST_DATE,
            $this->src,
            $this->dst,
            'UA875'
        );
        $this->assertTrue($exact['duplicate']);
        $this->assertSame($fid, $exact['fid']);
        $this->assertTrue($exact['exact']);
        $this->assertFalse($exact['ambiguous']);

        $fallback = tripit_lookup_duplicate(
            $this->dbh,
            $this->uid,
            self::TEST_DATE,
            $this->src,
            $this->dst,
            'ZZ999'
        );
        $this->assertTrue($fallback['duplicate']);
        $this->assertSame($fid, $fallback['fid']);
        $this->assertFalse($fallback['exact']);
        $this->assertFalse($fallback['ambiguous']);

        $differentDate = tripit_lookup_duplicate(
            $this->dbh,
            $this->uid,
            '2032-01-16',
            $this->src,
            $this->dst,
            'UA875'
        );
        $this->assertFalse($differentDate['duplicate']);

        $second = $this->addFlight('AA100');
        $ambiguous = tripit_lookup_duplicate(
            $this->dbh,
            $this->uid,
            self::TEST_DATE,
            $this->src,
            $this->dst,
            'ZZ999'
        );
        $this->assertTrue($ambiguous['duplicate']);
        $this->assertNull($ambiguous['fid']);
        $this->assertTrue($ambiguous['ambiguous']);

        $exactSecond = tripit_lookup_duplicate(
            $this->dbh,
            $this->uid,
            self::TEST_DATE,
            $this->src,
            $this->dst,
            'AA100'
        );
        $this->assertSame($second, $exactSecond['fid']);
        $this->assertTrue($exactSecond['exact']);

        $this->assertTrue(tripit_is_duplicate(
            $this->dbh,
            $this->uid,
            self::TEST_DATE,
            $this->src,
            $this->dst,
            'UA875'
        ));
        $this->assertFalse(tripit_is_duplicate(
            $this->dbh,
            $this->uid,
            '2032-01-16',
            $this->src,
            $this->dst,
            'UA875'
        ));
    }
}

class TripitMappingSemanticsTest extends TripitTestCase {
    public function test() {
        $fid = $this->addFlight('UA875');

        $this->assertTrue(
            tripit_record_import($this->dbh, $this->uid, '9001', '7001', $fid, 'import')
        );
        $row = tripit_get_import($this->dbh, $this->uid, '9001');
        $this->assertNotNull($row);
        $this->assertSame($fid, (int) $row['fid']);
        $this->assertSame('active', $row['status']);
        $this->assertSame('import', $row['source']);

        $this->assertTrue(tripit_mark_import_deleted($this->dbh, $this->uid, $fid));
        $row = tripit_get_import($this->dbh, $this->uid, '9001');
        $this->assertSame('deleted', $row['status']);

        // Lazy/backfill mappings must not resurrect a user deletion.
        tripit_record_import($this->dbh, $this->uid, '9001', '7001', $fid, 'backfill');
        $row = tripit_get_import($this->dbh, $this->uid, '9001');
        $this->assertSame('deleted', $row['status']);

        // An explicit import does.
        tripit_record_import($this->dbh, $this->uid, '9001', '7001', $fid, 'import');
        $row = tripit_get_import($this->dbh, $this->uid, '9001');
        $this->assertSame('active', $row['status']);
        $this->assertSame('import', $row['source']);

        $this->assertFalse(
            tripit_record_import($this->dbh, $this->uid, '9002', '7001', 0, 'import')
        );
        $this->assertNull(tripit_get_import($this->dbh, $this->uid, ''));
    }
}

class TripitSegmentToFlightTest extends TripitTestCase {
    public function test() {
        $fid = $this->addFlight('UA875');
        $arrDate = date('Y-m-d', strtotime(self::TEST_DATE . ' +1 day'));

        $segment = $this->segmentXml(
            '999001',
            self::TEST_DATE,
            '11:30:00',
            $arrDate,
            '15:45:00',
            'SFO',
            'HND',
            'UA',
            '875',
            'Business'
        );
        $flight = tripit_segment_to_flight($this->dbh, $this->uid, $segment, '7001', true);

        $this->assertTrue($flight['valid']);
        $this->assertTrue($flight['duplicate']);
        $this->assertSame($fid, $flight['fid']);
        $this->assertSame('C', $flight['class']);
        $this->assertSame('11:15', $flight['duration']);
        $this->assertSame('UA875', $flight['number']);
        $this->assertSame(self::TEST_DATE, $flight['date']);
        $this->assertStringContainsString('United Airlines', $flight['airline']);

        $mapping = tripit_get_import($this->dbh, $this->uid, '999001');
        $this->assertNotNull($mapping);
        $this->assertSame('active', $mapping['status']);
        $this->assertSame('backfill', $mapping['source']);
        $this->assertSame($fid, (int) $mapping['fid']);

        // A deleted mapping no longer blocks a manual re-import.
        tripit_mark_import_deleted($this->dbh, $this->uid, $fid);
        $this->dbh->prepare("DELETE FROM flights WHERE fid = ? AND uid = ?")
            ->execute([$fid, $this->uid]);

        $again = tripit_segment_to_flight($this->dbh, $this->uid, $segment, '7001', false);
        $this->assertFalse($again['duplicate']);
        $this->assertNull($again['fid']);

        $newFid = $this->addFlight('UA875');
        tripit_record_import($this->dbh, $this->uid, '999001', '7001', $newFid, 'import');
        $mapped = tripit_segment_to_flight($this->dbh, $this->uid, $segment, '7001', false);
        $this->assertTrue($mapped['duplicate']);
        $this->assertSame($newFid, $mapped['fid']);

        // Raw names must survive into the JSON shape. LIT is a shipped airport
        // whose display name contains an ampersand; &T is "Tom's & co
        // airliners".
        $lit = $this->apidFor('LIT');
        $amp = $this->dbh->query("SELECT alid FROM airlines WHERE iata = '&T' LIMIT 1")->fetchColumn();
        if ($lit && $amp) {
            $raw = $this->segmentXml(
                '999002',
                self::TEST_DATE,
                '09:00:00',
                $arrDate,
                '10:00:00',
                'LIT',
                'HND',
                '&amp;T',
                '123',
                'Economy'
            );
            $rawFlight = tripit_segment_to_flight($this->dbh, $this->uid, $raw, '7002', false);
            $this->assertTrue($rawFlight['valid']);
            $this->assertStringContainsString('&', $rawFlight['src_name']);
            $this->assertStringNotContainsString('&amp;', $rawFlight['src_name']);
            $this->assertStringContainsString('&', $rawFlight['airline']);
            $this->assertStringNotContainsString('&amp;', $rawFlight['airline']);
        }

        $bad = $this->segmentXml(
            '999003',
            self::TEST_DATE,
            '09:00:00',
            $arrDate,
            '10:00:00',
            'XXX',
            'YYY',
            'Q9',
            '123',
            'Economy'
        );
        $badFlight = tripit_segment_to_flight($this->dbh, $this->uid, $bad, '7003', false);
        $this->assertFalse($badFlight['valid']);
        $this->assertFalse($badFlight['duplicate']);
    }
}

class TripitSubmitMappingTest extends WebTestCase {
    const TEST_DATE = '2032-01-17';
    const SEGMENT_ID = '777001';

    /** @var PDO */
    private $dbh;

    /** @var int */
    private $uid;

    protected function setUp(): void {
        parent::setUp();
        $this->dbh = db_connect();
        $this->uid = (int) db_uid($this->dbh);
        if (!$this->uid) {
            $this->markTestSkipped('test user missing');
        }
        $this->cleanupFixtures();
    }

    protected function tearDown(): void {
        $this->cleanupFixtures();
        parent::tearDown();
    }

    private function cleanupFixtures() {
        $this->dbh->prepare("DELETE FROM tripit_imported WHERE uid = ?")->execute([$this->uid]);
        $this->dbh->prepare("DELETE FROM flights WHERE uid = ? AND src_date = ?")
            ->execute([$this->uid, self::TEST_DATE]);
    }

    public function test() {
        global $webroot, $flight;

        assert_login($this);

        $params = array(
            'param' => 'ADD',
            'mode' => 'F',
            'src_date' => self::TEST_DATE,
            'src_time' => '10:00',
            'duration' => '11:15',
            'distance' => '5150',
            'src_apid' => $flight['src_apid'],
            'dst_apid' => $flight['dst_apid'],
            'number' => 'UA999',
            'alid' => $flight['alid'],
            'plane' => '',
            'class' => 'Y',
            'reason' => 'B',
            'note' => 'TripItSubmitMappingTest',
            'tripit_segment_id' => self::SEGMENT_ID,
            'tripit_trip_id' => '666001',
        );
        $this->post($webroot . 'php/submit.php', $params);
        $this->assertText('1;');

        $sth = $this->dbh->prepare(
            "SELECT f.fid, f.code, i.status, i.source
             FROM flights f
             JOIN tripit_imported i ON i.fid = f.fid
             WHERE i.uid = ? AND i.tripit_segment_id = ?"
        );
        $sth->execute([$this->uid, self::SEGMENT_ID]);
        $row = $sth->fetch(PDO::FETCH_ASSOC);
        $this->assertNotFalse($row);
        $this->assertSame('UA999', $row['code']);
        $this->assertSame('active', $row['status']);
        $this->assertSame('import', $row['source']);

        $fid = (int) $row['fid'];
        $this->post($webroot . 'php/submit.php', array(
            'param' => 'DELETE',
            'fid' => $fid,
            'mode' => 'F',
        ));
        $this->assertText('100;');

        $sth = $this->dbh->prepare(
            "SELECT status FROM tripit_imported WHERE uid = ? AND tripit_segment_id = ?"
        );
        $sth->execute([$this->uid, self::SEGMENT_ID]);
        $this->assertSame('deleted', $sth->fetchColumn());
    }
}
