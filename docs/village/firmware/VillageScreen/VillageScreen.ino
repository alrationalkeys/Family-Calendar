/*
  North Pole Village — touchscreen remote (Board S, "village-screen")
  ------------------------------------------------------------------
  A 2.8" ESP32 touchscreen ("Cheap Yellow Display", ESP32-2432S028R) that sits in the village and sends the same
  commands the wall / phone already send to Board A (village-fx). It changes nothing on the other boards.

  Board:      ESP32-2432S028R. The two-USB version (micro-USB + USB-C) has an ST7789 screen; the one-USB version an
              ILI9341. Set SCREEN_ST7789 below to match (wrong one = mirrored / odd colours, nothing breaks).
  Arduino:    Tools > Board > "ESP32 Dev Module", Partition Scheme "Minimal SPIFFS (1.9MB APP with OTA)".
  Library:    LovyanGFX (Library Manager, by lovyan03). That's the only one.
  Secrets:    copy ../secrets.h.example into this folder as secrets.h and fill in the Wi-Fi (same as the other boards).

  How it finds Board A: Board A says "village-fx" on UDP 4210 every 5 s; the screen listens for that (new router /
  new address = nothing to set). Falls back to village-fx.local.

  Safety: the TRAIN only moves when someone taps Train and then taps it again within 4 s (Alex's dogs). Nothing on this
  screen ever starts the train by itself.

  First time / touches land in the wrong place: hold a finger on the screen while plugging it in -> it asks you to tap
  4 corners and remembers that.
*/
#define LGFX_USE_V1
#include <LovyanGFX.hpp>
#include <WiFi.h>
#include <WiFiUdp.h>
#include <HTTPClient.h>
#include <ESPmDNS.h>
#include <ArduinoOTA.h>
#include <Preferences.h>
#include "secrets.h"

#define FIRMWARE_VERSION "S-2026.12.29a"
#define SCREEN_ST7789 1          // 1 = two-USB board (ST7789), 0 = one-USB board (ILI9341)
#define SCREEN_INVERT 0          // colours look like a photo negative? set 1
#define SCREEN_ROTATION 1        // 1 = landscape, USB on the right. Use 3 to flip it.

const char* MY_NAME = "village-screen";
const char* FX_NAME = "village-fx";
const int DISC_PORT = 4210;
const unsigned long DIM_AFTER_MS = 60UL * 1000;      // dim after a minute untouched
const unsigned long OFF_AFTER_MS = 15UL * 60 * 1000; // dark after 15 minutes; a tap brings it back

// ---------------------------------------------------------------- the screen + touch ----
class LGFX : public lgfx::LGFX_Device {
#if SCREEN_ST7789
  lgfx::Panel_ST7789 _panel;
#else
  lgfx::Panel_ILI9341 _panel;
#endif
  lgfx::Bus_SPI _bus;
  lgfx::Light_PWM _light;
  lgfx::Touch_XPT2046 _touch;
 public:
  LGFX() {
    { auto c = _bus.config();
      c.spi_host = HSPI_HOST; c.spi_mode = 0; c.freq_write = 40000000; c.freq_read = 16000000;
      c.pin_sclk = 14; c.pin_mosi = 13; c.pin_miso = 12; c.pin_dc = 2;
      _bus.config(c); _panel.setBus(&_bus); }
    { auto c = _panel.config();
      c.pin_cs = 15; c.pin_rst = -1; c.pin_busy = -1;
      c.panel_width = 240; c.panel_height = 320;
      c.readable = true;
      c.invert = SCREEN_INVERT; c.rgb_order = false;
      c.bus_shared = false;
      _panel.config(c); }
    { auto c = _light.config();
      c.pin_bl = 21; c.invert = false; c.freq = 12000; c.pwm_channel = 7;
      _light.config(c); _panel.setLight(&_light); }
    { auto c = _touch.config();                      // the touch chip has its own pins on this board
      c.x_min = 300; c.x_max = 3900; c.y_min = 200; c.y_max = 3700;
      c.pin_int = 36; c.bus_shared = false; c.offset_rotation = 0;
      c.spi_host = VSPI_HOST; c.freq = 1000000;
      c.pin_sclk = 25; c.pin_mosi = 32; c.pin_miso = 39; c.pin_cs = 33;
      _touch.config(c); _panel.setTouch(&_touch); }
    setPanel(&_panel);
  }
};
LGFX lcd;
Preferences prefs;
WiFiUDP disc;

