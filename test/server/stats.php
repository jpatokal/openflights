<?php

include_once dirname(__FILE__) . '/config.php';

// Test cases for php/stats.php
// NB: Assumes the test user exists and flights.php has been run, so that $flight2[] is already in DB

$fid = null; // global for newly added flight

/**
 * Check Analyse stats
 */
class CheckAnalyseStats extends WebTestCase {
    public function test() {
        global $webroot, $settings, $flight2, $fid;

        assert_login($this);

        $stats = $this->post($webroot . "php/stats.php");

        // Uniques
        $this->assertText('"airports":2');
        $this->assertText('"countries":1');
        $this->assertText('"carriers":1');
        $this->assertText('"vehicles":1');
        $this->assertText('"distance":' . $flight2["distance"]);
        $this->assertText('"duration":"' . $flight2["duration"] . '"');

        // Total duration in seconds: the test user's one flight lasts 02:00
        $total = json_decode($stats, true)["total"];
        [$hours, $minutes] = explode(":", $flight2["duration"]);
        $this->assertSame($hours * 3600 + $minutes * 60, $total["duration_s"]);
    }
}
