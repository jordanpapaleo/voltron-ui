import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import type { ReactNodeViewProps } from "@tiptap/react";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";
import { LANGUAGES, lowlight } from "./lowlight";
import { MermaidPreview } from "./MermaidPreview";
import { closeMermaidSource, mermaidSourceOpenAt, openMermaidSource } from "./MermaidSource";
import { isMermaidLanguage } from "./mermaid";

/**
 * Transaction meta MarkdownEditor sends after `setEditable(…, false)`, which
 * emits nothing on its own, so node views can re-check `editor.isEditable`.
 */
export const EDITABLE_CHANGED = "vtEditableChanged";

/** The code block the app renders: highlighted, with mermaid previews. */
export function richCodeBlock() {
  return CodeBlockLowlight.extend({
    addNodeView() {
      return ReactNodeViewRenderer(CodeBlockView);
    },
  }).configure({ lowlight });
}

export function CodeBlockView({ node, updateAttributes, editor, getPos }: ReactNodeViewProps) {
  const language = (node.attrs.language as string | null) ?? "";
  const isMermaid = isMermaidLanguage(language);
  // Diagrams show only the rendered image until their source is opened.
  const sourceOpen = useMermaidSourceOpen(editor, getPos, isMermaid);
  const hasSource = !!node.textContent.trim();
  const showSource = !isMermaid || !hasSource || sourceOpen;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  // Read-only documents get no language picker (hidden, not disabled), and a
  // picker open when the editor locks closes without writing.
  const editable = useEditorEditable(editor);
  useEffect(() => {
    if (!editable) setEditing(false);
  }, [editable]);

  const suggestions = draft
    ? LANGUAGES.filter((l) => l.startsWith(draft.toLowerCase())).slice(0, 8)
    : [];

  function startEdit() {
    if (!editor.isEditable) return;
    setDraft(language);
    setActiveIndex(0);
    setEditing(true);
    requestAnimationFrame(() => inputRef.current?.select());
  }

  function select(lang: string) {
    setEditing(false);
    // The editor can lock while the picker is open; a locked document never changes.
    if (!editor.isEditable) return;
    updateAttributes({ language: lang || null });
  }

  function commit() {
    select(draft.trim().toLowerCase());
  }

  function openSource() {
    const pos = getPos();
    if (pos === undefined) return;
    editor.view.dispatch(openMermaidSource(editor.state.tr, pos));
    editor.view.focus();
  }

  function toggleSource() {
    if (!sourceOpen) return openSource();
    editor.view.dispatch(closeMermaidSource(editor.state.tr));
    editor.view.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, suggestions.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      suggestions[activeIndex] ? select(suggestions[activeIndex]) : commit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      setEditing(false);
    }
  }

  return (
    <NodeViewWrapper className="vt-md-code-block">
      <div className="vt-md-code-lang-bar" contentEditable={false}>
        {editing && editable ? (
          <div className="vt-md-code-lang-editing">
            <input
              ref={inputRef}
              className="vt-md-code-lang-input"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setActiveIndex(0);
              }}
              onBlur={commit}
              onKeyDown={handleKeyDown}
              placeholder="language"
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
            />
            {suggestions.length > 0 && (
              <ul className="vt-md-code-lang-dropdown">
                {suggestions.map((lang, i) => (
                  <li
                    key={lang}
                    className={`vt-md-code-lang-option${i === activeIndex ? " active" : ""}`}
                    onMouseDown={(e) => {
                      e.preventDefault(); // keeps input focused so blur doesn't fire
                      select(lang);
                    }}
                  >
                    {lang}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <>
            {isMermaid && hasSource && editable && (
              <button
                className="vt-md-code-lang-btn"
                type="button"
                aria-expanded={sourceOpen}
                // Keep editor focus on click, so its blur does not close the
                // source just before this toggles it.
                onMouseDown={(e) => e.preventDefault()}
                onClick={toggleSource}
              >
                {sourceOpen ? "Hide source" : "Edit source"}
              </button>
            )}
            {editable ? (
              <button className="vt-md-code-lang-btn" onClick={startEdit} type="button">
                {language || <span className="vt-md-code-lang-empty">language</span>}
              </button>
            ) : (
              // Read-only: the language is information, not a control.
              language && <span className="vt-md-code-lang-label">{language}</span>
            )}
          </>
        )}
      </div>
      <pre className={showSource ? undefined : "vt-md-code-collapsed"}>
        <NodeViewContent />
      </pre>
      {isMermaid && <MermaidPreview source={node.textContent} onActivate={openSource} />}
    </NodeViewWrapper>
  );
}

/** `editor.isEditable`, re-rendering when `setEditable` flips it. */
function useEditorEditable(editor: ReactNodeViewProps["editor"]): boolean {
  const [editable, setEditable] = useState(editor.isEditable);
  useEffect(() => {
    const check = () => setEditable(editor.isEditable);
    check();
    editor.on("update", check);
    editor.on("transaction", check);
    return () => {
      editor.off("update", check);
      editor.off("transaction", check);
    };
  }, [editor]);
  return editable;
}

function useMermaidSourceOpen(
  editor: ReactNodeViewProps["editor"],
  getPos: ReactNodeViewProps["getPos"],
  enabled: boolean,
): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const check = () => {
      const pos = getPos();
      setOpen(pos !== undefined && mermaidSourceOpenAt(editor.state, pos));
    };
    check();
    editor.on("transaction", check);
    return () => {
      editor.off("transaction", check);
    };
  }, [editor, getPos, enabled]);
  return open;
}
