import fs from "node:fs";
import { notFound } from "next/navigation";
import { Editor } from "./editor";

/** Temporary: a note with a video app, for reproducing mobile flicker. Development only. */
export default async function NoteVideoPage({ searchParams }: { searchParams: Promise<{ full?: string }> }) {
  const { full } = await searchParams;
  if (process.env.NODE_ENV === "production") notFound();
  const md = fs.readFileSync(process.env.NOTE_VIDEO_MD ?? "/private/tmp/claude-501/-Users-suniltiwari-Desktop-train-llm/07fa31be-231a-4a0f-a257-4e2b4b5b8f36/scratchpad/ch21.md", "utf8");
  const specs = [...md.matchAll(/```custom\n([\s\S]*?)\n```/g)].map((m) => m[1]!).filter((s) => s.includes("<video"));
  const doc = [
    { type: "paragraph", content: "Intro paragraph." },
    ...specs.slice(0, 2).flatMap((spec) => [{ type: "interactive", props: { kind: "custom", spec } }, { type: "paragraph", content: "Text after the video. ".repeat(20) }]),
  ];
  return full ? <Editor doc={undefined} markdown={md.replace(/^---[\s\S]*?---\n/, "")} /> : <Editor doc={{ blocks: doc }} />;
}
