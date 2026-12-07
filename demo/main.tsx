// The four app shapes, composed from the same parts. Run with `npm run dev`.
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AppFrame,
  applyTypography,
  createDock,
  createHistory,
  createPaneLayout,
  createPanelLayout,
  Dock,
  emptyDock,
  HistoryButtons,
  IconButton,
  IconRail,
  Main,
  Nav,
  orderSettingsSections,
  Pane,
  PanelSeparator,
  PanelToggle,
  PaneWorkspace,
  SettingsButton,
  SettingsDialog,
  SettingToggle,
  SidePanel,
  singlePane,
  stackLayout,
  THEMES,
  Toolbar,
  type ToolSettings,
  themesSettingsSection,
  typographySettingsSection,
  useHistory,
  useHistoryShortcuts,
  usePanelLayout,
} from "../src";
import { MarkdownEditor, type MarkdownMode, MarkdownModeToggle } from "../src/markdown";
import "./demo.css";

// Shared Settings › Typography: applied at boot, before the first render.
applyTypography({ defaults: { fontSize: 15 } });

type App = "Forge" | "Helm" | "Judgement" | "Compass" | "Panes";
const APPS: App[] = ["Forge", "Helm", "Judgement", "Compass", "Panes"];

// Back/Forward: here a "place" is which app shape is showing.
const appHistory = createHistory<App>({ initial: "Forge" });

const layouts = {
  Forge: createPanelLayout({ storageKey: "demo.forge", left: {}, right: {} }),
  Helm: createPanelLayout({
    storageKey: "demo.helm",
    left: { bounds: { min: 180, max: 360, initial: 220 } },
    right: { bounds: { min: 240, max: 600, initial: 320 }, open: false },
  }),
  Judgement: createPanelLayout({
    storageKey: "demo.judgement",
    left: { bounds: { min: 180, max: 360, initial: 220 } },
    right: { open: false },
  }),
  Panes: createPanelLayout({ storageKey: "demo.panes-shell", left: {}, right: { open: false } }),
  Compass: createPanelLayout({
    storageKey: "demo.compass",
    left: {},
    right: { bounds: { initial: 400 }, open: false },
  }),
};

const paneLayout = createPaneLayout({ storageKey: "demo.panes", initial: singlePane("p1") });
let paneCount = Math.max(
  1,
  ...(JSON.stringify(paneLayout.getState())
    .match(/"p(\d+)"/g)
    ?.map((m) => Number(m.slice(2, -1))) ?? [1]),
);

/** Every pane action on, so the demo exercises the whole layout model. */
function PanesDemo() {
  return (
    <PaneWorkspace layout={paneLayout} onSplit={() => `p${++paneCount}`}>
      {(id) => (
        <Pane
          title={`Pane ${id.slice(1)}`}
          context="drag the header to move"
          can={{ split: true, close: true, maximize: true, move: true }}
        >
          <textarea
            aria-label={`Notes for pane ${id.slice(1)}`}
            placeholder="Type here; content survives splits and moves"
            className="h-full w-full resize-none bg-transparent p-3 text-sm outline-none"
          />
        </Pane>
      )}
    </PaneWorkspace>
  );
}

const rightDock = createDock({ storageKey: "demo.dock.right", initial: emptyDock("main") });
const DOCK_TOOLS = [
  { id: "chat", label: "Chat", multiple: true },
  { id: "terminal", label: "Terminal", multiple: true, shortcut: "⌘T" },
  { id: "changes", label: "Changes" },
  { id: "pr", label: "Pull request", disabled: "not connected" },
];

/**
 * The left panel as a Dock: a locked header (sized to its content; its ratio
 * below is ignored), then windows stacked top to bottom sharing the rest 4:5.
 */
const HEADER = { id: "header", tool: "header" };
const leftDock = createDock({
  storageKey: "demo.dock.left",
  initial: stackLayout(
    [HEADER, { id: "apps", tool: "apps" }, { id: "notes", tool: "notes" }],
    [1, 4, 5],
  ),
  locked: [HEADER],
});
const LEFT_TOOLS = [
  { id: "header", label: "Header", locked: true as const },
  { id: "apps", label: "Apps" },
  { id: "notes", label: "Notes" },
];

