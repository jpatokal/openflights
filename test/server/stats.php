<?php

include_once dirname(__FILE__) . '/config.php';

// Test cases for php/stats.php
// NB: Assumes the test user exists and flights.php has been run, so that $flight2[] is already in DB

$fid = null; // global for newly added flight

/**
 * View private profile stats with the guest password
 */
class CheckPrivateGuestPasswordStats extends WebTestCase {
    public function test() {
        global $webroot, $settings, $flight2;

        $dbh = db_connect();
        $sth = $dbh->prepare("SELECT public, guestpw FROM users WHERE name = ?");
        $sth->execute([$settings["name"]]);
        $original = $sth->fetch();

        try {
            $sth = $dbh->prepare("UPDATE users SET public='N', guestpw = ? WHERE name = ?");
            $sth->execute([$settings["guestpw"], $settings["name"]]);

            $stats = $this->post($webroot . "php/stats.php", [
                "user" => $settings["name"],
                "guestpw" => $settings["guestpw"],
            ]);
            $json = json_decode($stats, true);
            $this->assertIsArray($json, "Stats response is JSON");
            $this->assertArrayNotHasKey("error", $json, "Guest password grants access");
            $this->assertArrayHasKey("by_class", $json, "Full breakdowns are exposed");
            $this->assertSame(
                $flight2["class"],
                $json["by_class"][0]["class"],
                "Class breakdown matches the guest's flight"
            );
        } finally {
            $sth = $dbh->prepare("UPDATE users SET public = ?, guestpw = ? WHERE name = ?");
            $sth->execute([$original["public"], $original["guestpw"], $settings["name"]]);
        }
    }
}

/**
 * Private profile stats reject a wrong guest password
 */
class CheckPrivateWrongGuestPasswordStats extends WebTestCase {
    public function test() {
        global $webroot, $settings;

        $dbh = db_connect();
        $sth = $dbh->prepare("SELECT public, guestpw FROM users WHERE name = ?");
        $sth->execute([$settings["name"]]);
        $original = $sth->fetch();

        try {
            $sth = $dbh->prepare("UPDATE users SET public='N', guestpw = ? WHERE name = ?");
            $sth->execute([$settings["guestpw"], $settings["name"]]);

            $stats = $this->post($webroot . "php/stats.php", [
                "user" => $settings["name"],
                "guestpw" => "incorrect",
            ]);
            $json = json_decode($stats, true);
            $this->assertIsArray($json, "Stats response is JSON");
            $this->assertArrayHasKey("error", $json, "Wrong password is rejected");
            $this->assertStringContainsString(
                "password-protected",
                $json["error"],
                "Error explains the profile is password-protected"
            );
        } finally {
            $sth = $dbh->prepare("UPDATE users SET public = ?, guestpw = ? WHERE name = ?");
            $sth->execute([$original["public"], $original["guestpw"], $settings["name"]]);
        }
    }
}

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
