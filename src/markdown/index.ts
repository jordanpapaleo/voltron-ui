// `@jordanpapaleo/voltron-ui/markdown`: a markdown editor with a rendered
// (TipTap rich text) and a source (raw text) surface, and the toggle between
// them. Ported from Helm's note editor. TipTap, lowlight and Mermaid are
// dependencies of this entry only.
export { BlockCommands } from "./BlockCommands";
export { CodeBlockView, richCodeBlock } from "./CodeBlockView";
export {
  BLOCK_SEPARATOR,
  docPositionToTextOffset,
  docTextLength,
  markdownIndexToTextOffset,
  markdownTextLength,
  type ResolvedPosition,
  resolveTextOffset,
  textOffsetToDocPosition,
  textOffsetToMarkdownIndex,
} from "./cursor-position";
export { ClearMarksOnEnter, HeadingKeyboardFix } from "./editor-keyboard";
export {
  applyEditorShortcut,
  bindMarkdownShortcuts,
  bindRichEditor,
  EDITOR_SHORTCUTS,
  type EditorShortcutId,
  handleEditorShortcutKeydown,
  installEditorShortcutListener,
  isEditorShortcutId,
  isFormattingShortcut,
  matchEditorShortcut,
  wrapMarkdownSelection,
} from "./editor-shortcuts";
export {
  CodeBlockGapCursor,
  getEditorMarkdown,
  handleTextPaste,
  type ImageResolver,
  LinkClicks,
  type MarkdownExtensionOptions,
  markdownExtensions,
  ParagraphMarkdown,
  TaskItemMarkdown,
  TaskListMarkdown,
  unescapeWikiLinks,
} from "./extensions";
export { FindReplaceBar, findTextMatches, type SourceFindTarget } from "./FindReplaceBar";
export {
  FindReplaceExtension,
  type FindReplacePluginState,
  findMatchesInDocument,
  findReplacePluginKey,
} from "./findReplaceExtension";
export { LANGUAGES, lowlight } from "./lowlight";
export {
  MarkdownEditor,
  type MarkdownEditorHandle,
  type MarkdownEditorProps,
  type MarkdownEditorSlots,
  type MarkdownFindOptions,
  type PastedImage,
} from "./MarkdownEditor";
export {
  type MarkdownMode,
  MarkdownModeToggle,
  type MarkdownModeToggleProps,
} from "./MarkdownModeToggle";
export { MermaidPreview, MermaidThemeOverride } from "./MermaidPreview";
export {
  closeMermaidSource,
  MermaidSourceExtension,
  mermaidSourceOpenAt,
  openMermaidSource,
} from "./MermaidSource";
export { isMermaidLanguage, mermaidAriaLabel, renderMermaid, sanitizeMermaidSvg } from "./mermaid";
export { type MermaidThemeVariables, mermaidThemeVariables, oklchToHex } from "./mermaid-theme";
export { applyScrollFraction, getScrollFraction } from "./scroll-fraction";