// ---------------------------------------------------------------- colours ----
const uint32_t BG = 0x1B1410, INK = 0xF6EAD8, DIM = 0xB9A892, GOLD = 0xF2C46D, RED = 0xB3261E, GREEN = 0x1F6B3A,
               BLUE = 0x2C5C8A, PURPLE = 0x6B3A8C, PINK = 0xB83C74, GREY = 0x3A2B22;

// ---------------------------------------------------------------- buttons ----
struct Btn { const char* label; const char* sub; const char* path; uint32_t col; int x, y, w, h; };
// path: a Board A URL. "TRAIN" is special (tap twice), "RINK" toggles on/off from the status.
Btn BTNS[] = {
  {"Tree",       "show",        "/cmd?do=tree",    GREEN,  0, 0, 0, 0},
  {"Rachell",    "show",        "/cmd?do=rachell", PINK,   0, 0, 0, 0},
  {"Carols",     "",            "/cmd?do=carol",   PURPLE, 0, 0, 0, 0},
  {"Train",      "tap twice",   "TRAIN",           RED,    0, 0, 0, 0},
  {"Stop",       "train",       "/train?do=stop",  GREY,   0, 0, 0, 0},
  {"Rink",       "",            "RINK",            BLUE,   0, 0, 0, 0},
  {"Wake",       "up",          "/cmd?do=wake",    0x8A6A1E, 0, 0, 0, 0},
  {"Sleep",      "",            "/cmd?do=sleep",   0x2B2E4A, 0, 0, 0, 0},
};
const int NB = sizeof(BTNS) / sizeof(BTNS[0]);

// ---------------------------------------------------------------- state ----
IPAddress fxIP;                    // learned from Board A's broadcast
String modeText = "Looking for the village...", trainText = "", note = "";
bool rinkOn = false, reachable = false;
unsigned long lastTouch = 0, lastPoll = 0, noteUntil = 0, trainArmedUntil = 0, trainArmedAt = 0;
int lightLevel = -1;

// ---------------------------------------------------------------- talking to Board A ----
String fxBase() {
  if (fxIP != IPAddress(0, 0, 0, 0)) return String("http://") + fxIP.toString();
  return String("http://") + FX_NAME + ".local";
}

bool fxGet(const String& path, String* body = nullptr, int timeoutMs = 2500) {
  if (WiFi.status() != WL_CONNECTED) return false;
  HTTPClient http;
  http.setConnectTimeout(timeoutMs); http.setTimeout(timeoutMs);
  if (!http.begin(fxBase() + path)) return false;
  int code = http.GET();
  if (code == 200 && body) *body = http.getString();
  http.end();
  return code == 200;
}

void listenForBoards() {
  for (int k = 0; k < 8; k++) {
    int n = disc.parsePacket();
    if (n <= 0) return;
    char buf[64]; int len = disc.read(buf, 63); if (len < 0) len = 0; buf[len] = 0;
    if (!strcmp(buf, FX_NAME)) fxIP = disc.remoteIP();
  }
}

String lineAfter(const String& s, const char* key) {
  int i = s.indexOf(key);
  if (i < 0) return "";
  i += strlen(key);
  int e = s.indexOf('\n', i);
  return s.substring(i, e < 0 ? s.length() : e);
}

void poll() {
  String s;
  reachable = fxGet("/status", &s);
  if (!reachable) { modeText = "Can't reach the village"; return; }
  String mode = lineAfter(s, "Mode: ");
  int cut = mode.indexOf(" ("); if (cut > 0) mode = mode.substring(0, cut);
  bool manual = s.startsWith("MANUAL");
  modeText = mode.length() ? mode : String("?");
  modeText.setCharAt(0, toupper(modeText[0]));
  if (manual) modeText += " - manual";
  String rink = lineAfter(s, "Rink speed: ");
  rinkOn = rink.toInt() > 0;
  String t;
  if (fxGet("/train?do=status", &t, 1500)) {
    t.trim();
    int nl = t.indexOf('\n'); if (nl > 0) t = t.substring(0, nl);
    trainText = t.length() > 38 ? t.substring(0, 38) : t;
  } else trainText = "";
}

