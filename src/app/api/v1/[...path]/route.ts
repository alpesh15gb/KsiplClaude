import { errorResponse, notFound } from "@/lib/api/http";

// Unknown /api/v1 paths answer with the JSON error envelope instead of an HTML page.
const unknown = () => errorResponse(notFound("That API endpoint"));
export const GET = unknown;
export const POST = unknown;
export const PATCH = unknown;
export const PUT = unknown;
export const DELETE = unknown;
