import { OPENAPI, jsonDoc } from "@/lib/discovery";

/// GET /openapi.json: OpenAPI description of the Vowfi HTTP API.
export function GET() {
  return jsonDoc(OPENAPI, "application/vnd.oai.openapi+json");
}
