// ==UserScript==
// @name         Scheduler Flash
// @version      1.0.0
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Scheduler%20Flash.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Scheduler%20Flash.user.js
// @match        *://*.die-staemme.de/game.php?*&screen=place*&try=confirm
// @grant        none
// ==/UserScript==

CommandSender = {
    confirmButton: null,
    duration: null,
    dateNow: null,
    offset: null,
    init: function() {
        $($('#command-data-form').find('tbody')[0]).append(
            '<tr><td>Arrival:</td><td><input type="datetime-local" id="CStime" step=".001"> <button type="button" id="popupBtn" class="btn">Popup</button></td></tr>' +
            '<tr><td>Offset:</td><td><input type="number" id="CSoffset"> <button type="button" id="CSbutton" class="btn">Schedule</button></td></tr>'
        );
        this.confirmButton = $('#troop_confirm_submit');
        this.duration = $('#command-data-form').find('td:contains("Dauer:")').next().text().split(':').map(Number);
        this.offset = localStorage.getItem('CS.offset') || 0;
        this.dateNow = this.convertToInput(new Date());
        $('#CSoffset').val(this.offset);
        $('#CStime').val(this.dateNow);

        $('#CSbutton').click(function() {
            var offset = Number($('#CSoffset').val());
            var attackTime = CommandSender.getAttackTime();
            localStorage.setItem('CS.offset', offset);
            CommandSender.confirmButton.addClass('btn-disabled');
            setTimeout(function() {
                CommandSender.confirmButton.click();
            }, attackTime - Timing.getCurrentServerTime() + offset);
            this.disabled = true;
        });

        // Popup hinzufÃ¼gen
        $('#popupBtn').click(function() {
            var input = prompt("Gib die Ziel-Uhrzeit ein (HH:MM:SS oder HH:MM:SS.sss):", "");
            if (input) {
                var currentVal = $('#CStime').val();
                var datePart = currentVal.split('T')[0];
                var fullTime = datePart + 'T' + input;
                $('#CStime').val(fullTime);
                setTimeout(function() {
                    $('#CSbutton').click();
                }, 200);
            }
        });
    },
    getAttackTime: function() {
        var d = new Date($('#CStime').val().replace('T', ' '));
        d.setHours(d.getHours() - this.duration[0]);
        d.setMinutes(d.getMinutes() - this.duration[1]);
        d.setSeconds(d.getSeconds() - this.duration[2]);
        return d;
    },
    convertToInput: function(t) {
        t.setHours(t.getHours() + this.duration[0]);
        t.setMinutes(t.getMinutes() + this.duration[1]);
        t.setSeconds(t.getSeconds() + this.duration[2]);
        var a = {
            y: t.getFullYear(),
            m: t.getMonth() + 1,
            d: t.getDate(),
            time: t.toTimeString().split(' ')[0],
            ms: t.getMilliseconds()
        };
        if (a.m < 10) a.m = '0' + a.m;
        if (a.d < 10) a.d = '0' + a.d;
        if (a.ms < 100) a.ms = '0' + a.ms;
        if (a.ms < 10) a.ms = '00' + a.ms;
        return a.y + '-' + a.m + '-' + a.d + 'T' + a.time + '.' + a.ms;
    },
    addGlobalStyle: function(css) {
        var head, style;
        head = document.getElementsByTagName('head')[0];
        if (!head) return;
        style = document.createElement('style');
        style.type = 'text/css';
        style.innerHTML = css;
        head.appendChild(style);
    }
};
CommandSender.addGlobalStyle('#CStime, #CSoffset {font-size: 9pt;font-family: Verdana,Arial;}#CSbutton, #popupBtn {float:right;margin-left:5px;}');
var a = setInterval(function(){
    if (document.getElementById('command-data-form') && jQuery) {
        CommandSender.init();
        clearInterval(a);
    }
}, 1);
