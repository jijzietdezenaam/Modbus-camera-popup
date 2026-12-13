// Standaardinstellingen. Home Assistant kan elk van deze waarden per keer
// overschrijven via de launch-parameters (zie README).
window.POPUP_CONFIG = {
  // go2rtc-app op Home Assistant
  go2rtc: "http://10.10.2.72:1984",

  // go2rtc-streamnaam -> label op het scherm
  labels: {
    voordeur: "Voordeur",
    voortuin: "Voortuin"
  },

  // Hoogte van een venster als deel van de schermhoogte
  tileHeight: 0.34,

  // Popup sluit zichzelf altijd na zoveel seconden zonder nieuwe opdracht
  maxSeconds: 600,

  // Logregels naar Home Assistant (webhook), voor foutzoeken. Leeg = uit.
  logUrl: "http://10.10.2.72:8123/api/webhook/camerapopup_log",

  // "mjpeg" (standaard): beeld als afbeelding, gebruikt de videodecoder van de
  // tv niet, dus wat je kijkt blijft gewoon spelen.
  // "mse": echte video via go2rtc; pauzeert op webOS de app eronder.
  mode: "mjpeg",

  // Als er na zoveel seconden nog geen beeld is: volgende methode proberen
  fallbackAfter: 8
};
