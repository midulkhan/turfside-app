/**
 * Every push the test servers would have sent. With two processes on one database (API_URL_2, as in
 * CI) either may send a given push, so both are asked; asking also makes each send what is waiting.
 */
export async function sentPushes() {
  const all = await Promise.all(
    [process.env.API_URL, process.env.API_URL_2].filter(Boolean).map(async (api) => {
      const r = await fetch(`${api}/v1/test/pushes`);
      return ((await r.json()) as { sent: Record<string, any>[] }).sent;
    }),
  );
  return all.flat();
}
