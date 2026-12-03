import { llmsFull, textResponse } from "@/lib/llms";

/// GET /llms-full.txt: every tool with its inputs, the verdicts, the contract rules and the limits.
export function GET() {
  return textResponse(llmsFull());
}
