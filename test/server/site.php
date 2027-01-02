<?php

include_once dirname(__FILE__) . '/config.php';
require_once dirname(__FILE__) . '/../../php/site.php';

/**
 * site_sidebar() renders the shared navigation everywhere, but the deployer's
 * ad slot must be skippable: the classic map page opts out because its legacy
 * float layout cannot accommodate a tall unit inside #sideBar.
 */
class SiteSidebarAdTest extends UnitTestCase {
    private function makeRoot(string $nav, string $ad): string {
        $root = sys_get_temp_dir() . '/of-sidebar-' . uniqid('', true);
        mkdir($root);
        file_put_contents($root . '/sidebar.php', "<?php echo '" . $nav . "';");
        mkdir($root . '/html');
        file_put_contents($root . '/html/ad-sidebar.html', $ad);

        return $root;
    }

    private function removeRoot(string $root): void {
        @unlink($root . '/html/ad-sidebar.html');
        @rmdir($root . '/html');
        @unlink($root . '/sidebar.php');
        @rmdir($root);
    }

    private function render(string $root, bool $withAd): string {
        ob_start();
        site_sidebar($root, $withAd);

        return ob_get_clean();
    }

    public function test() {
        // Default (public content pages): navigation and ad slot both render.
        $root = $this->makeRoot('SIDEBAR_NAV', 'SIDEBAR_AD');
        try {
            $html = $this->render($root, true);
        } finally {
            $this->removeRoot($root);
        }
        $this->assertStringContainsString('SIDEBAR_NAV', $html);
        $this->assertStringContainsString('SIDEBAR_AD', $html);

        // Classic map page: navigation renders, ad slot is skipped.
        $root = $this->makeRoot('SIDEBAR_NAV', 'SIDEBAR_AD');
        try {
            $html = $this->render($root, false);
        } finally {
            $this->removeRoot($root);
        }
        $this->assertStringContainsString('SIDEBAR_NAV', $html);
        $this->assertStringNotContainsString('SIDEBAR_AD', $html);
    }

    /**
     * Gold and Platinum members are promised an ad-free site, so the ad slot
     * is skipped for them even on pages that keep it for everyone else.
     */
    public function testEliteLevels() {
        $saved = $_SESSION ?? null;
        $expected = ['' => true, 'X' => true, 'S' => true, 'G' => false, 'P' => false];
        try {
            foreach ($expected as $elite => $showsAd) {
                $_SESSION = ['elite' => $elite];
                $root = $this->makeRoot('SIDEBAR_NAV', 'SIDEBAR_AD');
                try {
                    $html = $this->render($root, true);
                } finally {
                    $this->removeRoot($root);
                }
                $this->assertStringContainsString('SIDEBAR_NAV', $html);
                if ($showsAd) {
                    $this->assertStringContainsString('SIDEBAR_AD', $html, "elite '$elite'");
                } else {
                    $this->assertStringNotContainsString('SIDEBAR_AD', $html, "elite '$elite'");
                }
            }
        } finally {
            $_SESSION = $saved;
        }
    }

    /**
     * The map page's banner slot follows the same rule. It has to be left out
     * on the server, since an ad script that has loaded cannot be unloaded.
     */
    public function testBannerAdEliteLevels() {
        $saved = $_SESSION ?? null;
        $expected = ['' => true, 'X' => true, 'S' => true, 'G' => false, 'P' => false];
        $root = $this->makeRoot('SIDEBAR_NAV', 'SIDEBAR_AD');
        file_put_contents($root . '/html/ad.html', 'BANNER_AD');
        try {
            // Not signed in: the slot renders.
            $_SESSION = [];
            ob_start();
            site_banner_ad($root);
            $this->assertStringContainsString('BANNER_AD', ob_get_clean(), 'signed out');

            foreach ($expected as $elite => $showsAd) {
                $_SESSION = ['elite' => $elite];
                ob_start();
                site_banner_ad($root);
                $html = ob_get_clean();
                if ($showsAd) {
                    $this->assertStringContainsString('BANNER_AD', $html, "elite '$elite'");
                } else {
                    $this->assertSame('', $html, "elite '$elite'");
                }
            }
        } finally {
            $_SESSION = $saved;
            @unlink($root . '/html/ad.html');
            $this->removeRoot($root);
        }
    }
}