// ---------------------------------------------------------------- drawing ----
void layout() {
  int W = lcd.width(), H = lcd.height(), top = 46, gap = 6, cols = 4, rows = 2;
  int bw = (W - gap * (cols + 1)) / cols, bh = (H - top - gap * (rows + 1)) / rows;
  for (int i = 0; i < NB; i++) {
    BTNS[i].x = gap + (i % cols) * (bw + gap);
    BTNS[i].y = top + gap + (i / cols) * (bh + gap);
    BTNS[i].w = bw; BTNS[i].h = bh;
  }
}

void drawButton(int i, bool pressed = false) {
  Btn& b = BTNS[i];
  uint32_t col = b.col;
  const char* sub = b.sub;
  if (!strcmp(b.path, "RINK")) { sub = rinkOn ? "on - tap off" : "off - tap on"; if (rinkOn) col = 0x3F86C4; }
  if (!strcmp(b.path, "TRAIN") && millis() < trainArmedUntil) { col = 0xE0402F; sub = "tap again!"; }
  if (pressed) col = GOLD;
  lcd.fillRoundRect(b.x, b.y, b.w, b.h, 10, lcd.color888(col >> 16, (col >> 8) & 255, col & 255));
  lcd.setTextColor(pressed ? TFT_BLACK : TFT_WHITE);
  lcd.setTextDatum(middle_center);
  lcd.setFont(&fonts::FreeSansBold9pt7b);
  lcd.drawString(b.label, b.x + b.w / 2, b.y + b.h / 2 - (sub[0] ? 8 : 0));
  if (sub[0]) { lcd.setFont(&fonts::Font2); lcd.drawString(sub, b.x + b.w / 2, b.y + b.h / 2 + 14); }
}

void drawHeader() {
  lcd.fillRect(0, 0, lcd.width(), 44, lcd.color888(BG >> 16, (BG >> 8) & 255, BG & 255));
  lcd.setTextDatum(top_left);
  lcd.setFont(&fonts::FreeSansBold9pt7b);
  lcd.setTextColor(lcd.color888(0xF2, 0xC4, 0x6D));
  lcd.drawString("North Pole Village", 8, 4);
  lcd.setFont(&fonts::Font2);
  lcd.setTextColor(reachable ? lcd.color888(0xF6, 0xEA, 0xD8) : lcd.color888(0xE0, 0x6A, 0x5A));
  String line = (millis() < noteUntil && note.length()) ? note : modeText + (trainText.length() ? "  |  " + trainText : "");
  if (line.length() > 44) line = line.substring(0, 44);
  lcd.drawString(line, 8, 26);
  if (WiFi.status() != WL_CONNECTED) { lcd.setTextColor(lcd.color888(0xE0, 0x6A, 0x5A)); lcd.setTextDatum(top_right); lcd.drawString("no Wi-Fi", lcd.width() - 6, 6); }
}

void drawAll() {
  lcd.fillScreen(lcd.color888(BG >> 16, (BG >> 8) & 255, BG & 255));
  drawHeader();
  for (int i = 0; i < NB; i++) drawButton(i);
}

void setLight(int level) {
  if (level != lightLevel) { lightLevel = level; lcd.setBrightness(level); }
}

void say(const String& s) { note = s; noteUntil = millis() + 3500; drawHeader(); }

// ---------------------------------------------------------------- tapping ----
void pressButton(int i) {
  Btn& b = BTNS[i];
  drawButton(i, true);
  String path = b.path;
  if (path == "TRAIN") {
    if (millis() > trainArmedUntil) {             // first tap only arms it
      trainArmedUntil = millis() + 4000; trainArmedAt = millis();
      drawButton(i); say("Tap Train again to start it");
      return;
    }
    if (millis() - trainArmedAt < 500) { drawButton(i); return; }      // too quick to be a second tap on purpose
    trainArmedUntil = 0;
    path = "/cmd?do=train";
  }
  if (path == "RINK") path = rinkOn ? "/cmd?do=rinkoff" : "/cmd?do=rinkon";
  bool ok = fxGet(path);
  if (ok && b.path == String("RINK")) rinkOn = !rinkOn;
  say(ok ? String(b.label) + (b.sub[0] && strcmp(b.path, "RINK") && strcmp(b.path, "TRAIN") ? String(" ") + b.sub : String("")) + "  - OK"
         : String("Couldn't reach the village"));
  drawButton(i);
  lastPoll = millis() - 3000;                     // refresh the status line soon
}

