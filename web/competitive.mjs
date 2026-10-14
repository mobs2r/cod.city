export async function loadCompetitiveBoards(fetcher = fetch) {
  const read = async query => {
    const r = await fetcher('/api/leaderboards?' + new URLSearchParams({ ...query, limit: 10 }), { cache: 'no-store' });
    if (!r.ok) throw Error('Verified standings are currently unavailable. Personal records are kept separately.');
    const data = await r.json();
    if (data.authority !== 'dedicated' || !Array.isArray(data.rows)) throw Error('The server did not return verified standings.');
    return data.rows;
  };
  try {
    const [tdm, ffa, ...zombies] = await Promise.all([read({ mode: 'tdm' }), read({ mode: 'ffa' }), ...[1, 2, 3, 4].map(partySize => read({ mode: 'zombies', map: 'zombie_theater', partySize }))]);
    return { loading: false, tdm, ffa, zombies, error: null };
  } catch (error) { return { loading: false, error: error.message }; }
}
