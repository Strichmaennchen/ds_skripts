// ==UserScript==
// @name         Berichte: Buttons oberhalb
// @version      1.1.1
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Berichte_Buttons%20oberhalb.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Berichte_Buttons%20oberhalb.user.js
// @description  Zeigt die Buttons, die unterhalb der Berichteübersicht sind, auch oberhalb an.
// @author       Jummox
// @match        https://*.die-staemme.de/game.php?*screen=report*
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    // Abschnitt 1: Buttons der Berichteübersicht
    let reportList = $('#report_list');
    if (reportList.length) {
        reportList.next().clone().insertBefore(reportList);
    }

    $('select[name="group_id"]').on('change', function() {
        $('select[name="group_id"]').val(this.value);
    });

    // Abschnitt 2: Weiterleiten-Button oberhalb der Berichtsliste
    $('form[action*="publish_and_forward_many"]').each(function() {
        const form = $(this);
        const reportList = form.find('ul').first();
        const forwardButton = form.find('input[type="submit"][value="Weiterleiten"]').first();
        if (reportList.length && forwardButton.length) {
            forwardButton.clone().insertBefore(reportList);
        }
    });
})();
