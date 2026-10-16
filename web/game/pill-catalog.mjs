// PiLLS are Cod.City's inventory-safe presentation of the complete Zombies
// consumable roster.  IDs never change: Omerta records quantities and equipped
// slots by ID, while this file only tells the local, verified match what an
// already-confirmed consumable does.
const pill=(id,name,description,color,rarity,effect={})=>Object.freeze({id,name,description,color,rarity,effect:Object.freeze(effect)});

export const PILL_CATALOG=Object.freeze([
  // Original Cod.City cabinet PiLLs remain collectible alongside the expanded
  // Zombies collection; existing Omerta inventory IDs therefore stay valid.
  pill('mint-condition','Mint Condition','Take reduced damage for 45 seconds.','#9ce9c7','cod.city',{seconds:45,damage:.65}),
  pill('quick-fix','Quick Fix','Reload substantially faster for 60 seconds.','#b6d7ff','cod.city',{seconds:60,reload:.65}),
  pill('overtime','Overtime','Doubles personal zombie score for 45 seconds.','#ffd497','cod.city',{seconds:45,points:2}),
  pill('pocket-reserve','Pocket Reserve','Refill your reserve ammunition.','#e3c1ff','cod.city',{action:'ammo'}),
  pill('board-certified','Board Certified','Restore every broken window board.','#e6bb96','cod.city',{action:'boards'}),
  pill('second-wind','Second Wind','Restore health and reduce damage briefly.','#ffb8b8','cod.city',{seconds:15,damage:.65,heal:true}),

  // Classic collection
  pill('alchemical-antithesis','Alchemical Antithesis','Score feeds reserve ammo for one minute.','#83d9c5','classic',{seconds:60,pointsToAmmo:10}),
  pill('always-done-swiftly','Always Done Swiftly','Move more freely while aiming for three rounds.','#a7d7ff','classic',{rounds:3,adsMove:1.24}),
  pill('armamental-accomplishment','Armamental Accomplishment','Faster reload, weapon change, and melee recovery for three rounds.','#d5b9ff','classic',{rounds:3,reload:.65,switch:.65,melee:.65}),
  pill('arms-grace','Arms Grace','Your carried weapons are protected through your next revive.','#f6c7a7','classic',{until:'revive',keepWeapons:true}),
  pill('anywhere-but-here','Anywhere But Here!','Blink to a safe point and release a concussive pulse.','#a5eee6','classic',{charges:2,action:'teleport'}),
  pill('arsenal-accelerator','Arsenal Accelerator','Field systems charge faster for five minutes.','#ffd77f','classic',{seconds:300,fieldCharge:1.5}),
  pill('coagulant','Coagulant','Extends your bleed-out window for twenty minutes.','#f4a9a9','classic',{seconds:1200,bleedout:3}),
  pill('danger-closest','Danger Closest','Explosive self-damage is negated for three rounds.','#ffc498','classic',{rounds:3,explosiveImmune:true}),
  pill('firing-on-all-cylinders','Firing On All Cylinders','Allows weapon fire while sprinting for three rounds.','#bde7a5','classic',{rounds:3,fireWhileSprint:true}),
  pill('in-plain-sight','In Plain Sight','Enemies lose interest in you briefly.','#b7b9ff','classic',{charges:2,seconds:10,action:'untarget'}),
  pill('impatient','Impatient','Allows a spectating player to return near round end.','#e1e1b1','classic',{until:'roundEnd',earlyRespawn:true}),
  pill('lucky-crit','Lucky Crit','Raises alternate-ammo critical chance through this round.','#ffd99d','classic',{rounds:1,aatChance:2}),
  pill('now-you-see-me','Now You See Me','Draws enemy attention to you for ten seconds.','#ffadca','classic',{charges:1,seconds:10,action:'taunt'}),
  pill('stock-option','Stock Option','Feeds shots from reserves for 138 seconds.','#c5d7ff','classic',{seconds:138,stockFire:true}),
  pill('sword-flay','Sword Flay','Your melee strikes deal greatly increased damage for 150 seconds.','#e9b3ff','classic',{seconds:150,meleeDamage:5}),

  // Mega collection
  pill('aftertaste','Aftertaste','Keep map perks after your next revival window.','#ffb7a0','mega',{rounds:3,keepPerks:true}),
  pill('disorderly-combat','Disorderly Combat','Cycles held weapons during a five-minute scramble.','#e7c2ff','mega',{seconds:300,weaponCycle:10}),
  pill('board-games','Board Games','One repair restores a whole window for five rounds.','#dab78d','mega',{rounds:5,windowRepair:true}),
  pill('burned-out','Burned Out','Melee hits against you ignite nearby enemies twice.','#ff8e72','mega',{charges:2,trigger:'meleeDamage',burnNearby:true}),
  pill('cache-back','Cache Back','Drops a Max Ammo pickup.','#8acfff','mega',{charges:1,action:'powerup',powerup:'full_ammo'}),
  pill('crawl-space','Crawl Space','Turns nearby undead into crawlers.','#b6f0b6','mega',{charges:5,action:'crawl'}),
  pill('crate-power','Crate Power','The next Mystery Box weapon is upgraded.','#f6cc81','mega',{until:'box',boxPap:true}),
  pill('dead-of-nuclear-winter','Dead Of Nuclear Winter','Drops a Nuke pickup.','#c9e8ff','mega',{charges:2,action:'powerup',powerup:'nuke'}),
  pill('ephemeral-enhancement','Ephemeral Enhancement','Temporarily upgrades the weapon in hand.','#c4c2ff','mega',{charges:2,seconds:60,action:'tempPap'}),
  pill('extra-pockets','Extra Pockets','Opens a temporary third weapon position.','#a7dbb0','mega',{seconds:300,extraSlot:true}),
  pill('fatal-contraption','Fatal Contraption','Calls in a temporary heavy weapon.','#f0a9a1','mega',{charges:2,action:'deathMachine'}),
  pill('fear-in-headlights','Fear In Headlights','Enemies you see are stopped for two minutes.','#a6d6ff','mega',{charges:1,seconds:120,seenFreeze:true}),
  pill('flavor-hex','Flavor Hex','Transforms into a fresh high-tier PiLL draw.','#c6a7f5','mega',{action:'rerollMega'}),
  pill('head-drama','Head Drama','Body shots receive headshot treatment through this round.','#f0b8e8','mega',{rounds:1,headDrama:true}),
  pill('im-feeling-lucky',"I'm Feeling Lucky",'Drops a random core pickup.','#ffe19d','mega',{charges:2,action:'randomPowerup'}),
  pill('idle-eyes','Idle Eyes','All enemies become passive for thirty seconds.','#bad8ff','mega',{charges:3,seconds:30,action:'freeze'}),
  pill('immolation-liquidation','Immolation Liquidation','Starts a Fire Sale.','#ffb17d','mega',{charges:3,action:'powerup',powerup:'fire_sale'}),
  pill('killing-time','Killing Time','Pauses nearby enemy aggression for twenty seconds.','#b7d9f3','mega',{charges:1,seconds:20,action:'freeze'}),
  pill('kill-joy','Kill Joy','Drops an Insta-Kill pickup.','#ffb6a5','mega',{charges:2,action:'powerup',powerup:'insta_kill'}),
  pill('licensed-contractor','Licensed Contractor','Drops a Carpenter pickup.','#d8c199','mega',{charges:3,action:'powerup',powerup:'carpenter'}),
  pill('mind-blown','Mind Blown','Detonates visible enemy heads.','#f6a9ce','mega',{charges:3,action:'headBurst'}),
  pill('near-death-experience','Near Death Experience','Nearby revives are immediate for three rounds.','#c7efff','mega',{rounds:3,nearRevive:true,keepPerks:true}),
  pill('on-the-house','On The House','Awards the squad a random available perk.','#bde8bd','mega',{charges:1,action:'randomPerk'}),
  pill('perkaholic','Perkaholic','Grants every perk available on this map.','#f6d27b','mega',{action:'allPerks'}),
  pill('phoenix-up','Phoenix Up','Revives the squad and preserves perks.','#ffb0ba','mega',{charges:1,action:'reviveSquad',keepPerks:true}),
  pill('pop-shocks','Pop Shocks','Your next five melee hits arc electricity.','#b9d9ff','mega',{charges:5,trigger:'melee',electricMelee:true}),
  pill('profit-sharing','Profit Sharing','Shares nearby score gains for ten minutes.','#ace4c0','mega',{seconds:600,sharePoints:true}),
  pill('power-vacuum','Power Vacuum','Greatly improves pickup drops for four rounds.','#d0bdff','mega',{rounds:4,powerupRate:4}),
  pill('respin-cycle','Respin Cycle','Forces the Mystery Box to offer a different weapon.','#ffcf9b','mega',{charges:1,action:'respinBox'}),
  pill('reign-drops','Reign Drops','Drops the complete core pickup set.','#d3eaff','mega',{charges:1,action:'allPowerups'}),
  pill('round-robbin',"Round Robbin'",'Ends the round and awards the team score.','#c5f0a5','mega',{charges:1,action:'skipRound',award:1600}),
  pill('self-medication','Self Medication','Stores up to three emergency self-revives.','#f2b2aa','mega',{charges:3,trigger:'down',selfRevive:true}),
  pill('shopping-free','Shopping Free','Map purchases cost nothing for one minute.','#a4e3db','mega',{seconds:60,freePurchases:true}),
  pill('slaughter-slide','Slaughter Slide','Six slides release a close explosive burst.','#ffb59c','mega',{charges:6,trigger:'slide',slideBlast:true}),
  pill('soda-fountain','Soda Fountain','The next perk purchase grants a bonus perk.','#d6c4ff','mega',{until:'perk',bonusPerk:true}),
  pill('temporal-gift','Temporal Gift','Doubles active pickup lifetimes through this round.','#c2dcff','mega',{rounds:1,powerupDuration:2}),
  pill('undead-man-walking','Undead Man Walking','For four minutes, undead can only shuffle.','#b7e8ca','mega',{seconds:240,slowEnemies:true}),
  pill('wall-power','Wall Power','The next wall weapon is upgraded.','#f5c98a','mega',{until:'wallBuy',wallPap:true}),
  pill('whos-keeping-score',"Who's Keeping Score?",'Drops a Double Points pickup.','#f6db9d','mega',{charges:2,action:'powerup',powerup:'double_points'}),

  // Newer collection-only additions (duplicates above intentionally share one PiLL).
  pill('accelerator','Accelerator','Accelerates the equipped field system.','#9edaff','rare',{seconds:180,fieldCharge:1.5}),
  pill('power-keg','Power Keg','Drops a Full Power recharge.','#ffe199','rare',{charges:1,action:'fullPower'}),
  pill('shields-up','Shields Up','Doubles armour durability for three minutes.','#b7d7ff','rare',{seconds:180,armor:2}),
  pill('dead-drop','Dead Drop','Secures your current gear and score snapshot.','#b6e6cd','epic',{action:'checkpoint'}),
  pill('exit-strategy','Exit Strategy','Opens an exfil window with lighter pressure.','#c7e5ff','epic',{action:'exfil'}),
  pill('free-fire','Free Fire','Temporarily stops ammo consumption.','#ffcf9d','epic',{seconds:30,unlimitedAmmo:true}),
  pill('nowhere-but-there','Nowhere But There','Warp to and revive a downed teammate.','#cabfff','epic',{charges:1,action:'teammateRevive'}),
  pill('modified-chaos','Modified Chaos','Reconfigures useful map-component drops.','#efafc8','legendary',{action:'mapUtility'}),
  pill('wall-to-wall-clearance','Wall To Wall Clearance','Wall purchases cost 10 essence briefly.','#c1efd1','legendary',{seconds:45,wallCost:10}),
  pill('hidden-power','Hidden Power','Upgrades the held weapon to its highest available rarity.','#efd084','ultra',{action:'legendaryWeapon'}),
  pill('time-out','Time Out','Creates a brief safe timeline around the squad.','#b8e0ff','ultra',{seconds:30,action:'freeze'}),
  pill('wonderbar','Wonderbar!','The next Mystery Box spin guarantees a wonder weapon.','#f0bcff','ultra',{until:'box',wonderBox:true}),
  pill('holiday-cheer','Holiday Cheer','Applies a festive visual variant for this match.','#ffb6b6','whimsical',{seconds:600,cosmetic:'holiday'}),
  pill('indiegestion','Indiegestion','Applies delightfully unstable ragdoll physics.','#d5e5a8','whimsical',{seconds:600,cosmetic:'physics'}),
  pill('newtonian-negation','Newtonian Negation','Enemy defeats float skyward for this match.','#b9dfff','whimsical',{seconds:600,cosmetic:'float'}),
  pill('quacknarok','Quacknarok','Applies the duck audio and cosmetic mix.','#ffe98f','whimsical',{seconds:600,cosmetic:'duck'}),
  pill('elemental-exposure','Elemental Exposure','Negates environmental and trap damage.','#b8efdd','arcade',{seconds:90,hazardImmune:true}),
  pill('tactical-diffusion','Tactical Diffusion','Tactical clears award bonus score.','#c7c4ff','arcade',{seconds:120,tacticalScore:true}),
]);

export const pillById=id=>PILL_CATALOG.find(p=>p.id===id)??null;
export const PILL_LOADOUT_SIZE=5;
