<?php

include_once 'locale.php';
include_once 'db_pdo.php';

$type = $_POST["type"] ?? null;
$name = $_POST["name"] ?? null;
$pw = $_POST["pw"] ?? null;
$oldpw = $_POST["oldpw"] ?? null;
$oldlpw = $_POST["oldlpw"] ?? null;
$email = $_POST["email"] ?? null;
$privacy = $_POST["privacy"] ?? null;
$editor = $_POST["editor"] ?? null;
$units = $_POST["units"] ?? null;
$guestpw = $_POST["guestpw"] ?? null;
$startpane = $_POST["startpane"] ?? null;
$locale = $_POST["locale"] ?? null; // override any value in URL/session

// 0 error
// 1 new
// 2 edited
// 10 reset

// Create new user
switch ($type) {
    case "NEW":
        $sth = $dbh->prepare("SELECT * FROM users WHERE name = ?");
        $sth->execute([$name]);
        if ($sth->fetch()) {
            die("0;" . _("Sorry, that name is already taken, please try another."));
        }
        break;

    case "EDIT":
    case "RESET":
        $uid = $_SESSION["uid"];
        $name = $_SESSION["name"];
        if (!$uid || empty($uid)) {
            die("0;" . _("Your session has timed out, please log in again."));
        }

        if ($type == "RESET") {
            $sth = $dbh->prepare("DELETE FROM flights WHERE uid = ?");
            $sth->execute([$uid]);
            $flights_deleted = $sth->rowCount();
            // Clear TripIt import mappings too: the flights are gone, and a
            // reset should let the user import them again if they choose.
            try {
                $sth = $dbh->prepare("DELETE FROM tripit_imported WHERE uid = ?");
                $sth->execute([$uid]);
            } catch (PDOException $e) {
                // Older installs may not have the table yet.
                error_log("settings.php RESET: " . $e->getMessage());
            }
            printf("10;" . _("Account reset, %s flights deleted."), $flights_deleted);
            exit;
        }

        // EDIT
        if ($oldpw && $oldpw != "") {
            $sth = $dbh->prepare("SELECT * FROM users WHERE name = ? AND (password = ? OR password = ?)");
            $sth->execute([$name, $oldpw, $oldlpw]);
            if (!$sth->fetch()) {
                die("0;" . _("Sorry, current password is not correct."));
            }
        }
        break;

    default:
        die("0;" . sprintf(_("Unknown action %s"), htmlspecialchars($type)));
}

// Note: Password is actually an MD5 hash of pw and username
if ($type == "NEW") {
    $sth = $dbh->prepare(
        "INSERT INTO users (name, password, email, public, editor, locale, units) VALUES (?, ?, ?, ?, ?, ?, ?)"
    );
    $success = $sth->execute([$name, $pw, $email, $privacy, $editor, $locale, $units]);
} else {
    // Preserve existing settings for fields omitted from the request, so a
    // partial update (e.g. changing only the password) doesn't wipe them out.
    $sth = $dbh->prepare("SELECT email, public, editor, guestpw, startpane, locale, units FROM users WHERE uid = ?");
    $sth->execute([$uid]);
    $current = $sth->fetch();

    $email = array_key_exists("email", $_POST) ? $email : $current["email"];
    $privacy = array_key_exists("privacy", $_POST) ? $privacy : $current["public"];
    $editor = array_key_exists("editor", $_POST) ? $editor : $current["editor"];
    $guestpw = array_key_exists("guestpw", $_POST) ? ($guestpw ?: null) : $current["guestpw"];
    $startpane = array_key_exists("startpane", $_POST) ? $startpane : $current["startpane"];
    $locale = array_key_exists("locale", $_POST) ? $locale : $current["locale"];
    $units = array_key_exists("units", $_POST) ? $units : $current["units"];

    $params = compact('email', 'privacy', 'editor', 'guestpw', 'startpane', 'locale', 'units', 'uid');
    // Only change password if old password matched and a new one was given
    if ($oldpw && $oldpw != "" && $pw && $pw != "") {
        $pwsql = "password = :pw, ";
        $params['pw'] = $pw;
    } else {
        $pwsql = "";
    }
    $sth = $dbh->prepare("
    UPDATE users
    SET $pwsql
        email = :email, public = :privacy, editor = :editor, guestpw = :guestpw,
        startpane = :startpane, locale = :locale, units = :units
    WHERE uid = :uid
");
    $success = $sth->execute($params);
}
if (!$success) {
    die("0;" . sprintf(_("Operation on user %s failed."), htmlspecialchars($name)));
}

// In all cases, change locale and units to user selection
$_SESSION['locale'] = $locale;
$_SESSION['units'] = $units;

if ($type == "NEW") {
    printf("1;" . _("Successfully signed up, now logging in..."));

    // Log in the user
    $uid = $dbh->lastInsertId();
    $_SESSION['uid'] = $uid;
    $_SESSION['name'] = $name;
    $_SESSION['editor'] = $editor;
    $_SESSION['elite'] = '';
    $_SESSION['units'] = $units;
} else {
    printf("2;" . _("Settings changed successfully, returning..."));
}
