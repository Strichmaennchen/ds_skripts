# AGENTS.md

## Zweck

Dieses Repository enthält Tampermonkey-Userscripts für Die Stämme. Änderungen sollen
klein, nachvollziehbar und auf das betroffene Script begrenzt bleiben.

## Verzeichnisstruktur

- `produktiv/`: Aktive Scripts mit eigenem, gepflegtem Code.
- `öffentlich/`: Scripts, die ihren eigentlichen Code aus einer öffentlichen externen Quelle laden.
- `archiv/`: Nicht aktiv gepflegte oder zurückgestellte Scripts. Nur ändern, wenn dies ausdrücklich beauftragt wird.

## Baseline für Änderungen

- Vor Änderungen die vorhandene Funktion und das Tampermonkey-Metadaten-Header prüfen.
- `@name`, `@match`/`@include`, `@grant`, `@require`, `@downloadURL` und `@updateURL` nur ändern, wenn es für die Aufgabe erforderlich ist.
- Keine Zugangsdaten, Tokens, Webhook-URLs oder sonstige Geheimnisse in Scripts oder Commits speichern.
- Externe Quellen und `@require`-Abhängigkeiten nicht ungefragt ersetzen, einbetten oder aktualisieren.
- Bei Scripts aus `öffentlich/` den extern geladenen Quellcode nicht lokal duplizieren; Änderungen gehören an die Quelle oder müssen ausdrücklich beauftragt werden.
- Scripts aus `öffentlich/` dürfen nur bei einem ausdrücklichen Auftrag angepasst werden. Die
  reguläre Arbeit beschränkt sich auf Scripts in `produktiv/`.
- Dateinamen und bestehende Ordnerstruktur beibehalten, sofern keine Umorganisation verlangt wird.
- Nach Änderungen mindestens eine Syntaxprüfung durchführen und den Git-Status kontrollieren.
- Keine Änderungen an anderen Scripts vornehmen, nur weil sie ähnlich aussehen.

## Automatische Updates

- Jedes eigene Script mit lokal gepflegtem Code in `produktiv/` muss im Userscript-Header
  `@version`, `@downloadURL` und `@updateURL` enthalten.
- Beide URLs müssen auf die GitHub-Raw-Quelle unter
  `https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/` zeigen.
- Leerzeichen und Sonderzeichen im Dateinamen müssen URL-kodiert werden.
- Fehlt `@version`, ist `1.0.0` zu ergänzen. Jede vorhandene `@version` muss aus drei
  numerischen Komponenten im Format `MAJOR.MINOR.PATCH` bestehen, optional gefolgt von einem
  Pre-Release-Suffix. Bestehende Versionsnummern dürfen nur bei einer inhaltlichen
  Veröffentlichung erhöht werden.
- Vor jedem Commit eines geänderten Userscripts muss dessen `@version` erhöht werden. Eine
  Änderung darf nicht ohne passende Versionsanpassung committed werden.
- Bei jeder veröffentlichten Änderung muss die Versionsnummer erhöht und der Commit nach `main`
  gepusht werden, damit Tampermonkey die neue Version automatisch erkennen kann.

## Qualitätssicherung

- JavaScript muss syntaktisch gültig bleiben.
- Änderungen an DOM-Selektoren, Timing, Netzwerkzugriffen oder Spielaktionen besonders vorsichtig prüfen.
- Bei nicht eindeutig reproduzierbaren Spielabläufen die Unsicherheit dokumentieren, statt Verhalten zu erraten.
- Im Abschluss kurz angeben, welche Dateien geändert und welche Prüfungen ausgeführt wurden.

## Integrierter Browser

- Der integrierte Browser ist fuer Tests immer auf Deutsch zu verwenden: deutsche
  Sprache/Locale und eine deutschsprachige Seitenoberflaeche sicherstellen.
- Wenn ein integrierter Browser-Tab mit der relevanten Seite geteilt ist, sollen die fuer
  den Test relevanten Userscripts automatisch in diesen Tab injiziert werden.
- Standardmaessig ist das passende Script aus `produktiv/` zu injizieren. Wenn mehrere Scripts
  fuer die Seite relevant sind oder der Nutzer dies verlangt, koennen zusaetzlich alle passenden
  Scripts aus `produktiv/` und `oeffentlich/` injiziert werden.
- Die Injektion dient nur dem Testen im integrierten Browser und aendert keine Scriptdateien.
  Scripts aus `oeffentlich/` duerfen dadurch nicht bearbeitet werden.
- Nach einem Seitenneuladen muss die Injektion erneut ausgefuehrt werden, sofern kein
  persistenter Userscript-Mechanismus im Browser vorhanden ist.

## Verbindlicher Versions- und VerÃ¶ffentlichungsschritt

- Bei jeder Ã„nderung an einem Userscript muss vor dem Commit die `@version` des konkret
  geÃ¤nderten Scripts erhÃ¶ht werden: mindestens PATCH, bei grÃ¶ÃŸeren Ã„nderungen nach SemVer
  passend MINOR oder MAJOR.
- Reihenfolge vor jedem Commit und Push: Userscript-Version erhÃ¶hen, SyntaxprÃ¼fung ausfÃ¼hren,
  Git-Status kontrollieren, committen und nach `main` pushen.
- Ein Commit eines geÃ¤nderten Userscripts ohne passende VersionserhÃ¶hung ist nicht zulÃ¤ssig.

## Baseline-Erweiterungen

Projekt- oder Nutzeranforderungen können unterhalb dieses Abschnitts ergänzt werden. Spezifischere
`AGENTS.md`-Dateien in Unterordnern dürfen diese Regeln für ihren jeweiligen Bereich ergänzen.
