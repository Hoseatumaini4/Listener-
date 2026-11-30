// Text used by the search box on the dashboard.
export function searchText(session, document) {
  const fromDoc = document?.sections?.flatMap((s) => [s.heading, s.text]) || [];
  return [session.title, session.speaker, ...fromDoc].filter(Boolean).join(' ').slice(0, 200_000);
}
