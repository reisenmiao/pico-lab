// BAT -- 10k -- A0 (GP26, pin 31) -- 10k -- GND
void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  analogReadResolution(12);
  Serial.begin(115200);
}

void loop() {
  if (Serial) {
    float batteryVolts = analogRead(A0) * (3.3f / 4095.0f) * 2.0f;
    Serial.print("Battery: ");
    Serial.print(batteryVolts, 2);
    Serial.println(" V");
  }

  digitalWrite(LED_BUILTIN, HIGH);
  delay(150);
  digitalWrite(LED_BUILTIN, LOW);
  delay(850);
}
