<?php
/**
 * Shared PayPal hosted-button component for the public pages.
 *
 * OpenFlights uses PayPal Website Payments Standard "hosted buttons": the
 * button id and its amounts live in the PayPal dashboard, and the form posts
 * the browser directly to PayPal. No API credentials or secrets are involved.
 *
 * The visible control is a normal <button> instead of PayPal's legacy GIF
 * image, so it scales with the layout, has a usable touch target and can be
 * styled consistently with the rest of the public site.
 */

/**
 * Render a hosted-button form.
 *
 * @param string     $buttonId Hosted button id from the PayPal dashboard.
 * @param array      $hidden   Extra hidden fields, name => value.
 * @param string     $label    Visible button label (already translated).
 * @param array|null $choice   Optional select field:
 *                             [
 *                               'name'    => 'os0',
 *                               'label'   => 'Support OpenFlights',
 *                               'options' => [
 *                                 ['value' => '...', 'label' => '...', 'selected' => true],
 *                               ],
 *                             ]
 */
function paypal_button(
    string $buttonId,
    array $hidden = [],
    string $label = 'Donate with PayPal',
    ?array $choice = null
): void {
    $escape = static function (string $value): string {
        return htmlspecialchars($value, ENT_QUOTES, 'UTF-8');
    };

    ?>
    <form class="paypal-form" action="https://www.paypal.com/cgi-bin/webscr" method="post">
      <input type="hidden" name="cmd" value="_s-xclick">
      <input type="hidden" name="hosted_button_id" value="<?php echo $escape($buttonId); ?>">
    <?php foreach ($hidden as $name => $value) : ?>
      <input type="hidden" name="<?php echo $escape($name); ?>" value="<?php echo $escape((string) $value); ?>">
    <?php endforeach; ?>
    <?php if ($choice !== null && !empty($choice['options'])) : ?>
      <label class="paypal-form__field">
        <span class="paypal-form__label"><?php echo $escape((string) ($choice['label'] ?? '')); ?></span>
        <select class="paypal-form__select" name="<?php echo $escape((string) ($choice['name'] ?? 'os0')); ?>">
        <?php foreach ($choice['options'] as $option) : ?>
          <option value="<?php echo $escape((string) ($option['value'] ?? '')); ?>"<?php echo !empty($option['selected']) ? ' selected' : ''; ?>><?php echo $escape((string) ($option['label'] ?? '')); ?></option>
        <?php endforeach; ?>
        </select>
      </label>
    <?php endif; ?>
      <button type="submit" name="submit" class="paypal-btn"><?php echo $escape($label); ?></button>
    </form>
    <?php
}
