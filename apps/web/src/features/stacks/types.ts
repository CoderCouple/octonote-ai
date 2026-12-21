import type { Stack, StackCreate, StackUpdate, StackView } from "@octonote/shared";

export type { Stack, StackCreate, StackUpdate, StackView };

/** `GET /stacks/:id` and `POST .../stacks` add the ids of the owned pair. */
export type StackWithPair = Stack & { noteId: string | null; canvasId: string | null };
