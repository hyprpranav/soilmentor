#include <WiFi.h>
#include <WebServer.h>

const char *WIFI_SSID = "Oppo A77s";
const char *WIFI_PASSWORD = "9080061674";

const int SOIL_PIN = 34;
const int PIR_PIN = 27;
const int ULTRASONIC_TRIG_PIN = 5;
const int ULTRASONIC_ECHO_PIN = 18;
const int RELAY_MOTOR_PIN = 23;
const int RELAY_LIGHT_PIN = 22;
const int BUZZER_PIN = 19;

// Most ESP32 relay modules are active-LOW: LOW = ON, HIGH = OFF.
const bool RELAY_ACTIVE_LOW = true;

// Calibrate these two values based on your sensor readings.
// MOISTURE_DRY_RAW: analog value when probe is in dry soil/air.
// MOISTURE_WET_RAW: analog value when probe is in water/wet soil.
const int MOISTURE_DRY_RAW = 3000;
const int MOISTURE_WET_RAW = 1300;

WebServer server(80);

int latestMoisture = 0;

void writeRelay(int pin, bool logicalOn) {
  if (RELAY_ACTIVE_LOW) {
    digitalWrite(pin, logicalOn ? LOW : HIGH);
  } else {
    digitalWrite(pin, logicalOn ? HIGH : LOW);
  }
}

void addCorsHeaders() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  server.sendHeader("Access-Control-Allow-Headers", "Content-Type");
  server.sendHeader("Access-Control-Allow-Private-Network", "true");
}

int readMoisturePercent() {
  int raw = analogRead(SOIL_PIN);

  long mapped;
  if (MOISTURE_DRY_RAW > MOISTURE_WET_RAW) {
    mapped = map(raw, MOISTURE_DRY_RAW, MOISTURE_WET_RAW, 0, 100);
  } else {
    mapped = map(raw, MOISTURE_DRY_RAW, MOISTURE_WET_RAW, 100, 0);
  }

  int mappedPercent = (int)mapped;
  return constrain(mappedPercent, 0, 100);
}

float readDistanceCm() {
  digitalWrite(ULTRASONIC_TRIG_PIN, LOW);
  delayMicroseconds(2);
  digitalWrite(ULTRASONIC_TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(ULTRASONIC_TRIG_PIN, LOW);

  unsigned long duration = pulseIn(ULTRASONIC_ECHO_PIN, HIGH, 25000);
  if (duration == 0) {
    return -1.0;
  }
  return duration * 0.0343f / 2.0f;
}

void updateLcdPlaceholder(const String &ipAddress, int moisture) {
  // Placeholder for future I2C LCD integration.
  // Display requirements: IP address and moisture value.
}

void handleData() {
  latestMoisture = readMoisturePercent();
  int pir = digitalRead(PIR_PIN);
  float distance = readDistanceCm();

  char json[96];
  snprintf(json,
           sizeof(json),
           "{\"moisture\":%.1f,\"pir\":%d,\"distance\":%.1f}",
           (float)latestMoisture,
           pir,
           distance);

  updateLcdPlaceholder(WiFi.localIP().toString(), latestMoisture);
  addCorsHeaders();
  server.send(200, "application/json", json);
}

void handleControl() {
  int motor = server.hasArg("motor") ? server.arg("motor").toInt() : 0;
  int light = server.hasArg("light") ? server.arg("light").toInt() : 0;
  int buzzer = server.hasArg("buzzer") ? server.arg("buzzer").toInt() : 0;

  writeRelay(RELAY_MOTOR_PIN, motor == 1);
  writeRelay(RELAY_LIGHT_PIN, light == 1);

  if (buzzer > 0) {
    ledcWriteTone(BUZZER_PIN, buzzer);
  } else {
    ledcWriteTone(BUZZER_PIN, 0);
  }

  addCorsHeaders();
  server.send(200, "text/plain", "OK");
}

void handleRoot() {
  addCorsHeaders();
  server.send(200, "text/plain", "ESP32 Soil Monitor Online");
}

void handleOptions() {
  addCorsHeaders();
  server.send(204, "text/plain", "");
}

void setup() {
  Serial.begin(115200);

  pinMode(PIR_PIN, INPUT);
  pinMode(ULTRASONIC_TRIG_PIN, OUTPUT);
  pinMode(ULTRASONIC_ECHO_PIN, INPUT);
  pinMode(RELAY_MOTOR_PIN, OUTPUT);
  pinMode(RELAY_LIGHT_PIN, OUTPUT);

  writeRelay(RELAY_MOTOR_PIN, false);
  writeRelay(RELAY_LIGHT_PIN, false);

  ledcAttach(BUZZER_PIN, 2000, 8);
  ledcWriteTone(BUZZER_PIN, 0);

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  Serial.println("Connecting to WiFi...");
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
  }
  Serial.println("WiFi connected");
  Serial.println(WiFi.localIP());

  server.on("/", HTTP_GET, handleRoot);
  server.on("/data", HTTP_GET, handleData);
  server.on("/control", HTTP_GET, handleControl);
  server.onNotFound([]() {
    if (server.method() == HTTP_OPTIONS) {
      handleOptions();
      return;
    }
    addCorsHeaders();
    server.send(404, "text/plain", "Not Found");
  });

  server.begin();
}

void loop() {
  server.handleClient();
}
