import { llmsShort, textResponse } from "@/lib/llms";

/// GET /llms.txt: what Vowfi is and which tool to call, for agents and LLMs.
export function GET() {
  return textResponse(llmsShort());
}
