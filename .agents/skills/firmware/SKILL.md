---
name: firmware
description: >
  AmbiFlux firmware context. Use when the task mentions the Arduino sketch,
  ESP32-S3, LampArray, HID, or the bytes on the wire. The checked-in sketch
  is the retired HID firmware, not the current serial protocol.
icon: code
color: orange
---

<!-- GENERATED from agents/ — edit there, run npm run agents:sync -->
# Firmware

Read this before editing anything under `AmbiFluxNanoR4LampArray/`.

## What is in the tree

`AmbiFluxNanoR4LampArray/AmbiFluxNanoR4LampArray.ino` is the old HID LampArray sketch (Adafruit NeoPixel, USB HID, 108 LEDs). Windows Dynamic Lighting and that HID path are out of scope. `README.md` says the sketch is to be rewritten for ESP32-S3 speaking the serial protocol. There is no PlatformIO project, no `firmware/` tree, and no ESP32 sources on this branch. `.gitignore` already ignores `.pio/` for a later tree. Do not add a build system unless the task asks for one.

## What is current

The bytes the panel and the extension send are produced by `lib/engine` (Afx and the other wire formats). `lib/web-serial.ts` (`buildSolidAfxFrame`) and the extension serial writer consume that. A change to the sketch that does not match the engine will light the wrong protocol.

`docs/archive/web-migration-2026-09.md` describes the abandoned HID / Aura / iCUE plan. Do not follow it.

## When a firmware change is actually requested

Say, in the reply, that the `.ino` is the retired HID sketch and that the live frame format is the engine protocol. Then change only what was asked. Do not port the sketch to ESP32 as a side effect of a panel or engine task.
