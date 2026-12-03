// The Settings window, in Forge's layout: sections listed on the left, the
// chosen section on the right. Apps compose it from Sections; the dialog owns
// navigation, keyboard, closing and focus.
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

export interface SettingsSectionProps {
  id: string;
  label: string;
  icon?: ReactNode;
  children: ReactNode;
}

/** One section of the dialog. Rendered by SettingsDialog, never on its own. */
function Section(_props: SettingsSectionProps): null {
  return null;
}

export interface SettingsDialogProps {
  onClose: () => void;
  /** Uncontrolled starting section (unknown ids fall back to the first). */
  defaultSection?: string;
  /** Controlled section, e.g. for deep links. Pair with onSectionChange. */
  section?: string;
  onSectionChange?: (id: string) => void;
  title?: string;
  children: ReactNode;
}

function CloseIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function SettingsDialog({
  onClose,
  defaultSection,
  section,
  onSectionChange,
  title = "Settings",
  children,
}: SettingsDialogProps) {
  const sections = Children.toArray(children).filter(
    (child): child is ReactElement<SettingsSectionProps> =>
      isValidElement(child) && child.type === Section,
  );
  const ids = sections.map((s) => s.props.id);
  const [own, setOwn] = useState(() =>
    defaultSection && ids.includes(defaultSection) ? defaultSection : ids[0],
  );
  const current = section !== undefined && ids.includes(section) ? section : own;
  const active = sections.find((s) => s.props.id === current) ?? sections[0];
  const tabs = useRef<Record<string, HTMLButtonElement | null>>({});
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const choose = (id: string, focus = false) => {
    if (section === undefined) setOwn(id);
    onSectionChange?.(id);
    if (focus) tabs.current[id]?.focus();
  };

  // Focus the chosen section on open; give focus back to the opener on close.
  // Runs once on mount (layout effect so focus is in place before paint).
  // biome-ignore lint/correctness/useExhaustiveDependencies: mount/unmount only
  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    tabs.current[current]?.focus();
    return () => opener?.focus?.();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const step = (delta: number) => {
    const index = ids.indexOf(current);
    choose(ids[(index + delta + ids.length) % ids.length], true);
  };

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes via the document listener
    // biome-ignore lint/a11y/noStaticElementInteractions: backdrop click closes, like the apps' modals
    <div
      data-testid="vt-settings-backdrop"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="vt-settings-title"
        className="vt-border flex h-[560px] max-h-full w-[780px] max-w-full overflow-hidden rounded-xl border bg-base-100 text-base-content shadow-2xl"
      >
        <div className="vt-border flex w-48 shrink-0 flex-col gap-1 border-r bg-base-200/50 p-3">
          <h2 id="vt-settings-title" className="px-2 pb-2 font-semibold">
            {title}
          </h2>
          <div
            role="tablist"
            aria-orientation="vertical"
            aria-label={`${title} sections`}
            className="flex flex-col gap-0.5"
          >
            {sections.map(({ props: s }) => (
              <button
                key={s.id}
                ref={(el) => {
                  tabs.current[s.id] = el;
                }}
                type="button"
                role="tab"
                aria-selected={current === s.id}
                aria-current={current === s.id ? "page" : undefined}
                tabIndex={current === s.id ? 0 : -1}
                className="vt-nav-row"
                onClick={() => choose(s.id)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown" || event.key === "ArrowRight") {
                    event.preventDefault();
                    step(1);
                  }
                  if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
                    event.preventDefault();
                    step(-1);
                  }
                }}
              >
                {s.icon}
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <div role="tabpanel" className="relative min-w-0 flex-1 overflow-y-auto p-6">
          <button
            type="button"
            className="vt-icon-button absolute top-3 right-3"
            aria-label="Close settings"
            title="Close settings"
            onClick={onClose}
          >
            <CloseIcon />
          </button>
          <h3 className="mb-4 text-base font-semibold">{active?.props.label}</h3>
          <div className="flex flex-col gap-5">{active?.props.children}</div>
        </div>
      </div>
    </div>
  );
}

SettingsDialog.Section = Section;
