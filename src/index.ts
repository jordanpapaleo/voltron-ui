import "./styles.css";

export { ContextMenu, type ContextMenuItem } from "./chrome/ContextMenu";
export { IconButton, type IconButtonProps } from "./chrome/IconButton";
export { IconRail } from "./chrome/IconRail";
export { InlineRename } from "./chrome/InlineRename";
export {
  AngleDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  PanelIcon,
  SettingsIcon,
} from "./chrome/icons";
export { MenuButton, type MenuOption } from "./chrome/MenuButton";
export { Nav } from "./chrome/Nav";
export { PanelToggle, type PanelToggleProps } from "./chrome/PanelToggle";
export { SettingsButton } from "./chrome/SettingsButton";
export {
  STATUS_TONES,
  StatusDot,
  StatusPill,
  type StatusPillProps,
  type StatusTone,
} from "./chrome/StatusPill";
export { Toolbar } from "./chrome/Toolbar";
export type { ChatData, ErrorReporter, Runtime } from "./common/types";
export { Dock, type DockProps, type DockTabProps, type DockTool } from "./dock/Dock";
export {
  createDock,
  type DockOptions,
  type DockStore,
  newDockId,
  pruneUnknownTools,
  type ToolRef,
  useDock,
} from "./dock/dock-store";
export {
  activateTab,
  closeGroup,
  closeTab,
  type DockGroup,
  type DockState,
  type DockTab,
  emptyDock,
  ensureLocked,
  ensurePinned,
  findTab,
  groupIds,
  type IsLocked,
  isGroupLocked,
  mergeGroup,
  moveGroup,
  moveTab,
  openTab,
  type SplitEdge,
  setTabData,
  splitTab,
  stackLayout,
  validateDock,
} from "./dock/model";
export {
  createHistory,
  DEFAULT_HISTORY_MAX,
  HistoryButtons,
  type HistoryButtonsProps,
  type HistoryOptions,
  type HistoryState,
  type HistoryStore,
  useHistory,
  useHistoryShortcuts,
} from "./history";
export { AppFrame } from "./layout/AppFrame";
export { type Bounds, clampWidth, DEFAULT_BOUNDS, type Side } from "./layout/bounds";
export { Main } from "./layout/Main";
export { PanelSeparator } from "./layout/PanelSeparator";
export {
  createPanelLayout,
  type PanelLayout,
  type PanelLayoutOptions,
  type PanelLayoutState,
  type PanelToggleLayoutProps,
  panelId,
  type SideConfig,
  type SidePanelLayoutProps,
  type SideState,
  usePanelLayout,
  validateLayout,
} from "./layout/panel-layout";
export { SidePanel, type SidePanelProps } from "./layout/SidePanel";
export { type PanelResizeOptions, usePanelResize } from "./layout/use-panel-resize";
export { useWindowWidth } from "./layout/use-window-width";
export { isTyping } from "./lib/is-typing";
export type { PaneControlSet, PaneControls } from "./panes/context";
export {
  closePane,
  computeRects,
  type Direction,
  type DividerRect,
  type Edge,
  type LayoutNode,
  MIN_FRACTION,
  movePane,
  type PaneLayoutState,
  type PaneNode,
  paneIds,
  type Rect,
  resizeSplit,
  type SplitNode,
  setActive,
  singlePane,
  splitPane,
  toggleMaximize,
  validatePaneLayout,
} from "./panes/model";
export { Pane, type PaneCapabilities, type PaneProps } from "./panes/Pane";
export { PaneWorkspace, type PaneWorkspaceProps } from "./panes/PaneWorkspace";
export {
  createPaneLayout,
  type PaneLayout,
  type PaneLayoutOptions,
  usePaneLayout,
} from "./panes/pane-layout";
export { SettingRange, SettingSelect, SettingToggle } from "./settings/controls";
export {
  COMMON_SETTINGS_ORDER,
  orderSettingsSections,
  PaletteIcon,
  themesSettingsSection,
} from "./settings/order";
export {
  SettingsDialog,
  type SettingsDialogProps,
  type SettingsSectionProps,
} from "./settings/SettingsDialog";
export { ThemePicker } from "./settings/ThemePicker";
export {
  applyTheme,
  findTheme,
  injectThemeStyles,
  SORTED_THEMES,
  THEMES,
  type Theme,
} from "./settings/themes";
export {
  applyTypography,
  DEFAULT_TYPOGRAPHY,
  fontFamilyOf,
  getTypography,
  onTypography,
  resetTypography,
  setTypography,
  TYPOGRAPHY_FONT_SIZE,
  TYPOGRAPHY_FONTS,
  TYPOGRAPHY_KEY,
  TYPOGRAPHY_LINE_HEIGHT,
  type TypographyFont,
  TypographyIcon,
  type TypographyOptions,
  TypographySettings,
  type TypographyValues,
  typographySettingsSection,
  validateTypography,
} from "./settings/typography";
export {
  type Region,
  type ToolConfig,
  type ToolContext,
  type ToolDefinition,
  type ToolSettings,
  toolSettingsSections,
  toolsFor,
} from "./tools/tool";
