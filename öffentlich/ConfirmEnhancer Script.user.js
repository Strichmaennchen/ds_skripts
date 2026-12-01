// ==UserScript==
// @name         ConfirmEnhancer Script
// @namespace    http://tampermonkey.net/
// @version      1.0.0
// @description  Load and execute ConfirmEnhancer script from an external source
// @author       You
// @match        https://*.die-staemme.de/game.php?*&screen=place&try=confirm
// @match        https://*.die-staemme.de/game.php?screen=place&try=confirm
// @match        https://*.die-staemme.de/game.php?*&screen=place&try=confirm*
// @match        https://*.die-staemme.de/game.php?screen=place&try=confirm*
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    // Load the external script
    $.getScript('https://media.innogames.com/com_DS_NL/scripts/ConfirmEnhancer_206293.js')
        .done(function() {
            console.log('Script loaded and executed successfully.');
        })
        .fail(function(jqxhr, settings, exception) {
            console.error('Failed to load script:', exception);
        });
})();
