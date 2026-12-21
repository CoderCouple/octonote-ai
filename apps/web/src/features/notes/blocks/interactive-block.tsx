"use client";

import { SceneExportProvider } from "@octonote/motion";
import { exportWatermark } from "@/components/made-with-badge";

/**
 * `interactive` block: an explorable widget, an infographic, flashcards, practice questions, a
 * quiz, a mind map, matching, an animated scene or a sandboxed custom app,
 * drawn from a JSON spec by the @octonote/widgets, /interactive and /motion
 * libraries. In markdown it's a fence named after its kind (```quiz) holding
 * the JSON, so the CLI and assistants can write them.
 *
 * The spec is untrusted (pasted, or written by an agent): it's validated
 * before anything renders, and a broken one shows its problems instead of
 * white-screening the note. Custom apps run in a sandboxed iframe with
 * no network. Editors can edit the JSON (only valid
 * JSON is saved) or ask the AI to change the block; readers just use it.
 */
import "@octonote/widgets/styles.css";
import "@octonote/infographic/styles.css";
import "@octonote/interactive/styles.css";
import "@octonote/motion/styles.css";
import "@octonote/compose/styles.css";
import { createReactBlockSpec } from "@blocknote/react";
import {
  checkBlock,
  customEntry,
  customVideos,
  defaultCatalog,
  type CustomBlock,
  type Issue,
} from "@octonote/compose";
import {
  BlockView,
  CustomExperience,
  downloadVideo,
} from "@octonote/compose/react";
import {
  defaultComponents,
  InteractiveProvider,
  mindmapToMermaid,
  webStorageStore,
  type MindmapNode,
} from "@octonote/interactive";
import { webWidgetStore, WidgetsProvider } from "@octonote/widgets";
import katex from "katex";
import "katex/dist/katex.min.css";
import {
  Code2,
  Download,
  FileCode2,
  Loader2,
  Network,
  Play,
  Sparkles,
  Square,
} from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createCanvasClientApi } from "@/features/canvas/api/canvases-client-api";
import { RESOURCE_PATH } from "@/features/sharing";
import { Button } from "@/components/ui/button";
import { clientApi } from "@/lib/api/client-fetch";

/** Every kind a note can embed, including sandboxed custom apps. */
export const notesCatalog = defaultCatalog.with(customEntry);

export const INTERACTIVE_LABELS: Record<string, string> = {
  widget: "Interactive widget",
  infographic: "Infographic",
  flashcards: "Flashcards",
  mcq: "Practice questions",
  quiz: "Quiz",
  mindmap: "Mind map",
  matching: "Matching",
  scene: "Animation",
  custom: "Custom app",
};

/** A starter spec for a kind: the catalog's example, which is tested to be valid. */
export function starterSpec(kind: string): string {
  const { kind: _kind, ...spec } = notesCatalog.get(kind)?.example ?? {};
  return JSON.stringify(spec);
}

// Progress (answers, known cards) stays in the reader's browser, per block.
const store =
  typeof window === "undefined"
    ? undefined
    : webStorageStore(window.localStorage, "octonote-block:");

/** The note's workspace, for actions that create things next to it (e.g. a canvas from a mind map). */
export const NoteWorkspaceContext = createContext<string | null>(null);
// Each reader's widget settings (slider positions and the like), kept per block.
const widgetStore =
  typeof window === "undefined"
    ? undefined
    : webWidgetStore(window.localStorage, "octonote-widget:");

/** TeX in widget formula lines, typeset with KaTeX (trust off: no links, classes or styles from content). */
export function renderMath(tex: string) {
  return (
    <span
      dangerouslySetInnerHTML={{
        __html: katex.renderToString(tex, {
          throwOnError: false,
          trust: false,
          displayMode: false,
        }),
      }}
    />
  );
}

// $…$ in card text, with no space just inside the dollars, so "$5 and $10" stays text.
const MATH = /(\$\$[^$]+\$\$|\$(?!\s)[^$\n]+?(?<!\s)\$)/g;

/** Card and activity text with its $…$ maths typeset; the rest stays plain text. */
export function renderRichText(text: string) {
  if (!text.includes("$")) return text;
  return text.split(MATH).map((part, i) =>
    i % 2 ? <span key={i}>{renderMath(part.replace(/^\$\$?|\$\$?$/g, ""))}</span> : part,
  );
}

export const InteractiveBlock = createReactBlockSpec(
  {
    type: "interactive" as const,
    propSchema: {
      kind: { default: "widget" },
      spec: { default: "" },
    },
    content: "none" as const,
  },
  {
    toExternalHTML: ({ block }) => (
      <pre>
        <code className={`language-${block.props.kind}`}>
          {block.props.spec}
        </code>
      </pre>
    ),
    render: ({ block, editor }) => (
      <InteractiveView
        id={block.id}
        kind={block.props.kind}
        spec={block.props.spec}
        editable={editor.isEditable}
        update={(props) => editor.updateBlock(block, { props })}
      />
    ),
  },
);

type Check =
  | { ok: true; block: Parameters<typeof BlockView>[0]["block"] }
  | { ok: false; issues: Issue[] };