function LeftDock({ app, onSwitch }: { app: App; onSwitch: (app: App) => void }) {
  return (
    <Dock dock={leftDock} tools={LEFT_TOOLS} compact>
      {(tab) => (
        <Dock.Tab
          title={LEFT_TOOLS.find((t) => t.id === tab.tool)?.label ?? tab.tool}
          actions={
            tab.tool === "notes" ? (
              <IconButton size="sm" label="New note">
                <NoteIcon />
              </IconButton>
            ) : undefined
          }
        >
          {tab.tool === "header" ? (
            <div className="flex items-center gap-2 px-3 py-2 font-semibold">
              <img
                src="/app-icon.png"
                alt=""
                width={24}
                height={24}
                className="h-6 w-6 shrink-0 rounded-md"
              />
              Voltron demo
            </div>
          ) : tab.tool === "apps" ? (
            <Nav label="Apps">
              <Nav.Body>
                {APPS.map((a) => (
                  <Nav.Row key={a} icon={<Dot />} current={a === app} onClick={() => onSwitch(a)}>
                    {a}
                  </Nav.Row>
                ))}
              </Nav.Body>
            </Nav>
          ) : (
            <textarea
              aria-label="Notes"
              placeholder="Notes: type here"
              className="h-full w-full resize-none bg-transparent p-3 text-sm outline-none"
            />
          )}
        </Dock.Tab>
      )}
    </Dock>
  );
}

/** The right panel as a Dock: "+" opens tools as tabs; split, move and expand groups. */
function RightDock() {
  return (
    <Dock dock={rightDock} tools={DOCK_TOOLS}>
      {(tab) => (
        <Dock.Tab title={DOCK_TOOLS.find((t) => t.id === tab.tool)?.label ?? tab.tool}>
          <textarea
            aria-label={`${tab.tool} ${tab.id}`}
            placeholder={`${tab.tool}: type here; this survives moves and splits`}
            className="h-full w-full resize-none bg-transparent p-3 text-sm outline-none"
          />
        </Dock.Tab>
      )}
    </Dock>
  );
}

/** A window's own action uses its own glyph: "+" is the Dock's add-tool control. */
function NoteIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" />
      <path d="M14 3v5h5M12 11v6M9 14h6" />
    </svg>
  );
}

/**
 * Settings in the shared order: General first, then the library's common
 * sections (Typography, Themes), then the app's own (About).
 */
function DemoSettings({
  theme,
  onTheme,
  onClose,
}: {
  theme: string;
  onTheme: (id: string) => void;
  onClose: () => void;
}) {
  const [compactRows, setCompactRows] = useState(false);
  const sections: ToolSettings[] = orderSettingsSections([
    { id: "about", label: "About", render: () => <p className="text-sm">Voltron UI demo.</p> },
    themesSettingsSection({
      value: theme,
      onChange: onTheme,
      themes: THEMES.filter((t) => t.id === "light" || t.id === "dark"),
    }),
    typographySettingsSection(),
    {
      id: "general",
      label: "General",
      render: () => (
        <SettingToggle label="Compact rows" checked={compactRows} onChange={setCompactRows} />
      ),
    },
  ]);
  return (
    <SettingsDialog onClose={onClose}>
      {sections.map((section) => (
        <SettingsDialog.Section
          key={section.id}
          id={section.id}
          label={section.label}
          icon={section.icon}
        >
          {section.render()}
        </SettingsDialog.Section>
      ))}
    </SettingsDialog>
  );
}

const NOTE = `# Shared markdown editor

Rendered by default; the toggle switches to the **raw markdown**. Links like [[Another Note]] stay plain text without an app extension, and #tags too.

- [ ] Try a task
- [x] Switch modes: edits are kept

\`\`\`ts
const answer: number = 42;
\`\`\`

\`\`\`mermaid
flowchart LR
    Rendered <--> Source
\`\`\`

| Mode | Surface |
| --- | --- |
| Rendered | TipTap |
| Source | textarea |
`;

/** Helm's note view, as an app would wire it: the app owns the text and the mode. */
function NoteEditorDemo() {
  const [mode, setMode] = useState<MarkdownMode>("rendered");
  const [edited, setEdited] = useState(false);
  // The safe pattern: `value` is read once per document (a constant here; an app
  // keys the editor per document), edits are flagged with `onEdit`, and the text
  // is read with `getMarkdown()` when it is saved.
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-12 pt-4">
        <h1 className="min-w-0 flex-1 truncate text-lg font-semibold">
          Shared markdown editor{edited ? " •" : ""}
        </h1>
        <MarkdownModeToggle mode={mode} onModeChange={setMode} />
      </div>
      <MarkdownEditor
        value={NOTE}
        onEdit={() => setEdited(true)}
        mode={mode}
        placeholder="Start writing…"
        className="min-h-0 flex-1"
      />
    </div>
  );
}

