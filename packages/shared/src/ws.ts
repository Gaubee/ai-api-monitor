// The WebSocket message protocol. server → client only.

import { z } from "zod/v4";
import { ProbeResultSchema } from "./types.ts";

export const ProbeResultMsgSchema = z.object({
  type: z.literal("probe-result"),
  result: ProbeResultSchema,
});

export const TargetsChangedMsgSchema = z.object({
  type: z.literal("targets-changed"),
});

export const WsMessageSchema = z.discriminatedUnion("type", [
  ProbeResultMsgSchema,
  TargetsChangedMsgSchema,
]);
export type WsMessage = z.infer<typeof WsMessageSchema>;
