// Seat -> public id learned during a match. In memory for this tab only.
// The ids are cod.city public ids, not platform accounts.

export const encounterIds = new Map();

export function noteEncounter(seatId, card) {
  const id = typeof seatId === 'string' ? seatId.slice(0, 80) : '';
  if (!id || !card?.publicId) return;
  encounterIds.set(id, {
    publicId: card.publicId,
    name: card.name || '',
    clan: card.clan || '',
    team: card.team ?? null,
    profile: card.profile === true,
  });
}

export function encounterMap() {
  return Object.fromEntries([...encounterIds].map(([seat, card]) => [seat, card.publicId]));
}
