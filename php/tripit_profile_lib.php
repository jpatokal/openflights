<?php

/**
 * Parse the read-only TripIt Profile object.
 *
 * Kept free of database/session dependencies so it can be unit tested.
 */

/**
 * Pick the best human-readable display name.
 *
 * Prefer TripIt's public display name, then a first/last name, then the
 * screen name (handle). Returns "" when no usable value is present.
 *
 * @param SimpleXMLElement|null $profile
 * @return string
 */
function tripit_profile_display_name($profile) {
    if (!is_object($profile)) {
        return "";
    }

    $public = isset($profile->public_display_name)
        ? trim((string) $profile->public_display_name)
        : "";
    if ($public !== "") {
        return $public;
    }

    $first = isset($profile->first_name) ? trim((string) $profile->first_name) : "";
    $last = isset($profile->last_name) ? trim((string) $profile->last_name) : "";
    $full = trim($first . " " . $last);
    if ($full !== "") {
        return $full;
    }

    return isset($profile->screen_name) ? trim((string) $profile->screen_name) : "";
}

/**
 * @param SimpleXMLElement|null $profile
 * @return string
 */
function tripit_profile_screen_name($profile) {
    if (!is_object($profile) || !isset($profile->screen_name)) {
        return "";
    }
    return trim((string) $profile->screen_name);
}
