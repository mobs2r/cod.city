// Shared map directory. Source provenance is internal, never a menu silo or
// proof of a playable runtime. Native manifests still decide availability.
const maps=(disc,rows,modes=['multiplayer'])=>rows.map(([mapId,name])=>Object.freeze({id:`${disc}:${mapId}`,mapId,source:disc,name,modes}));
export const MAP_DIRECTORY=Object.freeze([
 ...maps('SC7E52',[
  ['mp_nuked','Nuketown'],['mp_firingrange','Firing Range'],['mp_mountain','Summit'],['mp_array','Array'],['mp_cosmodrome','Launch'],
  ['mp_cracked','Cracked'],['mp_crisis','Crisis'],['mp_duga','Grid'],['mp_hanoi','Hanoi'],['mp_cairo','Havana'],['mp_havoc','Jungle'],['mp_radiation','Radiation'],['mp_villa','Villa'],['mp_russianbase','WMD']]),
 ...maps('RJAE52',[
  ['mp_convoy','Ambush'],['mp_backlot','Backlot'],['mp_bloc','Bloc'],['mp_bog','Bog'],['mp_countdown','Countdown'],['mp_crash','Crash'],['mp_crossfire','Crossfire'],['mp_citystreets','District'],['mp_farm','Downpour'],['mp_overgrown','Overgrown'],['mp_pipeline','Pipeline'],['mp_shipment','Shipment'],['mp_showdown','Showdown'],['mp_strike','Strike'],['mp_vacant','Vacant'],['mp_cargoship','Wet Work']]),
 // The extracted Wii zones contain Seelow (mp_suburban), not mp_airfield.
 ...maps('RVYE52',[
  ['mp_asylum','Asylum'],['mp_castle','Castle'],['mp_courtyard','Courtyard'],['mp_dome','Dome'],['mp_hangar','Hangar'],['mp_makin','Makin'],['mp_shrine','Cliffside'],['mp_suburban','Seelow']]),
 ...maps('SM8E52',[
  ['mp_plaza2','Arkaden'],['mp_mogadishu','Bakaara'],['mp_bootleg','Bootleg'],['mp_carbon','Carbon'],['mp_dome','Dome'],['mp_exchange','Downturn'],['mp_lambeth','Fallen'],['mp_hardhat','Hardhat'],['mp_interchange','Interchange'],['mp_alpha','Lockdown'],['mp_bravo','Mission'],['mp_radar','Outpost'],['mp_paris','Resistance'],['mp_seatown','Seatown'],['mp_underground','Underground'],['mp_village','Village']],['multiplayer','survival']),
]);
export function sharedMapChoices(mode,existing=[]){
 const result=new Map(existing.map(m=>[m.id,{...m,available:m.available!==false}]));
 for(const map of MAP_DIRECTORY)if(map.modes.includes(mode)&&!result.has(map.id))result.set(map.id,{...map,available:false});
 return [...result.values()];
}
