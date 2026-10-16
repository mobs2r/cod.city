# PiLLS adaptation scope

User-approved scope: adapt the **full supplied gum list** into original PiLLS over later passes, not just a small selection. This is a roadmap, not an implemented catalogue or a verification of the reference games' tiers.

## Shipped foundation

- One roll costs 1,000 COiNS and awards one owned pill.
- Five distinct equipped types; random in-map collection from owned stock.
- Inventory is spent only on a confirmed swallow, with idempotent receipts.
- PiLLS are core gameplay: they do not disqualify personal records.
- Account-wide PiLLS Popped counts confirmed swallows, not purchases or pickups.
- Current six working effects: Mint Condition, Quick Fix, Overtime, Pocket Reserve, Board Certified, Second Wind. The roll odds remain equal across these six until later releases actually add effects.

## Full reference checklist — pending adaptation

Original names, balancing, durations, stacking and supported-mode behavior must be designed and tested before each addition. Repeated/renamed references may share an implementation, but every distinct behavior must be accounted for. Do not show unfinished effects as owned, rollable or functional. Do not copy franchise branding/assets. Whimsical effects remain cosmetic with no gameplay advantage.

### Classic references

Alchemical Antithesis; Always Done Swiftly; Anywhere But Here!; Armamental Accomplishment; Arms Grace; Arsenal Accelerator; Coagulant; Danger Closest; Firing On All Cylinders; Impatient; In Plain Sight; Lucky Crit; Now You See Me; Stock Options; Sword Flay.

### Mega references

Aftertaste; Burned Out; Dead of Nuclear Winter; Ephemeral Enhancement; I'm Feeling Lucky; Immolation Liquidation; Licensed Contractor; Phoenix Up; Pop Shocks; Respin Cycle; Spatial Inversion; Unbearable.

### Rare references

Aftertaste; Anywhere But Here!; Arsenal Accelerator / Accelerator; Cache Back; Kill Joy; Patient Chemist; Power Keg; Shields Up; Stock Option; Tactical Diffusion; Temporal Gift; Undead Man Walking.

### Epic references

Board Games; Board to Death; Dead Drop; Elemental Exposure; Exit Strategy; Explosive Flourish; Extra Credit; Free Fire; Mind Blown; Nowhere But There!; Power Vacuum; Profit Sharing; Requipment; Respin Cycle; Soda Fountain; Who's Keeping Score?

### Legendary references

Armor Gettin' / Armor Geton; Crate Power; Flavor Hexed / Flavor Hex; Head Drama; Idle Eyes; Immolation Liquidation; Modified Chaos; On The House; Phoenix Up; Round Off; Support Group; Wall Power; Wall-to-Wall Clearance.

### Ultra references

Gift Card; Hidden Power; Killing Time; Near Death Experience; Perkaholic; Power Vacuum; Reign Drops; Round Robin; Time Out; Wonderbar!; Shopping Free.

### Whimsical references

Classified / Secret Tier (needs a concrete cosmetic definition); Die Pitched; Holiday Cheer; Indiegestion; Jacked Lanterns; Newtonian Negation; Quacknarok; Rainburps / Rains; Slaylist / Slay List.

## Release gates

Each addition needs a server catalogue entry, compatible database allowlist, inventory/equip validation, actual gameplay hooks, clear duration/stacking rules, fair published roll odds, animation/UI, and tests for confirmation, reconnects, expiry, downing, and exit. Multiplayer effects must be enforced by the relevant match authority, not inferred from cosmetic peer packets. Keep debug/test-assisted safeguards separate from normal PiLLS use.
