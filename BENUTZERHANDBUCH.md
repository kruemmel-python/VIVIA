# VIVIA – Benutzerhandbuch (Android & Desktop)

> **VIVIA – Erst erleben. Dann navigieren.**  
> *Powered by TATARUS · Entwickelt von Ralf Krümmel ([github.com/kruemmel-python](https://github.com/kruemmel-python))*

---

## 1. Was ist VIVIA?

**VIVIA** ist eine vorausschauende 3D-Navigations-App.  
Der entscheidende Unterschied zu herkömmlichen Navigations-Apps:

Bevor du losfährst, **fährt VIVIA mögliche Routen zunächst virtuell ab** (*Virtuelle Probefahrt*). Dabei prüft sie nicht nur Entfernung und aktuelle Fahrzeit, sondern untersucht auch:
- **Aktuelle Baustellen, Sperrungen und Staus** direkt auf deiner Fahrstrecke (mit TomTom Live-Daten),
- **Aktuelles Wetter & amtliche DWD-Unwetterwarnungen** entlang der Strecke,
- **Voraussichtliche Stressbelastung** (wie entspannt oder anstrengend die Fahrt wird, ausgedrückt in **„Stressfreie Fahrt in %“** und einem simulierten Puls/Stresslevel),
- **Eigene Fahrerfahrungen** (VIVIA merkt sich abgeschlossene Fahrten in ihrem Erfahrungsgedächtnis).

Auf dieser Basis schlägt dir VIVIA die entspannteste und sinnvollste Route vor – und begründet ihre Empfehlung klar verständlich per Text und Sprachausgabe.

---

## 2. Schnellstart – Deine erste Navigation

### Schritt 1: Start & Ziel festlegen
Du hast **drei einfache Möglichkeiten**, Start und Ziel auszuwählen:
1. **Eintippen:** Oben im Suchfeld ist standardmäßig `Mein Standort (GPS)` als Start voreingestellt. Tippe dein Ziel ein (z. B. *„Halle (Saale) Hauptbahnhof“*) und drücke auf **`Starten`**.
2. **Erst auf der Karte erkunden (`🔍`):** Tippe einen Ort ein und drücke auf die **Lupe (`🔍`)**. VIVIA zeigt dir Suchtreffer an und fliegt direkt dorthin – so kannst du dir erst die Umgebung auf der Karte ansehen, bevor du navigierst.
3. **Direkt auf die Karte tippen:** Tippe eine beliebige Stelle auf der Karte an. Es öffnet sich ein kleines Menü:
   - **`🟢 Als Start`** – setzt diesen Punkt als Startpunkt
   - **`🔵 Als Ziel`** – setzt diesen Punkt als Ziel
   - **`👁 3D-Ansicht`** – zeigt dir die Umgebung aus Straßenperspektive und Fotos

### Schritt 2: Verkehrsmittel wählen
Unter der Suchleiste wählst du dein Fortbewegungsmittel (inkl. passendem 3D-Modell auf der Karte):
- **`🚗 Auto`** (`TATARUS_AUTO`)
- **`🚲 Fahrrad`** (`TATARUS_BIKE`)
- **`🚶 Fußgänger`** (`TATARUS_PEDESTRIAN`)

### Schritt 3: Virtuelle Probefahrt & Routenauswahl
Nach dem Tippen auf **`Starten`** führt VIVIA automatisch die **virtuelle Probefahrt** durch:
- Du siehst die geprüften Routen auf der 3D-Karte.
- Anschließend öffnet sich die **Routen-Übersicht** mit:
  - **VIVIA-Empfehlungstext:** Erklärt genau, welche Hindernisse/Baustellen gefunden wurden, wie hoch das Stresslevel war und welche Route empfohlen wird.
  - **Wetter- & Live-Verkehrs-Badges** sowie eventuelle **amtliche DWD-Warnungen**.
  - **Routenkarten:** Zeigen Fahrzeit, Entfernung, Anzahl echter Baustellen/Störungen und den Balken **„Stressfreie Fahrt: XX %“**.
- Tippe auf die gewünschte Route und starte mit **`▶ Navigation starten`**.

---

## 3. Warum nutzen Fahrrad und Fußgänger KEINE TomTom Live-Verkehrsdaten?

Vielleicht fällt dir auf, dass Live-Staudaten (grün/gelb/rot) und TomTom-Verkehrsmeldungen nur im **Auto-Modus** aktiv sind – nicht aber beim **Fahrrad** oder **Fußgänger**. Das hat sehr gute Gründe:

1. **Autostaus gelten nicht für Geh- und Radwege:**  
   TomTom Live-Verkehrsdaten messen ausschließlich die Geschwindigkeit von Autos und LKW auf Fahrbahnen. Wenn auf einer Hauptstraße Stau herrscht, kannst du zu Fuß auf dem Gehweg oder mit dem Fahrrad auf dem Radweg trotzdem ungehindert weiterkommen. Würde man Autostaus auf Fußgänger oder Radfahrer übertragen, wären die Zeiten und Warnungen falsch.
2. **Realistische Geh- und Radgeschwindigkeiten:**  
   - **Fußgänger** werden mit realistischem Gehtempo von ca. **4,5 km/h** (inkl. Ampeln und Überwegen – vergleichbar mit Google Maps) und auf dem kürzesten Fußweg berechnet.
   - **Fahrräder** werden mit realistischem Alltags-Stadttempo (**10–17,5 km/h**) über fahrradfreundliche Wege berechnet.
3. **Wetter & Unwetterwarnungen bleiben aktiv!**  
   Live-Wetter (Regen, Wind, Sichtweite) und amtliche **DWD-Unwetterwarnungen** werden auch für Fahrrad und Fußgänger live ausgewertet und fließen direkt in das Stresslevel und die Empfehlung ein.

---

## 4. Störungssymbole auf der Karte antippen

Auf der Route zeigt VIVIA gefundene Hindernisse direkt mit Symbolen an:
- **`🚧`** – Baustelle
- **`⛔`** – Straßensperrung
- **`⚠`** – Verkehrsstörung / Stau

**Tippe einfach auf ein Symbol**, um Details anzuzeigen:
- Art der Meldung & exakte Beschreibung (z. B. Straßenname / Abschnitt)
- Erwartete Verzögerung in Minuten
- Quelle (`TomTom Live` oder `Simuliert`)
- Button **`👁 3D-Ansicht an dieser Stelle`**, um dir den betroffenen Abschnitt sofort in der 3D-Ansicht anzuschauen.

> **Hinweis:** VIVIA filtert streng auf deine tatsächliche Fahrstrecke (innerhalb von ca. 24 Metern), damit gesperrte Nebenstraßen oder Baustellen in Nachbarorten deine Fahrzeit nicht verfälschen.

---

## 5. Aktive Navigation & Automatische Neuberechnung

Während der Navigation zeigt dir VIVIA:
- **Oben:** Den nächsten Abbiegehinweis mit genauer Meter-Angabe und Stummschalt-Button (`🔊` / `🔇`).
- **Unten:** Verbleibende Fahrzeit, Restkilometer, aktuelle Geschwindigkeit und den Button **`Beenden`**.
- **3D-Verfolgungskamera:** Die Karte dreht sich automatisch in deine Fahrtrichtung und folgt deinem 3D-Fahrzeug.

### Automatisches Neuberechnen bei Abweichung (Live-GPS)
- Wenn du im echten GPS-Betrieb (Haken bei *„Simulierte GPS-Fahrt“* **aus**) von der Route abweichst (mehr als ~65 Meter abseits der Strecke), erkennt VIVIA das automatisch.
- VIVIA lotst dich **nicht stur zurück zur alten Route**, sondern berechnet **im Hintergrund eine komplett neue Route direkt von deiner aktuellen Position zum Ziel** – ohne dass die Karte einfriert.
- Sobald die neue Route fertig ist, sagt VIVIA sie kurz an und führt dich nahtlos weiter.

### Test- / Demo-Fahrt
- Wenn du *„Simulierte GPS-Fahrt (für Test)“* aktiviert lässt, fährt VIVIA die Strecke zum Testen selbstständig ab: Auf geraden Abschnitten fährt sie zeitsparend schneller und bremst vor jeder Kreuzung rechtzeitig auf Echtzeit ab, damit die Sprachansagen genau zur Kreuzung passen.

---

## 6. Karten-Buttons am rechten Rand

| Symbol | Funktion |
|---|---|
| **🗺️** | **Kartenmodus wechseln:** Dunkel (3D-Gebäude) → Hell → Satellit |
| **3D / 2D** | Zwischen geneigter **3D-Perspektive** und senkrechter **2D-Draufsicht** umschalten |
| **👁** | **3D-Straßenansicht & Street View:** Zeigt die aktuelle Stelle in Bodennähe inkl. Fotos & Link zu Google Street View 360° |
| **◎** | **Mein Standort:** Zentriert die Karte auf deinen aktuellen GPS-Standort (auch schon vor Navigationsstart zum freien Erkunden!) |
| **🔑** | **TomTom Live-API Key:** Hier trägst du deinen kostenlosen TomTom-Key für echtes Live-Routing, Live-Verkehr & Baustellen ein |
| **⚙** | **Einstellungen & Info:** Sprachausgabe (TTS-Engine, Stimme, Geschwindigkeit, Tonhöhe) & App-Informationen |

---

## 7. Live-Verkehrsdaten einrichten (TomTom API-Key)

1. Erstelle einen kostenlosen Account auf [developer.tomtom.com](https://developer.tomtom.com) und kopiere deinen **API Key**.
2. Tippe in VIVIA auf das **Schlüssel-Symbol (`🔑`)**.
3. Füge deinen Key ein und tippe auf **Speichern**.
4. Ab sofort nutzt VIVIA für Autofahrten automatisch **echtes TomTom Live-Routing** (inkl. schneller Autobahnrouten), **Live-Verkehrsgeschwindigkeiten** und **aktuelle Baustellen/Sperrungen**.

> **Ohne Key:** VIVIA bleibt vollständig nutzbar! Routen werden dann über OpenStreetMap (OSRM) berechnet und fehlende Live-Verkehrsdaten ehrlich in **Grau** markiert (es werden keine falschen Live-Daten erfunden).

---

## 8. Einstellungen & Sprachausgabe (`⚙`)

Im Einstellungsmenü kannst du die Stimme von VIVIA individuell anpassen:
- **Android:** Wähle zwischen deiner installierten **System-/Google-Stimme** (sehr natürliche neuronale Stimmen) oder **eSpeak NG** (sofern als Open-Source-TTS-App installiert), inkl. Stimmenauswahl, Tempo und Tonhöhe.
- **Desktop:** Wähle zwischen **Auto / Piper Neural** (natürliche Offline-Stimme), **System / Edge Natural-Stimmen** (z. B. *Microsoft Katja/Conrad Natural*) oder **eSpeak NG**.
- Mit **`🔊 Stimme testen`** kannst du deine Auswahl sofort probehören.

---

## 9. Häufige Fragen (FAQ)

- **Warum ist meine Route grau statt grün/gelb/rot?**  
  Grau bedeutet, dass für diesen Abschnitt keine Live-Verkehrsdaten vorliegen (z. B. kein TomTom-Key eingetragen, sehr kleine Nebenstraße oder Fahrrad-/Fußgängermodus). VIVIA färbt fehlende Daten bewusst nie fälschlich grün.
- **Warum weicht die geschätzte Zeit bei Regen oder Sturm leicht ab?**  
  VIVIA berücksichtigt reale Open-Meteo-Wetterdaten (Niederschlag, Sichtweite) und amtliche DWD-Warnungen entlang der Strecke.
- **Wie komme ich aus Google Street View 360° zurück zu VIVIA?**  
  Google Street View 360° öffnet sich sauber in der externen Google-Maps-/Browser-App – über die normale Android-Zurück-Taste bist du sofort wieder in VIVIA.


---

## 10. Neu in VIVIA v1.1 – Komfort- & Prospektions-Funktionen

- **🏪 Geschäfte & Orte antippen:** Tippe auf ein Symbol auf der Karte (z. B. *dm*, *Rewe*, *Deichmann*, *Café*, *Bahnhof*), um Öffnungszeiten, Adresse, Etage, Telefon, Website und Barrierefreiheit zu sehen – und das Ziel direkt zu starten, als Zwischenstopp hinzuzufügen oder per **`⭐ Merken`** zu speichern.
- **⭐ Zuhause, Arbeit & Favoriten (1-Tap):** Über die Schnellleiste unter dem Suchfeld startest du mit einem Tipp direkt nach **🏠 Zuhause**, zur **💼 Arbeit** oder zu deinen gemerkten Orten. Verwalten kannst du alles unter **`⚙ → ⭐ Favoriten`**.
- **⛽ Schnell-Suche in der Nähe:** Tippe auf **`⛽ Tanken`**, **`⚡ Laden`**, **`🅿️ Parken`**, **`☕ Pause`** oder **`💊 Apotheke`** – VIVIA markiert die nächsten Treffer auf der Karte inkl. Entfernung & Öffnungszeiten und lässt dich jeden Treffer direkt als Ziel oder **Zwischenstopp** übernehmen.
- **➕ Zwischenstopps (Multi-Stopp):** Füge über **`+ Stopp`** (in der Suchleiste oder direkt im Karten-/POI-Popup) bis zu 4 Zwischenstopps hinzu.
- **⏱ „Wann am entspanntesten losfahren?“:** In der Routenübersicht vergleicht VIVIA automatisch **Jetzt**, **+15 min**, **+30 min** und **+60 min** und empfiehlt dir die entspannteste Abfahrtszeit.
- **🚦 Live-Tempolimit & 500-m-Vorwarnung:** Während der Autofahrt zeigt dir das HUD das aktuelle Tempolimit an und warnt dich 500 Meter vor jeder Baustelle oder Sperrung rechtzeitig per Sprachansage.
- **📊 Mein VIVIA-Fahrtenbuch:** Unter **`⚙ → 📊 Fahrtenbuch`** siehst du alle abgeschlossenen Fahrten, wie genau VIVIA die Fahrzeit vorhergesagt hat und welche Strecken das TACMR-Gedächtnis bereits gelernt hat.


---

## 11. Neu in VIVIA v1.2 – 🚗 Konvoi-Modus (Direktes Smartphone-P2P)

- **Gemeinsame Fahrt starten:** Tippe auf das **`🚗`-Symbol** am rechten Rand, gib deinen Namen ein und tippe auf **`Gemeinsame Fahrt erstellen`** (du erhältst sofort einen **6-stelligen Sitzungscode** und einen **QR-Code**). Andere Teilnehmer treten einfach mit diesem Code per direktem, DTLS-verschlüsseltem Smartphone-zu-Smartphone-P2P (WebRTC) bei.
- **Gemeinsame Live-Karte:** Du siehst alle Konvoi-Fahrzeuge live mit Tempo, Abstand entlang der Strecke, Verbindungsstatus (`Live` / `Verzögert` / `Funkloch`) und Pannen-Markierung.
- **Automatische Trennungserkennung:** Bleibt ein Partner an einer roten Ampel zurück (`> 500 m`) oder verpasst eine Ausfahrt, informiert VIVIA dich per Sprachansage und startet automatisch die **TATARUS-Treffpunkt-Simulation** (Vergleichstabelle für Parkplatz, Tankstelle & Raststätte mit Wartezeit).
- **Schnellnachrichten (`📻 Funk`):** 6 große Tasten (`⛽ Tanken`, `☕ Pause`, `🚻 Raststätte`, `🛞 Panne`, `👍 Alles OK`, `📍 Hier treffen`) – werden den anderen direkt vorgelesen.
- **Volle Kontrolle & Datenschutz:** Zwischenstopp-Änderungen erscheinen bei den anderen als Vorschlag (**`✓ Übernehmen`** / **`Ignorieren`**). Mit **`Konvoi verlassen`** stoppst du die Standortfreigabe sofort.
- **Solo-Testmodus:** Mit dem Haken *„Test-Partner ‚Michael‘ mitsimulieren“* kannst du Ampel-Trennung, verpasste Ausfahrt, Funkloch und Treffpunkt-Simulation jederzeit alleine ausprobieren!
