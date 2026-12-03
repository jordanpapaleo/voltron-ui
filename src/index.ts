import "./styles.css";

export { IconButton, type IconButtonProps } from "./chrome/IconButton";
export { IconRail } from "./chrome/IconRail";
export { PanelIcon, SettingsIcon } from "./chrome/icons";
export { Nav } from "./chrome/Nav";
export { PanelToggle, type PanelToggleProps } from "./chrome/PanelToggle";
export { SettingsButton } from "./chrome/SettingsButton";
export { Toolbar } from "./chrome/Toolbar";
export { AppFrame, useFrameNarrow } from "./layout/AppFrame";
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
