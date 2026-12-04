// `@jordanpapaleo/voltron-ui/terminal`: the reusable Terminal tool.
export type { OpenTerminal, TerminalBackend } from "./backend";
export {
  applyTerminalSettings,
  getTerminalSettings,
  onTerminalSettings,
  setTerminalSettings,
  TERMINAL_FONTS,
  TERMINAL_SETTINGS_KEY,
  TERMINAL_TEXT_SIZE,
  type TerminalSettings,
  TerminalSettingsSection,
} from "./settings";
export { TerminalView } from "./TerminalView";
export { type TerminalToolOptions, terminalTool } from "./terminal-tool";
