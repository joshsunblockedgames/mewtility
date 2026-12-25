# Changelog

## 0.4.0

mewtility is becoming an app for all keyboards. The AULA HERO 68 MINI is the only one it supports so far.

> [!WARNING]
> Nobody has tried it on a real HERO 68 MINI yet, only on a simulated one. It backs up your keyboard before its first write. Start with one small change, as described under [First time with your keyboard](https://github.com/joshsunblockedgames/mewtility#first-time-with-your-keyboard), and [open an issue](https://github.com/joshsunblockedgames/mewtility/issues) to say what worked.

**New**

- Remap shows a full-size keyboard to pick from, with F13 to F24, media keys, mouse buttons and macros below it. **Search** is next to it and also finds words such as "volume" or "print screen". Layout presets are now in a menu.
- mewtility updates itself. It asks GitHub for a new version once a day, checks the download, and installs it when you close the window. You can turn this off or check by hand in Settings, under **Updates**. Version 0.3.0 cannot do this yet, so install 0.4.0 with setup once.
- Settings has an **Appearance** tab for the accent colour. It starts on purple.
- The buttons that explain a setting are now just a **?**.
- Text in the app window can no longer be highlighted.

**Less memory**

- A window that has been minimised for a minute uses about 4 MB. It opens where you left off.
- The open window starts at 88 MB, down from about 100, and stays near 100 MB in use. The last version grew past 140 MB when you went through the pages a few times.

**Changed**

- The line that asks you to select keys is now small text under the page title.
- The text in setup is shorter and clearer.

**Fixed**

- A keyboard that answered slowly could stop mewtility with "The keyboard answered for a different key".

The installer is `mewtility-setup.exe`. `mewtility-web.html` is the web driver as a single file, and you can use the same page [online](https://joshsunblockedgames.github.io/mewtility/).

## 0.3.0

The first public release of mewtility, an unofficial driver for the AULA HERO 68 MINI.

> [!WARNING]
> Nobody has tried it on a real HERO 68 MINI yet, only on a simulated one. It backs up your keyboard before its first write. Start with one small change, as described under [First time with your keyboard](https://github.com/joshsunblockedgames/mewtility#first-time-with-your-keyboard), and [open an issue](https://github.com/joshsunblockedgames/mewtility/issues) to say what worked.

**Which file do you need?**

- `mewtility-setup.exe` installs the desktop app or the web driver. The file isn't signed, so Windows may show "Windows protected your PC". Choose **More info**, then **Run anyway**.
- `mewtility-web.html` is the web driver as a single file for Edge or Chrome. It also works offline. You can use the same page [online](https://joshsunblockedgames.github.io/mewtility/).

**What it does**

- Sets actuation, dead zones, Rapid Trigger, remaps, macros, advanced keys, colours, polling rate and profiles.
- Plays animated lighting from a background program that uses about 2 MB of memory and closes when no saved profile needs it.
- Explains 23 of the harder settings in plain words, most of them with a moving drawing.
- Has a demo, so you can look around without a keyboard.

The gamepad needs the ViGEmBus driver, which isn't included, and has not been tested with it.
