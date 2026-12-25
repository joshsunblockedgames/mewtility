# AULA HERO keyboard protocol

What mewtility relies on, where each fact comes from, and what is still unproven.
**No HERO 68 MINI was available when this was written.** Everything below comes from published
work on closely related HERO boards and from reading AULA's own web driver.

## Sources

| Source | Licence | Used for |
| --- | --- | --- |
| [nadsuus/aula-hero-configurator](https://github.com/nadsuus/aula-hero-configurator) | MIT | Commands, key positions, travel reports |
| [shizunavn/OpenAula](https://github.com/shizunavn/OpenAula) | Apache-2.0 | Commands, advanced keys, limits found on hardware |
| [MeWeGo/hero68-config](https://github.com/MeWeGo/hero68-config) | MIT | Cross-checking |
| [b9rnardo/aula-hero68-webdriver](https://github.com/b9rnardo/aula-hero68-webdriver) | GPL-3.0 | Facts only. No code was copied |
| AULA's web driver | proprietary | Observed values only, such as the DKS step bytes and mouse codes |

## Finding the keyboard

USB vendor `0x372E`, HID report `9`, usage page `0xFF00` or `0xFF60`. The HERO 68 MINI answers
the identify command with `11000000000f`. Unknown models can be looked at but never written to.

## Packets

63 bytes on report 9. A reply repeats the command, packet count and packet index.

| Byte | Meaning |
| --- | --- |
| 0 | Command. A read is the write command with bit 7 set |
| 1 | Sub-command, layer or slot |
| 2 | Type (advanced keys only) |
| 3, 4 | Packet count, packet index |
| 5 | Data length |
| 6 to 61 | Data, numbers high byte first |
| 62 | `255 - ((9 + sum of bytes 0 to 61) mod 256)` |

Distances are in steps. The keyboard reports the step size, normally 0.01 mm.

## Commands

| Read | Write | Purpose | Record |
| --- | --- | --- | --- |
| `82` | | Identity: 1 model, 2 firmware, 4 advanced key types, 6 and 8 step size | |
| `83` | `03` | Key functions, per layer 0 to 2 | position, 4-byte code |
| `84` | `04` | 1 key lights, 6 light bar, `11` Mac mode, `13` sleep, `15` Windows lock, `17` polling, `18` debounce, `19` automatic calibration | |
| | `05` | All macros at once. They cannot be read back | |
| `86` | `06` | Colour of each key | position, R, G, B |
| | `08` | Live colours: 1 frame, 2 end. Not acknowledged | R, G, B, count, positions |
| `90` | `10` | Active slot, 0 to 2 | |
| `92` | `12` | Advanced keys | see below |
| `93` | `13` | Actuation point | position, distance, 1 |
| `94` | | Calibration: 0 start, 4 stop, 5 read ranges | |
| `95` | | Switch type | |
| `96` | `16` | Dead zones | position, top, bottom, 1, on |
| `98` | | Travel: 0 start, 1 read, 2 stop | position, distance, flags (`80` = pressed) |
| `99` | `19` | Rapid Trigger | position, on, press, release, 1 |
| `9a` | | Profile name | |

Polling values: 1000 Hz `0`, 500 `1`, 250 `2`, 125 `3`, 8000 `4`, 4000 `5`, 2000 `6`.

### Advanced keys

| Type | Data after the position |
| --- | --- |
| 1 Toggle | code, delay |
| 2 Mod Tap | hold code, tap code, delay |
| 3 Dynamic Keystroke | 4 depths, then 4 × (code, 4 step bytes) |
| 4 SOCD | starts with 2, then both positions and a mode |
| 5 Multi-point | count, then code and depth for each |
| 6 End key | code |

DKS step bytes: 2 presses, 4 keeps it held, 8 releases. A tap is `10`. A hold over two stages is
`6, 12`, over three `6, 4, 12`.

## Safety rules in the code

`assertSafe` in `core/protocol.js` checks every outgoing packet, however the keyboard is connected.

- Only the commands above are let through. Factory reset (`11`) and firmware commands are refused.
- Travel is never requested for more than nine keys at once. More has restarted a real keyboard.
- The first connection takes a backup before anything can be written.
- A save writes only the differences, then reads everything back and reports what did not stick.
- Calibration replaces the old measurements for good, so the app asks first.

## How features the keyboard lacks are done

**Rappy Snappy.** The pair is stored as a "neutral" SOCD pair, so the keyboard sends neither key
while both are held. The program reads both depths and sends the deeper key. When one key is let go
the keyboard takes over again, so both keys still work if the program is not running.

**Continuous Rapid Trigger off.** The firmware keeps Rapid Trigger running until the key reaches its
top dead zone. Raising that dead zone to the actuation point ends it there. The firmware caps a dead
zone at a quarter of the switch's travel, so deeper actuation points end at the cap.

**Tachyon Mode.** 8000 Hz polling with the lights off.

**Animated lighting.** Drawn on the PC and sent as live colours. Effects that react to keys run at 60
frames per second and slow ones at 30. A picture that does not change is sent again every 250 ms,
because nobody has written down how long the keyboard keeps showing a live frame.

## Unproven on a HERO 68 MINI

| Question | Assumed | How it is settled |
| --- | --- | --- |
| Does the MINI use all of the above unchanged? | Yes | Identify, back up, then change one setting and read it back |
| Which Rapid Trigger distance is stored first? | Press. Sources disagree | Settings, Keyboard Check, test 2 |
| Does SOCD mode 2 compare depth? | No | Settings, Keyboard Check, test 3 |
| Does the pressed flag stay set while a neutral pair cancels? | Yes | Same test |
| Does the dead zone end Rapid Trigger at the actuation point? | Yes | Settings, Keyboard Check, test 4 |
| Does it hold a live colour frame? | No, so it is repeated every 250 ms | Set a static colour with a Touch layer and watch for flicker |
| How many live colour frames can it take? | 60 per second | Watch for flicker or missed key presses |
