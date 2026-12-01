// ==UserScript==
// @name        	CustomMap
// @description 	Ergaenzt modifizierte  die Karte
// @author      	suilenroc
// @version     	3.1
// @match     		https://*.die-staemme.de/game.php?*screen=map*
// ==/UserScript==

var win = typeof unsafeWindow != 'undefined' ? unsafeWindow : window;

//Init-Script
	win.ownerCheck = true;
	win.showCustomIcons = true;

// --- Anfang einstellbare Variablen ------
	// bilder nur von https://de<Welt>.die-staemme.de/graphic/ + euer png text -> https://forum.die-staemme.de/index.php?threads/ds-ziel-urls-und-bild-urls-f%C3%BCr-die-schnellleiste.87873/
	// Format ['taste', "bild.png", "farbe","Name"]
	// ['l', "", "red","Entfernen"] muss immer enthalten taste kann aber geändert werden
	
	win.options = [
		['1', "unit_map/axe.png", "red", "OFF"],
		['2', "unit_map/sword.png", "blue", "DEFF"],
        ['3', "unit_map/spy.png", "white", "UNKNOWN"],
		['4', "unit_map/axe.png", "orange", "OFF BUNKER"],
        ['5', "unit_map/sword.png", "orange", "DEF BUNKER"],
        ['6', "buildings/wall.png", "orange", "UNKNOWN BUNKER"],
		['e', "", "red", "Entfernen"]
	]
 // --- Ende einstellbare Variablen ------

win.$.ajaxSetup({ cache: true });
win.$.getScript('https://media.innogames.com/com_DS_DE/Scriptdatenbank/userscript_main/620_personalisierte_kartenicons_suilenroc.js');

