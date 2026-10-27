// Same weapon move-scale the dedicated server reads from the live inventory.
// ADS uses adsMoveSpeedScale when the weapon defines one; otherwise hip fire
// keeps moveSpeedScale. Missing stats stay at full speed.
export function weaponMoveScale(stats, ads = false) {
  if (!stats) return 1;
  if (ads && stats.adsMoveSpeedScale > 0) return stats.adsMoveSpeedScale;
  if (stats.moveSpeedScale > 0) return stats.moveSpeedScale;
  return 1;
}
