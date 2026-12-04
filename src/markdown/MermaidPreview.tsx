import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { findTheme, type Theme } from "../settings/themes";
import { mermaidAriaLabel, renderMermaid } from "./mermaid";

const RENDER_DEBOUNCE_MS = 300;

/**
 * Renders diagrams in a subtree with a theme other than the app's — the PDF
 * print view uses it to draw them on its own (light) palette.
 */
export const MermaidThemeOverride = createContext<Theme | null>(null);

function subscribeToDocumentTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return () => observer.disconnect();
}

const documentThemeId = () => document.documentElement.getAttribute("data-theme");

/** The app's theme: the `data-theme` on :root that Voltron's `applyTheme` sets. */
function useDocumentTheme(): Theme {
  const id = useSyncExternalStore(subscribeToDocumentTheme, documentThemeId, () => null);
  return findTheme(id);
}

interface MermaidPreviewProps {
  source: string;
  onActivate: () => void;
}

export function MermaidPreview({ source, onActivate }: MermaidPreviewProps) {
  const appTheme = useDocumentTheme();
  const theme = useContext(MermaidThemeOverride) ?? appTheme;
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Only edits are debounced; opening a note should show its diagrams at once.
  const hasRenderedRef = useRef(false);

  useEffect(() => {
    if (!source.trim()) {
      setSvg(null);
      setError(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(
      () => {
        renderMermaid(source, theme).then(
          (out) => {
            if (cancelled) return;
            hasRenderedRef.current = true;
            setSvg(out);
            setError(null);
          },
          (e: unknown) => {
            if (cancelled) return;
            hasRenderedRef.current = true;
            setError(e instanceof Error ? e.message : String(e));
          },
        );
      },
      hasRenderedRef.current ? RENDER_DEBOUNCE_MS : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [source, theme]);

  if (!source.trim()) return null;

  return (
    // Clicking is a mouse shortcut into the source; keyboard users reach it
    // with the arrow keys or the block's "Edit source" button.
    // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard path described above
    // biome-ignore lint/a11y/noStaticElementInteractions: keyboard path described above
    <div
      className="vt-md-mermaid"
      // Read by print views to know when every diagram has settled.
      data-state={error ? "error" : svg ? "ready" : "pending"}
      contentEditable={false}
      onClick={onActivate}
      title="Click to edit diagram source"
    >
      {svg ? (
        <div
          className="vt-md-mermaid-svg"
          role="img"
          aria-label={mermaidAriaLabel(source)}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: mermaid "strict" output, then DOMPurify (sanitizeMermaidSvg)
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : !error ? (
        <div className="vt-md-mermaid-status">Rendering diagram…</div>
      ) : null}
      {error && (
        <div className="vt-md-mermaid-error">
          <p className="vt-md-mermaid-error-title">Couldn't render this diagram</p>
          <div className="vt-md-mermaid-error-detail">{error}</div>
        </div>
      )}
    </div>
  );
}