function Dot() {
  return <span aria-hidden="true" className="h-2 w-2 rounded-full bg-current opacity-60" />;
}

function Shell({
  app,
  onSwitch,
  theme,
  chooseTheme,
}: {
  app: App;
  onSwitch: (app: App) => void;
  /** Owned by Demo: the Shell remounts per app, the document's theme doesn't. */
  theme: string;
  chooseTheme: (theme: string) => void;
}) {
  const layout = usePanelLayout(layouts[app]);
  const [listWidth, setListWidth] = useState(260);
  const [listPreview, setListPreview] = useState<number | null>(null);
  // The Settings gear lives in the panel's footer (and the rail's): never in a closable window.
  const [settingsOpen, setSettingsOpen] = useState(false);
  return (
    <AppFrame>
      <Toolbar>
        <PanelToggle {...layout.toggle("left")} />
        <HistoryButtons history={appHistory} />
        <Toolbar.DragRegion>
          <span className="text-[13px] opacity-70">{app}</span>
        </Toolbar.DragRegion>
        <IconButton
          label="Toggle theme"
          onClick={() => chooseTheme(theme === "dark" ? "light" : "dark")}
        >
          <Dot />
        </IconButton>
        <PanelToggle {...layout.toggle("right")} />
      </Toolbar>
      <AppFrame.Body>
        <SidePanel
          {...layout.panel("left")}
          collapsed={
            <IconRail footer={<SettingsButton onClick={() => setSettingsOpen(true)} />}>
              {APPS.map((a) => (
                <button
                  key={a}
                  type="button"
                  aria-label={a}
                  aria-current={a === app ? "true" : undefined}
                  onClick={() => {
                    onSwitch(a);
                    // The rail reopens the panel and focuses the tool's window if it's there.
                    layouts[a].setOpen("left", true);
                    leftDock.focusTool("apps");
                  }}
                  className="flex h-9 w-9 items-center justify-center rounded-lg bg-base-200 text-[12px] font-semibold"
                >
                  {a.slice(0, 2).toUpperCase()}
                </button>
              ))}
              <IconRail.Spacer />
              <IconButton
                label="Expand left panel"
                onClick={() => layouts[app].setOpen("left", true)}
              >
                <Dot />
              </IconButton>
            </IconRail>
          }
          footer={<SettingsButton onClick={() => setSettingsOpen(true)} />}
        >
          <div className="flex h-full min-h-0 flex-col p-1">
            <LeftDock app={app} onSwitch={onSwitch} />
          </div>
        </SidePanel>
        <Main
          overflow={app === "Helm" || app === "Panes" ? "hidden" : "auto"}
          className={app === "Helm" ? "flex-row" : app === "Panes" ? "p-1" : "p-6"}
        >
          {app === "Panes" ? (
            <PanesDemo />
          ) : app === "Helm" ? (
            <>
              <div
                style={{ width: listPreview ?? listWidth }}
                className="shrink-0 overflow-y-auto p-4"
              >
                Note list
              </div>
              <PanelSeparator
                label="Resize note list"
                width={listPreview ?? listWidth}
                bounds={{ min: 200, max: 480 }}
                onPreview={setListPreview}
                onCommit={setListWidth}
              />
              <NoteEditorDemo />
            </>
          ) : (
            <p>
              {app} main content. Panels stay open in a narrow window; close them yourself. This
              text follows Settings › Typography.
            </p>
          )}
        </Main>
        <SidePanel {...layout.panel("right")}>
          <div className="flex h-full min-h-0 flex-col p-1">
            <RightDock />
          </div>
        </SidePanel>
      </AppFrame.Body>
      {settingsOpen && (
        <DemoSettings theme={theme} onTheme={chooseTheme} onClose={() => setSettingsOpen(false)} />
      )}
    </AppFrame>
  );
}

export function Demo() {
  const app = useHistory(appHistory, (s) => s.current);
  useHistoryShortcuts(appHistory);
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? "dark");
  const chooseTheme = (next: string) => {
    document.documentElement.dataset.theme = next;
    setTheme(next);
  };
  return (
    <Shell
      key={app}
      app={app}
      onSwitch={(next) => appHistory.push(next)}
      theme={theme}
      chooseTheme={chooseTheme}
    />
  );
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Demo />
    </StrictMode>,
  );
}
