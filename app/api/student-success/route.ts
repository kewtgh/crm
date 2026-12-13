import { POST as save, PATCH as update } from "@/lib/student-success-api";
export { GET } from "@/lib/student-success-api";

// The framework supplies a route context even on the collection. Only the
// separate /[id] route binds the submitted Case to a URL parameter.
export function POST(request: Request) { return save(request, undefined); }
export function PATCH(request: Request) { return update(request, undefined); }
