<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/svg/mewtility-logo-dark-transparent.svg">
  <img src="brand/svg/mewtility-logo-light-transparent.svg" alt="mewtility" width="440">
</picture>

Settings for your keyboard, in a small Windows app or your browser. Written in Rust.

**Supported so far: AULA HERO 68 MINI.** More keyboards are planned.

[![Latest release](https://img.shields.io/github/v/release/joshsunblockedgames/mewtility?style=flat-square&label=release&labelColor=2E1F52&color=8E6FDC)](https://github.com/joshsunblockedgames/mewtility/releases/latest)
[![Build](https://img.shields.io/github/actions/workflow/status/joshsunblockedgames/mewtility/build.yml?branch=main&style=flat-square&label=build&labelColor=2E1F52)](https://github.com/joshsunblockedgames/mewtility/actions/workflows/build.yml)
[![MIT licence](https://img.shields.io/github/license/joshsunblockedgames/mewtility?style=flat-square&label=licence&labelColor=2E1F52&color=8E6FDC)](LICENSE)
![Windows 10 and 11](https://img.shields.io/badge/Windows-10%20%7C%2011-8E6FDC?style=flat-square&labelColor=2E1F52)
![Written in Rust](https://img.shields.io/badge/Rust-8E6FDC?style=flat-square&logo=rust&logoColor=white&labelColor=2E1F52)

[![Download for Windows](https://img.shields.io/badge/Download_for_Windows-8E6FDC?style=for-the-badge)](https://github.com/joshsunblockedgames/mewtility/releases/latest/download/mewtility-setup.exe)
[![Open the web driver](https://img.shields.io/badge/Open_the_web_driver-46317A?style=for-the-badge)](https://joshsunblockedgames.github.io/mewtility/)

<img src="docs/lighting.png" alt="The RGB Settings page with the Wave effect playing on the keyboard preview" width="900">

</div>

> [!WARNING]
> Nobody has tried mewtility on a real HERO 68 MINI yet. Support for it was built from published notes
> about related HERO keyboards and tested on a simulated one. It backs up your keyboard before its first
> write, but you use it at your own risk. If you try it,
> [open an issue](https://github.com/joshsunblockedgames/mewtility/issues) and say what worked.

## What you can change

- Actuation point, dead zones and Rapid Trigger, for each key
- Key remapping on three layers, and macros. You pick functions from a full-size keyboard with extra keys, or search for them
- Mod Tap, Toggle Key, Dynamic Keystroke, Multi-Point Trigger, Release Key, Snappy Tappy (SOCD) and Rappy Snappy
- Key colours, animated effects you can stack in layers, the keyboard's own light modes and the light bar
- Analog gamepad controls on your keys
- Polling rate, debounce and calibration
- Profiles: three on the keyboard and as many as you like on your PC, which can switch with the program you're using
- The app's accent colour

Your edits stay on screen until you choose **Save to keyboard**, and you can undo them.

The harder settings have a **?** button. It says what the setting does, when to use it and
which value to start with. The drawing for Rapid Trigger uses the values of the key you selected.

<div align="center">
<img src="docs/explanation.png" alt="The explanation of Rapid Trigger, with a graph of a key moving and when it counts as pressed" width="560">
</div>

## Install

1. Download [mewtility-setup.exe](https://github.com/joshsunblockedgames/mewtility/releases/latest/download/mewtility-setup.exe) and run it. It installs for your Windows account and needs no administrator rights.
2. If Windows says "Windows protected your PC", choose **More info**, then **Run anyway**. This appears because the file isn't signed.
3. Pick the desktop app or the web driver.

<div align="center">
<img src="docs/setup.png" alt="The setup window with the choice between the desktop app and the web driver" width="640">
</div>

You can also use the [web driver](https://joshsunblockedgames.github.io/mewtility/) without installing
anything. Its page has a demo if you want to look around without a keyboard.

| | Desktop app | Web driver |
| --- | --- | --- |
| Settings stored on the keyboard | Yes | Yes |
| Animated lighting | Always | While the page is open |
| Rappy Snappy, gamepad, a profile per program | Yes | No |
| Updates itself | Yes, unless you turn it off | Always the newest version online |
| Runs in the background | When a saved profile needs it | Never |
| Needs | Windows 11, or Windows 10 with WebView2 | Edge or Chrome |

The gamepad also needs the ViGEmBus driver, which isn't included, and hasn't been tested with it. To remove mewtility, use
**Settings > Apps** in Windows. It keeps your profiles and backups unless you tick the box to delete them.

## First time with your keyboard

1. Close AULA's own software and any AULA web driver tab. Only one program can talk to the keyboard at a time.
2. Start mewtility and plug the keyboard in with its cable.
3. Check that the top left says **HERO 68 MINI**. mewtility makes its backup now.
4. Change the actuation point of one key you rarely use and choose **Save to keyboard**. mewtility reads the setting back and tells you if it didn't stick.
5. Open **Settings > Keyboard Check** and run tests 2 to 4. They answer the questions that are still open about this model.

If anything looks wrong, open **Settings > Backups** and restore the oldest one. Backups can't include
macros, because the keyboard doesn't send them back. Saving macros in mewtility replaces the ones on it.

> [!IMPORTANT]
> Rappy Snappy and Snappy Tappy (SOCD) break the rules of some games. Counter-Strike 2 kicks players
> from official servers for it. Both are off until you add them.

## What runs on your PC

Most settings live on the keyboard and work on any computer with nothing installed. A small
background program does the rest: animated effects, Rappy Snappy, switching profiles and the gamepad.
It closes when no saved profile needs it. The window is a separate program that ends when you close it.
A minute after you minimise it, it closes everything but its frame, and opens where you left off when
you bring it back. If you left something unfinished that is not saved anywhere, it waits.

| Measured on one PC with the simulated keyboard | Memory | Processor |
| --- | --- | --- |
| Background program playing the Wave effect | about 2 MB | 1–2% of one core |
| Background program with the keyboard unplugged | under 2 MB | 0% |
| Window open, nothing moving | 88 MB at first, about 100 MB after some use | under 1% of one core |
| Window minimised for a minute | about 4 MB | 0% |

Profiles and backups are in `%LOCALAPPDATA%\mewtility`. The desktop app goes online only to update itself: once a day it asks GitHub for the newest release and downloads it if there is one. GitHub sees your IP address, as with any download, and mewtility sends nothing about you or your keyboard. Turn this off in Settings, under Updates. The web driver makes no connections of its own.

## Build it yourself

You need Windows, [Rust](https://rustup.rs) and [Node.js](https://nodejs.org) 22 or newer. Node packs
the interface and runs the tests. The finished app doesn't use it.

```
npm install
npm run build
npm test
```

The finished files go to `dist`. `npm test` runs them against a simulated keyboard. Run `cargo test`
in `native` to check that the Rust code gives the same results as the web driver's code.

| Folder | Contents |
| --- | --- |
| `native` | The app, the background program and the setup, in Rust |
| `web` | The interface, shared by the app and the web driver |
| `core` | The list of keyboards (`models.js`), and the protocol, lighting and key logic for the web driver and the simulated keyboard |
| `brand` | Logos |

[PROTOCOL.md](PROTOCOL.md) describes how the HERO 68 MINI is controlled and what is still unproven.

The updater is in `native/src/update.rs`. It downloads `mewtility-setup.exe` from the newest GitHub release, and refuses
it if its SHA-256 differs from the one GitHub lists for that file.

To install without the window, run `mewtility-setup.exe --quiet`. Add `--web`, `--no-startup`,
`--desktop` or `--dir <folder>` to change the usual choices.

## Credits

These projects worked out the protocol:
[nadsuus/aula-hero-configurator](https://github.com/nadsuus/aula-hero-configurator) (MIT),
[shizunavn/OpenAula](https://github.com/shizunavn/OpenAula) (Apache-2.0),
[MeWeGo/hero68-config](https://github.com/MeWeGo/hero68-config) (MIT) and
[b9rnardo/aula-hero68-webdriver](https://github.com/b9rnardo/aula-hero68-webdriver) (GPL-3.0, facts only, no code).

The layout follows Wooting's Wootility without using its code or artwork. mewtility is not made or
approved by AULA or Wooting. It is [MIT licensed](LICENSE), and
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) lists the licences of the parts it uses.
