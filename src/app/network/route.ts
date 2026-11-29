/** The network now lives on the crew home: /network?case=… opens that case's conversation there. */
export function GET(request: Request) {
  const url = new URL(request.url);
  const target = new URL("/", url);
  const caseId = url.searchParams.get("case");
  if (caseId) target.searchParams.set("case", caseId);
  return Response.redirect(target, 307);
}