function check(kind: string, spec: string, id: string): Check {
  let value: unknown;
  try {
    value = JSON.parse(spec || "{}");
  } catch (error) {
    return {
      ok: false,
      issues: [
        { path: "", message: `Not valid JSON: ${(error as Error).message}` },
      ],
    };
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    return {
      ok: false,
      issues: [{ path: "", message: "The spec must be a JSON object" }],
    };
  const result = checkBlock(notesCatalog, { ...(value as object), kind }, id);
  return result.ok ? result : { ok: false, issues: result.issues };
}

function InteractiveView({
  id,
  kind,
  spec,
  editable,
  update,
}: {
  id: string;
  kind: string;
  spec: string;
  editable: boolean;
  update: (props: Partial<{ kind: string; spec: string }>) => void;
}) {
  const dark = useIsDark();
  const theme = dark ? "dark" : "light";
  const result = useMemo(() => check(kind, spec, id), [kind, spec, id]);
  const [mode, setMode] = useState<"view" | "json" | "ai">("view");
  const label = INTERACTIVE_LABELS[kind] ?? kind;
  // A custom app's title and controls live in the toolbar, not around the app.
  const custom: CustomBlock | undefined =
    result.ok && result.block.renderer === "custom"
      ? result.block.custom
      : undefined;
  // Flashcards and mind maps, like custom apps, show their title in the toolbar and nothing above themselves.
  const activity =
    result.ok &&
    result.block.renderer === "interactive" &&
    (kind === "flashcards" || kind === "mindmap")
      ? (result.block.spec as { title?: string; description?: string })
      : undefined;
  const bare = useMemo(() => {
    if (!result.ok || !activity) return result.ok ? result.block : undefined;
    const { title: _title, description: _description, ...spec } = activity;
    return { ...result.block, spec } as typeof result.block;
  }, [result, activity]);
  const heading = custom?.title ?? activity?.title;
  const [running, setRunning] = useState(true);
  const [showCode, setShowCode] = useState(false);
  const videos = useMemo(
    () => (custom && editable ? customVideos(custom.html) : []),
    [custom, editable],
  );

  return (
    <div
      className="my-1 w-full"
      contentEditable={false}
      // Keys typed inside the block (flashcard shortcuts, slider arrows, JSON) belong to it, not the editor.
      onKeyDown={(e) => e.stopPropagation()}
      onPaste={(e) => e.stopPropagation()}
    >
      <div className="group bg-card relative overflow-hidden rounded-xl border">
        {editable ? (
          <header className="flex items-center justify-between gap-2 border-b px-3 py-1.5">
            <span
              className="text-muted-foreground min-w-0 truncate text-xs font-medium"
              title={heading}
            >
              {heading ?? (kind === "custom" ? null : label)}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              {custom ? (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1.5 text-xs"
                    onClick={() => setShowCode((v) => !v)}
                    aria-pressed={showCode}
                  >
                    <FileCode2 className="size-3.5" />
                    Code
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1.5 text-xs"
                    onClick={() => setRunning((r) => !r)}
                  >
                    {running ? (
                      <Square className="size-3.5" />
                    ) : (
                      <Play className="size-3.5" />
                    )}
                    {running ? "Stop" : "Run"}
                  </Button>
                  {videos.map((video, i) => (
                    <Button
                      key={i}
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1.5 text-xs"
                      onClick={() =>
                        downloadVideo(video, custom.title, i, videos.length)
                      }
                      title="Download video"
                    >
                      <Download className="size-3.5" />
                      {videos.length > 1 ? `Download ${i + 1}` : "Download"}
                    </Button>
                  ))}
                </>
              ) : null}
              {kind === "mindmap" && result.ok ? (
                <OpenAsCanvas spec={result.block} />
              ) : null}
              <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1.5 text-xs"
                onClick={() => setMode((m) => (m === "ai" ? "view" : "ai"))}
                aria-pressed={mode === "ai"}
              >
                <Sparkles className="size-3.5" />
                Ask AI
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1.5 text-xs"
                onClick={() => setMode((m) => (m === "json" ? "view" : "json"))}
                aria-pressed={mode === "json"}
              >
                <Code2 className="size-3.5" />
                Edit JSON
              </Button>
            </div>
          </header>
        ) : null}

        {editable && mode === "ai" ? (
          <AskAi
            kind={kind}
            spec={spec}
            disabled={!result.ok}
            onDone={(next) => (update({ spec: next }), setMode("view"))}
          />
        ) : null}
        {editable && (mode === "json" || !result.ok) ? (
          <JsonEditor
            kind={kind}
            spec={spec}
            id={id}
            onSave={(next) => (update({ spec: next }), setMode("view"))}
            onCancel={result.ok ? () => setMode("view") : undefined}
          />
        ) : null}

        <div className="p-3">
          {result.ok ? (
            <InteractiveProvider exportOverlay={exportWatermark}
              components={defaultComponents}
              theme={theme}
              store={store}
              renderText={renderRichText}
            ><SceneExportProvider overlay={exportWatermark}>
              <WidgetsProvider
                theme={theme}
                store={widgetStore}
                renderMath={renderMath}
              >
                {custom ? (
                  <CustomExperience
                    block={custom}
                    theme={theme}
                    editable={editable}
                    bare
                    running={running}
                    onRunningChange={setRunning}
                    showCode={editable && showCode}
                  />
                ) : (
                  <BlockView
                    block={bare ?? result.block}
                    theme={theme}
                    editable={editable}
                  />
                )}
              </WidgetsProvider>
            </SceneExportProvider></InteractiveProvider>
          ) : !editable ? (
            <p className="text-muted-foreground text-sm">
              This {label.toLowerCase()} couldn't be shown.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Edit the spec as JSON. Problems show as you type; only a valid spec can be saved. */
function JsonEditor({
  kind,
  spec,
  id,
  onSave,
  onCancel,
}: {
  kind: string;
  spec: string;
  id: string;
  onSave: (spec: string) => void;
  onCancel?: () => void;
}) {
  const [draft, setDraft] = useState(() => pretty(spec));
  useEffect(() => setDraft(pretty(spec)), [spec]);
  const result = useMemo(() => check(kind, draft, id), [kind, draft, id]);
  return (
    <div className="border-b p-3">
      <textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        spellCheck={false}
        aria-label="Block JSON"
        className="bg-muted/40 h-64 w-full resize-y rounded-md border p-3 font-mono text-xs outline-none"
      />
      {result.ok ? null : (
        <ul
          className="text-destructive mt-2 max-h-28 list-disc overflow-auto pl-5 text-xs"
          role="alert"
        >
          {result.issues.slice(0, 6).map((issue, i) => (
            <li key={i}>
              {issue.path ? <code>{issue.path}</code> : null} {issue.message}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex justify-end gap-2">
        {onCancel ? (
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button
          size="sm"
          disabled={!result.ok}
          onClick={() => onSave(JSON.stringify(JSON.parse(draft)))}
        >
          Apply
        </Button>
      </div>
    </div>
  );
}

/** Ask the AI to change this block ("make it harder", "add two more cards"). */
function AskAi({
  kind,
  spec,
  disabled,
  onDone,
}: {
  kind: string;
  spec: string;
  disabled: boolean;
  onDone: (spec: string) => void;
}) {
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  async function submit() {
    if (!instruction.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await clientApi.post<{
        kind: string;
        spec: Record<string, unknown>;
      }>("/ai/blocks/edit", { kind, spec: JSON.parse(spec), instruction });
      onDone(JSON.stringify(result.spec));
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "The AI couldn't change this block.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-2 border-b p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="flex gap-2">
        <input
          ref={input}
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          placeholder={
            disabled
              ? "Fix the JSON errors first"
              : "e.g. Make it harder, add a slider for years"
          }
          disabled={disabled || busy}
          aria-label="What should change?"
          className="bg-background flex-1 rounded-md border px-3 py-1.5 text-sm outline-none"
        />
        <Button
          type="submit"
          size="sm"
          disabled={disabled || busy || !instruction.trim()}
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : "Change"}
        </Button>
      </div>
      {error ? <p className="text-destructive text-xs">{error}</p> : null}
    </form>
  );
}

function pretty(spec: string): string {
  try {
    return JSON.stringify(JSON.parse(spec || "{}"), null, 2);
  } catch {
    return spec;
  }
}

function useIsDark() {
  const [dark, setDark] = useState(
    () =>
      typeof document !== "undefined" &&
      document.documentElement.classList.contains("dark"),
  );
  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() =>
      setDark(root.classList.contains("dark")),
    );
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

/** Turns a mind map into an editable Octonote canvas (via mermaid) and opens it in a new tab. */
function OpenAsCanvas({ spec }: { spec: unknown }) {
  const workspaceId = useContext(NoteWorkspaceContext);
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const block = spec as { spec?: { title?: string; nodes?: MindmapNode[] } };
  const nodes = block.spec?.nodes;
  if (!workspaceId || !nodes?.length) return null;
  const open = async () => {
    setState("busy");
    // Open the tab now, while we still have the click, and point it at the canvas once it exists.
    const tab = window.open("", "_blank");
    try {
      const root = nodes.find((n) => n.parent === undefined);
      const canvas = await createCanvasClientApi(workspaceId, {
        title: (block.spec?.title ?? root?.label ?? "Mind map").slice(0, 120),
        mermaid: mindmapToMermaid(nodes),
      });
      const url = RESOURCE_PATH.canvas(canvas.id);
      if (tab) tab.location.href = url;
      else window.location.href = url;
      setState("idle");
    } catch {
      tab?.close();
      setState("failed");
    }
  };
  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-7 gap-1.5 text-xs"
      onClick={() => void open()}
      disabled={state === "busy"}
      title="Make an editable canvas from this mind map"
    >
      {state === "busy" ? (
        <Loader2 className="size-3.5 animate-spin" />
      ) : (
        <Network className="size-3.5" />
      )}
      {state === "failed" ? "Couldn't create canvas" : "Open as canvas"}
    </Button>
  );
}
