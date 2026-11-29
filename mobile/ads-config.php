<?php
/**
 * Server-side ad configuration for the mobile app.
 *
 * Ads are off unless a deployment opts in. Copy ads-config.local.php.example
 * to ads-config.local.php and edit it to enable them; that file is gitignored
 * and never leaves the server.
 *
 * This endpoint intentionally emits JavaScript rather than JSON so the client
 * can read the configuration synchronously at boot. It never contacts an ad
 * network itself.
 */

$defaults = [
    'enabled' => false,
    'banner' => [
        'enabled' => true,
        // Deployment-specific AdSense identifiers. Leave empty in the repo;
        // set them in the gitignored ads-config.local.php.
        'client' => '',
        'slot' => '',
        'format' => 'auto',
        'full_width_responsive' => true,
        'mobile' => [
            'width' => 320,
            'height' => 50,
        ],
    ],
];

$config = $defaults;
$local = __DIR__ . '/ads-config.local.php';
if (is_file($local)) {
    $override = include $local;
    if (is_array($override)) {
        $config = array_replace_recursive($config, $override);
    }
}

header('Content-Type: application/javascript; charset=utf-8');
header('Cache-Control: no-store');

echo "if (!window.OpenFlightsAdsConfig) {\n";
echo '  window.OpenFlightsAdsConfig = '
    . json_encode($config, JSON_UNESCAPED_SLASHES)
    . ";\n";
echo "}\n";
