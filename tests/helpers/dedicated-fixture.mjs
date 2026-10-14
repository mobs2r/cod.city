export const stats = { test_rifle: { clipSize: 10, startRounds: 20, maxRounds: 30, damage: 50, fireTime: 100, reloadTime: 1000, raiseTime: 0, dropTime: 0, fireType: 0, shotCount: 1, locHead: 2 } };
export const players = [{ id: 'p1', accountId: 'account1', name: 'One', team: 0 }, { id: 'p2', accountId: 'account2', name: 'Two', team: 1 }];
export function fixture({ wall = false, head = false, eligible = true } = {}) {
  const positions = new Map();
  let zombieHost;
  const arena = { competitiveReady: eligible,
    createMovement(player, index) {
      const position = [index * 100, 0, 0]; positions.set(player.id, position);
      const state = () => ({ position: position.slice(), velocity: [0, 0, 0], eyeHeight: 60, stance: 'stand', dive: 'none', sprint: false });
      return { getState: state, step(command, dt) { position[1] += command.moveY * 190 * dt; return state(); } };
    },
    trace: () => ({ fraction: wall ? .001 : 1, startSolid: false, normal: [0, 0, 1] }),
    hitPlayers: (r, targets) => targets.length ? { actorId: targets[0].id, fraction: .01, hitLocation: head ? 'head' : 'torso_upper' } : null,
    async createZombies(host) { zombieHost = host; return { step() {}, hitTest: () => null, snapshot: () => ({ round: 1, actors: [] }), dispose() {} }; },
  };
  return { arena, positions, get zombieHost() { return zombieHost; } };
}
