// ==UserScript==
// @name			Deffinfo
// @author			Boggler, Skype: boggler2306, updated: eragon2496
// @version			3.0
// @description		Zählt auf der Seite >Truppen-Verteidigung< die Unterstützungen jedes Spielers zusammen und bietet eine Funktion um diese zu exportieren und die Truppen Spielerweise zurückzuschicken. Fasst auf der Seite >Truppen-Unterstützungen< die Truppen ausserhalb Dörfer- und Spielerweise zusammen (auch hier kann man die Infos exportieren und Spieler/Dörferweise Truppen abziehen) und zeigt auf den Seiten >Übersicht-Truppen-Im Dorf<, >Versammlungsplatz-Truppen< und in der Dorfansicht an, wieviele "Deffs" im Dorf sind. Deffs berechnen sich anhand der Kampfkraft einer definierten Deff welche man in den >Einstellungen< definieren kann.
// @include			https://de*.die-staemme.de/game.php*screen=settings*
// @include			https://de*.die-staemme.de/game.php*mode=units*
// @include			https://de*.die-staemme.de/game.php*screen=overview
// @include			https://de*.die-staemme.de/game.php*screen=overview*t=*
// @include			https://de*.die-staemme.de/game.php*t=*screen=overview*
// @exclude			https://de*.die-staemme.de/game.php*mode=notify*
// @license			Creative Commons by-nc-sa
// ==/UserScript==

let win = typeof unsafeWindow != 'undefined' ? unsafeWindow : window;
win.$.ajaxSetup({ cache: true });
win.$.getScript('https://media.innogames.com/com_DS_DE/Scriptdatenbank/userscript_main/170_deffinfo_boggler_eragon2496.js');