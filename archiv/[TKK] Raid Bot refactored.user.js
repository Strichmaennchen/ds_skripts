// ==UserScript==
// @name         [TKK] Raid Bot refactored
// @version      1.0.0
// @author       Strichmaennchen (ursprünglich TiKayKhan)
// @description  Tribal Wars - Raid Bot
// @include      https://*.die-staemme.de/game.php?*screen=place&mode=scavenge*
// @exclude      https://*.die-staemme.de/game.php?*screen=place&mode=scavenge_mass*
// ==/UserScript==

(function(root, $) {
    'use strict';

    const ready = (selector, callback) => {
        $(selector).length ? callback() : setTimeout(() => ready(selector, callback), 100);
    };

    (function inject() {
        if (typeof game_data === 'undefined') {
            setTimeout(inject, 100);
        } else {
            const game = {
                world: game_data.world,
                ui: () => { return UI },
                scavenge: () => { return ScavengeScreen }
            };

            const check = abc => {
                if ($('div#bot_check, div#popup_box_bot_protection').length) {
                    let html = '<h2 style="text-align: center; color: red;">' + Date() + '</h2>';

                    if ($('div#bot_check').length) {
                        $('div#bot_check').append(html);
                    } else {
                        $('div.popup_box_content').append(html);
                    }

                    // external Anti-Bot-Check
                    if (abc) {
                        $('div#bot_check, div#popup_box_bot_protection').find('iframe').css('padding', '4px 3px 2px 4px').css('background-color', '#abc');

                        root.document.title = 'TKK ABC';
                    }

                    return false;
                } else {
                    return true;
                }
            };

            ready('table.candidate-squad-widget td:last', () => {
                // ============================
                // CONFIG
                //============================
                const unitList = ["spear", "sword", "axe", "light", "heavy"];
                const distribution = {
                    1: [[1]],
                    2: [[2/7, 5/7], [1]],
                    3: [[1/8, 2/8, 5/8], [1/3, 2/3], [1]],
                    4: [[2/26, 3/26, 6/26, 15/26], [2/11, 3/11, 6/11], [2/5, 3/5], [1]]
                };

                // ============================
                // UI CREATION
                //============================
                function renderUnitConfig() {
                    return `
            <div id="unit-config" style="margin-bottom:10px; padding:10px; border:1px solid #999;">
                <strong>Einheiten auswählen:</strong><br>
                - Check / Uncheck, um Einheit zu verwenden<br>
                - Positive Zahl = Maximum von Eingabe und verfügbaren Einheiten wird verwendet<br>
                - Negative Zahl = Maximum von verfügbaren Einheiten - Eingabe und 0 wird verwendet<br>
                ${unitList.map(u => `
                    <label style="margin-right:15px;">
                        <input type="checkbox" class="unit-check" data-unit="${u}" checked>
                        ${u}
                    </label>
                    <input type="number" class="unit-input" data-unit="${u}" value="-1" style="width:70px;">
                    <br>
                `).join('')}
                <br>
                <button id="start-raid" class="btn" style="margin-top:10px;">Start</button>
            </div>
        `;
                }
                $('table.candidate-squad-widget').before(renderUnitConfig());

                // ============================
                // UI BEHAVIOR
                //============================
                $('.unit-check').on('change', function () {
                    const unit = $(this).data('unit');
                    $(`.unit-input[data-unit="${unit}"]`).prop('disabled', !this.checked);
                });

                $('#start-raid').on('click', function () {
                    $(this).prop('disabled', true);
                    console.log("[TKK] Raid Bot: runRaid()");
                    runRaid();
                });

                // ============================
                //UNIT EXTRACTION
                //============================
                function getAvailableUnits() {
                    const units = {};

                    unitList.forEach(unit => {
                        const isChecked = $(`.unit-check[data-unit="${unit}"]`).is(':checked');
                        if (!isChecked) return;

                        const inputVal = parseInt($(`.unit-input[data-unit="${unit}"]`).val() || 0);

                        const match = $(`a[data-unit="${unit}"]`).text().match(/\d+/);
                        const available = parseInt(match ? match[0] : 0);

                        let quantity = 0;
                        if (inputVal >= 0) quantity = Math.min(available, inputVal);
                        else quantity = Math.max(0, available + inputVal);

                        units[unit] = { quantity };
                    });

                    return units;
                }

                // ============================
                // RAID LOOP
                //============================
                function runRaid() {
                    if (!check()) return;

                    function getLongestCountdownSeconds() {
                        let maxSeconds = 0;

                        $('span.return-countdown').each(function () {
                            let [h, m, s] = $(this).text().split(':').map(Number);
                            let total = h * 3600 + m * 60 + s;
                            if (total > maxSeconds) maxSeconds = total;
                        });

                        return maxSeconds;
                    }
                    let longest = getLongestCountdownSeconds();
                    if (longest > 0) {
                        let delay = longest * 1000 + 10000; // +10s Puffer
                        console.log(`[TKK] Raid Bot: Delay = ${longest} Sekunden | ${(longest / 60).toFixed(2)} Minuten | ${(longest / 3600).toFixed(2)} Stunden`);
                        return setTimeout(runRaid, delay);
                    }

                    const raids = $('a.free_send_button').length;
                    if (!raids) return setTimeout(runRaid, 5000);

                    const units = getAvailableUnits();

                    for (let i = 0; i < raids; i++) {
                        const assignments = {};
                        let skip = false;

                        const distRow = distribution[raids][i];

                        for (let ii = 0; ii < distRow.length; ii++) {
                            let counter = 0;
                            assignments[ii] = {};

                            for (const unit in units) {
                                const fraction = distRow[ii];
                                const quantity = Math.floor(units[unit].quantity * fraction);

                                counter += quantity;
                                assignments[ii][unit] = quantity;
                            }

                            if (counter < 10) {
                                skip = true;
                                break;
                            }
                        }

                        if (!skip) {
                            return executeRaid(assignments, 0);
                        }

                        if (i === raids - 1) {
                            $('#start-raid').prop('disabled', false);
                            game.ui().ErrorMessage('[TKK] Raid Bot: Es sind nicht genug Einheiten im Dorf!');
                        }
                    }
                }


                // ============================
                // RAID EXECUTION
                // ============================
                function executeRaid(assignments, step) {
                    if (!check()) return;

                    setTimeout(() => {
                        for (const unit in assignments[step]) {
                            const quantity = assignments[step][unit];
                            if (quantity) game.scavenge().candidate_squad.setUnitCount(unit, quantity);
                        }

                        setTimeout(() => {
                            $('a.free_send_button:last').mousedown().click().mouseup();

                            setTimeout(() => {
                                if (assignments[step + 1]) executeRaid(assignments, step + 1);
                                else runRaid();
                            }, 5000);

                        }, 1000);

                    }, 1000);
                }

            });

        }
    })();
})(this, jQuery);
