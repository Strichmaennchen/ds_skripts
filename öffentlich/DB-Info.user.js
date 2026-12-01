// ==UserScript==
// @name            DB-Info
// @version         1.4.0
// @description     Displays DB information if available
// @author          mkich, suilenroc, SxR, Osse, Knueppel-Kutte
// @include      https://*.die-staemme.de/game.php?*screen=info_village*
// @include      https://*.die-staemme.de/game.php?*screen=overview_villages*
// @include      https://*.die-staemme.de/game.php?*screen=overview*
// @include      https://*.die-staemme.de/game.php?*screen=settings*
// ==/UserScript==

let win = typeof unsafeWindow != 'undefined' ? unsafeWindow : window;

//Konfigurationen

//Aktiviert/Deaktiviert die Anzeige der Datenbankinfos auf der Dorfinfoseite
win.showVillageDetails = true;
//Wenn true, dann wird beim Öffenen einer Dorfinfoseite automatisch die Datenbank abgefragt
win.autoLoadVillageDetails = true;

//Aktiviert/Deaktiviert die Anzeige der Datenbank in der Dorfübersicht
win.showVillageOverviewWideget = true;

//Aktiviert/Deaktiviert die Anzeige des Datenbankabfragebuttons in der eintreffenden Übersicht
win.showButtonOnAttackScreen = true;

//Konfiguration für den verwendeten DB-Server
win.serverConfig = {
    tribalwarsAPI: "https://staemmedb.de/api/v1/tribalwars",
    overviewAPI: "https://staemmedb.de/api/v1/tribalwars/overview",
    overviewVillagesAPI: "https://staemmedb.de/api/v1/tribalwars/overview_villages",
    infoVillageAPI: "https://staemmedb.de/api/v1/tribalwars/info_village",
    settingsAPI: "https://staemmedb.de/api/v1/tribalwars/settings",
    villageDetail: "https://staemmedb.de/villageInfo?id=$$village$$",
    reportPage: "https://staemmedb.de/showReport?id=$$reportID$$",
    allReportsPage: "https://staemmedb.de/reportsOverview?coord_x=$$x$$&coord_y=$$y$$",
}

win.$.ajaxSetup({ cache: true });
win.$.getScript("https://media.innogames.com/com_DS_DE/Scriptdatenbank/userscript_main/726_DB_Info_SxR_suilenrocm_MKich_Osse_Knueppel-Kutte.js");
