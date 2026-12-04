// The four app shapes, composed from the same parts. Run with `npm run dev`.
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AppFrame,
  createDock,
  createPaneLayout,
  createPanelLayout,
  Dock,
  emptyDock,
  IconButton,
  IconRail,
  Main,
  Nav,
  Pane,
  PanelSeparator,
  PanelToggle,
  PaneWorkspace,
  SettingsButton,
  SidePanel,
  singlePane,
  stackLayout,
  Toolbar,
  usePanelLayout,
} from "../src";
import "./demo.css";

type App = "Forge" | "Helm" | "Judgement" | "Compass" | "Panes";
const APPS: App[] = ["Forge", "Helm", "Judgement", "Compass", "Panes"];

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
              <IconButton size="sm" label="Add note">
                +
              </IconButton>
            ) : undefined
          }
        >
          {tab.tool === "header" ? (
            <div className="px-3 py-2 font-semibold">Voltron demo</div>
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

function Dot() {
  return <span aria-hidden="true" className="h-2 w-2 rounded-full bg-current opacity-60" />;
}

function Shell({ app, onSwitch }: { app: App; onSwitch: (app: App) => void }) {
  const layout = usePanelLayout(layouts[app]);
  const [listWidth, setListWidth] = useState(260);
  const [listPreview, setListPreview] = useState<number | null>(null);
  const [theme, setTheme] = useState("dark");
  // The Settings gear lives in the panel's footer (and the rail's): never in a closable window.
  const [settingsNote, setSettingsNote] = useState(false);
  return (
    <AppFrame>
      <Toolbar>
        <PanelToggle {...layout.toggle("left")} />
        <Toolbar.DragRegion>
          <span className="text-[13px] opacity-70">{app}</span>
        </Toolbar.DragRegion>
        <IconButton
          label="Toggle theme"
          onClick={() => {
            const next = theme === "dark" ? "light" : "dark";
            document.documentElement.dataset.theme = next;
            setTheme(next);
          }}
        >
          <Dot />
        </IconButton>
        <PanelToggle {...layout.toggle("right")} />
      </Toolbar>
      <AppFrame.Body>
        <SidePanel
          {...layout.panel("left")}
          collapsed={
            <IconRail footer={<SettingsButton onClick={() => setSettingsNote(true)} />}>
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
          footer={<SettingsButton onClick={() => setSettingsNote(true)} />}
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
              <div className="min-w-0 flex-1 overflow-y-auto p-6">Editor</div>
            </>
          ) : (
            <p>
              {app} main content. Panels stay open in a narrow window; close them yourself.
              {settingsNote && " Settings would open here."}
            </p>
          )}
        </Main>
        <SidePanel {...layout.panel("right")}>
          <div className="flex h-full min-h-0 flex-col p-1">
            <RightDock />
          </div>
        </SidePanel>
      </AppFrame.Body>
    </AppFrame>
  );
}

function Demo() {
  const [app, setApp] = useState<App>("Forge");
  return <Shell key={app} app={app} onSwitch={setApp} />;
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Demo />
    </StrictMode>,
  );
}
