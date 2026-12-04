// Pure (no node:*) so the webview bundle can share it via messageText.ts.

import { asRecord } from "../../utils/record";

function asString(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

/**
 * The message an `event_msg` payload carries, in either rollout format. Legacy
 * threads persist `user_message`/`agent_message`; paginated threads (codex-cli
 * ≥0.153) persist neither and record an `item_completed` turn item instead
 * (rollout/src/policy.rs persisted_event_msg). `response_item` messages are never
 * read: they also carry developer and injected context.
 *
 * Every AgentMessage counts, commentary phase included: the legacy
 * `agent_message` was emitted for every AgentMessage item whatever its phase
 * (protocol/src/legacy_events.rs as_legacy_events), so this keeps parity.
 */
export function codexEventMessage(
  payload: Record<string, unknown>,
): { role: "user" | "assistant"; text: string } | undefined {
  if (payload.type === "user_message" || payload.type === "agent_message") {
    const text = asString(payload.message);
    return text ? { role: payload.type === "user_message" ? "user" : "assistant", text } : undefined;
  }
  if (payload.type !== "item_completed") {
    return undefined;
  }
  const item = asRecord(payload.item);
  const role = item?.type === "UserMessage" ? "user" : item?.type === "AgentMessage" ? "assistant" : undefined;
  if (!role || !Array.isArray(item?.content)) {
    return undefined;
  }
  // UserMessage parts are `text`, AgentMessage parts `Text`; images, mentions and
  // skills carry no text. Joined unseparated, as codex's own `message()` does.
  const text = item.content
    .map((part) => {
      const p = asRecord(part);
      return p?.type === "text" || p?.type === "Text" ? (asString(p.text) ?? "") : "";
    })
    .join("");
  return text ? { role, text } : undefined;
}
