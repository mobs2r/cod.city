// Keep native ADS attachment poses; widen only the hip presentation for bulky
// gun models rather than scaling the gun away from its animated hands.
export function viewmodelFov(weapon,adsBlend=0){
  const hip=/^ray_gun/.test(weapon??'')?84:/^mp5k/.test(weapon??'')?79:72;
  const f=Math.max(0,Math.min(1,adsBlend));return hip+(65-hip)*f;
}
