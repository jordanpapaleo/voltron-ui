# Voltron UI — Shared settings (structure, themes, typography)

Date: 2026-12-03 · Status: requested by Jordan ("give all of the apps the same structure of settings as Forge, and create the common settings things like theme, typography"); review in the morning.

## Why

The four apps each built their own Settings window: Forge's has sections listed on the left, Helm's has a tab bar across the top, Judgement's is close to Forge's, and Compass has none. Each also carries its own copy of the 15-theme catalog. One shared structure means Settings works and looks the same everywhere, and a fix lands once.

## What Voltron provides

| Export | What it does |
| --- | --- |
| `SettingsDialog`, `SettingsDialog.Section` | Forge's layout: a modal with sections listed on the left (shared nav-row style, icon slot) and the chosen section on the right, under a heading. Arrow keys move between sections; Escape, the close button and a backdrop click close it. Focus goes to the chosen section on open and back to the opener on close. Uncontrolled (`defaultSection`) or controlled (`section` + `onSectionChange`) for deep links. |
| `THEMES`, `Theme`, `injectThemeStyles`, `applyTheme`, `findTheme` | The suite's 15 themes, now in one place, with Forge's derived `--color-border` and `--color-muted` tokens. |
| `ThemePicker` | The theme grid from Forge's Themes tab; a controlled radio group. |
| `SettingRange`, `SettingSelect`, `SettingToggle` | Labelled controls for typography and general settings: a size slider showing the value and unit, a font select, a switch. |

## What stays in each app

- Which sections exist and what they contain (Models, Git, Sync, Tools, Agents, Configuration, …).
- Where a setting is saved: Forge's theme file, Helm's and Judgement's localStorage, Compass's preference.
- Which typography settings exist, and what text they affect: Helm's editor, Forge's chat and terminal, Judgement's guidance text.

## App changes

- **Forge:** Settings uses `SettingsDialog`, `ThemePicker` and the controls; its theme catalog comes from Voltron.
- **Helm:** the top tab bar becomes Forge's side layout, keeping the same sections in the same order: Tools, Typography, Themes, General, Sync. Its catalog comes from Voltron.
- **Judgement:** same; it keeps its current section order: Agents, Typography, Themes, General.
- **Compass:** gains a Settings window: a Typography section (text size, 13–19px, default 16) and a Themes section (the shared picker replaces the light/dark toggle in the toolbar, and a saved light/dark choice carries over); its built-in daisyUI themes are turned off in favor of the shared catalog. The Settings icon and the native Settings menu open it. Configuration stays in the main pane.

## Testing

The library has tests for the dialog (sections, keyboard, close paths, focus, controlled mode), the themes, the picker and the controls. Each app's existing Settings tests are updated to the shared structure.
