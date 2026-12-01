// DRV8835 channel A. Ground MODE for IN/IN control.
// The motor runs once per reset. Leave the shaft clear of the latch.
const int motorIn1 = 6;  // GP6, physical pin 9
const int motorIn2 = 7;  // GP7, physical pin 10

void setup() {
  pinMode(motorIn1, OUTPUT);
  pinMode(motorIn2, OUTPUT);
  digitalWrite(motorIn1, LOW);
  digitalWrite(motorIn2, LOW);
  delay(1000);

  digitalWrite(motorIn1, HIGH);
  delay(500);
  digitalWrite(motorIn1, LOW);  // Both inputs LOW: coast to a stop.
}

void loop() {}
