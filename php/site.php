<?php

/**
 * Helpers for rendering site-specific partials.
 *
 * Advertising, analytics and generated datasets differ per installation, so
 * they are kept out of version control (see .gitignore and INSTALL) and may be
 * absent in a fresh checkout. Rendering them through these helpers keeps a
 * missing file quiet: no PHP warning, no server error page spliced into the
 * document, and no dependency on server-side includes.
 */

/**
 * Include a site partial if it exists.
 *
 * If the primary file is missing and a fallback is given, the fallback is used
 * instead (e.g. a committed sample of a generated dataset).
 *
 * @param string $path Absolute path to the partial.
 * @param string|null $fallback Absolute path used when $path does not exist.
 */
function site_partial(string $path, ?string $fallback = null): void {
    if (!is_file($path) && $fallback !== null) {
        $path = $fallback;
    }
    if (is_file($path)) {
        include $path;
    }
}

/**
 * Whether the signed-in user's elite level removes ads (Gold or Platinum).
 *
 * Matches the client-side rule in login() in openflights.js, which replaces
 * the #ad pane for the same levels.
 *
 * @return bool
 */
function site_is_ad_free(): bool {
    $elite = $_SESSION["elite"] ?? "";
    return in_array($elite, ["G", "P"], true);
}

/**
 * Render the sidebar: shared navigation plus the deployer's ad slot.
 *
 * The classic map page opts out of the sidebar ad: its old float-based layout
 * cannot accommodate a tall unit inside #sideBar without pushing #resultbox
 * down. Public content pages keep the ad, except for Gold and Platinum
 * members, who are promised an ad-free site.
 *
 * @param string $root Absolute path to the OpenFlights root directory.
 * @param bool $withAd Whether to append the deployer's sidebar ad slot.
 */
function site_sidebar(string $root, bool $withAd = true): void {
    include_once $root . "/sidebar.php";
    if ($withAd && !site_is_ad_free()) {
        site_partial($root . "/html/ad-sidebar.html");
    }
}

/**
 * Render the banner ad slot of the classic map page.
 *
 * Gold and Platinum members get an empty slot. Hiding the pane afterwards in
 * JavaScript is not enough: ad scripts that have already loaded keep running
 * and can still show full-page ads.
 *
 * @param string $root Absolute path to the OpenFlights root directory.
 */
function site_banner_ad(string $root): void {
    if (!site_is_ad_free()) {
        site_partial($root . "/html/ad.html");
    }
}