// The finger is really gone: 150 ms without a touch. A light press on this kind of screen flickers, and one flicker must
// never count as the train's second tap.
void waitForRelease() {
  int32_t x, y;
  unsigned long gone = millis();
  while (millis() - gone < 150) { if (lcd.getTouch(&x, &y)) gone = millis(); delay(10); }
}

void handleTouch() {
  int32_t x, y;
  if (!lcd.getTouch(&x, &y)) return;
  unsigned long now = millis();
  bool wasDark = lightLevel < 60;
  lastTouch = now;
  setLight(200);
  if (wasDark) { waitForRelease(); return; }   // a tap on a dim screen only wakes it
  for (int i = 0; i < NB; i++) {
    Btn& b = BTNS[i];
    if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) { pressButton(i); break; }
  }
  waitForRelease();                               // one press = one command
}

// ---------------------------------------------------------------- touch calibration ----
void calibrate(bool force) {
  uint16_t cal[8];
  prefs.begin("screen", false);
  bool have = prefs.getBytes("cal", cal, sizeof(cal)) == sizeof(cal);
  if (have && !force) { lcd.setTouchCalibrate(cal); prefs.end(); return; }
  lcd.fillScreen(TFT_BLACK);
  lcd.setTextColor(TFT_WHITE); lcd.setTextDatum(middle_center); lcd.setFont(&fonts::Font2);
  lcd.drawString("Tap each arrow corner", lcd.width() / 2, lcd.height() / 2);
  lcd.calibrateTouch(cal, TFT_WHITE, TFT_BLACK, 20);
  prefs.putBytes("cal", cal, sizeof(cal));
  prefs.end();
}

// ---------------------------------------------------------------- setup / loop ----
void setup() {
  Serial.begin(115200);
  lcd.init();
  lcd.setRotation(SCREEN_ROTATION);
  setLight(200);
  int32_t x, y;
  calibrate(lcd.getTouch(&x, &y));                // finger on the screen at power-up = calibrate again
  layout();
  drawAll();

  WiFi.mode(WIFI_STA);
  WiFi.setHostname(MY_NAME);
  WiFi.setSleep(false);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 20000) { delay(250); }
  MDNS.begin(MY_NAME);
  disc.begin(DISC_PORT);
  ArduinoOTA.setHostname(MY_NAME);
  ArduinoOTA.setPassword(OTA_PASSWORD);
  ArduinoOTA.begin();
  lastTouch = millis();
  Serial.println(String("village-screen ") + FIRMWARE_VERSION + "  ip " + WiFi.localIP().toString());
}

void loop() {
  ArduinoOTA.handle();
  listenForBoards();
  handleTouch();
  unsigned long now = millis();
  // light: bright while used, dim after a minute, dark after 15
  if (now - lastTouch > OFF_AFTER_MS) setLight(0);
  else if (now - lastTouch > DIM_AFTER_MS) setLight(25);
  // status: every 4 s while someone is using it, every 30 s otherwise
  unsigned long every = (now - lastTouch < DIM_AFTER_MS) ? 4000 : 30000;
  if (now - lastPoll > every) {
    lastPoll = now;
    if (WiFi.status() != WL_CONNECTED) WiFi.reconnect();
    bool oldRink = rinkOn;
    poll();
    drawHeader();
    if (oldRink != rinkOn) for (int i = 0; i < NB; i++) if (!strcmp(BTNS[i].path, "RINK")) drawButton(i);
  }
  if (trainArmedUntil && now > trainArmedUntil) {  // the second tap never came: back to normal
    trainArmedUntil = 0;
    for (int i = 0; i < NB; i++) if (!strcmp(BTNS[i].path, "TRAIN")) drawButton(i);
  }
  delay(15);
}
