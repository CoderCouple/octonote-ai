import fs from "node:fs";
import { notFound } from "next/navigation";
import { StackTest } from "./stack-test";

/** Temporary: the real project page with a note full of video apps, for reproducing mobile flicker. Development only. */
export default function StackVideoPage() {
  if (process.env.NODE_ENV === "production") notFound();
  const md = fs.readFileSync("/private/tmp/claude-501/-Users-suniltiwari-Desktop-train-llm/07fa31be-231a-4a0f-a257-4e2b4b5b8f36/scratchpad/ch21.md", "utf8");
  return <StackTest markdown={md.replace(/^---[\s\S]*?---\n/, "")} />;
}
