/* 10-data.js — classes, abilities, auras. Pure data; the engine interprets `fx` effect lists. */
(function () {
  'use strict';
  var G = window.G;

  G.SCHOOLS = {
    physical: '#d9c7a3', fire: '#ff7a2e', frost: '#7fd4ff', arcane: '#c07bff',
    holy: '#ffe27a', shadow: '#8d6bff', nature: '#7ddc6a', fel: '#9be24a'
  };

  G.CLASSES = {
    vanguard: {
      id: 'vanguard', name: 'Vanguard', role: 'Melee Bruiser', armor: 'Plate', difficulty: 1,
      color: '#c8442b', accent: '#e9b44c',
      look: 'Hulking plate-armoured warrior: horned great-helm, layered pauldrons, tattered crimson tabard and cape, wielding a massive two-handed greatsword.',
      blurb: 'Charges in, stuns, and grinds enemies down. Rage builds as you deal and take damage.',
      hp: 16200, speed: 238,
      resource: { name: 'Rage', color: '#d8402c', max: 100, start: 0, regen: 0, onHitTaken: 3 },
      auto: { kind: 'melee', range: 100, swing: 1.8, dmg: [315, 390], school: 'physical', gain: 9 },
      abilities: ['rending_blow', 'bull_rush', 'crippling_sweep', 'executioners_arc', 'skullcrack', 'iron_resolve', 'unbroken']
    },
    arcanist: {
      id: 'arcanist', name: 'Arcanist', role: 'Ranged Caster', armor: 'Cloth', difficulty: 3,
      color: '#5aa9ff', accent: '#c07bff',
      look: 'Slender spellcaster: deep-blue and violet layered robes with silver rune trim, high collar, pointed hood, floating crystal-topped staff, glowing hands.',
      blurb: 'Fire and frost from range. Fragile, but roots, slows and teleports keep enemies away.',
      hp: 13400, speed: 222,
      resource: { name: 'Mana', color: '#3f8cff', max: 100, start: 100, regen: 2.2 },
      auto: null,
      abilities: ['ember_lance', 'glacial_spike', 'frost_shackle', 'stasis_prism', 'spell_rift', 'phase_step', 'hoarfrost_shell']
    },
    shade: {
      id: 'shade', name: 'Shade', role: 'Melee Assassin', armor: 'Leather', difficulty: 2,
      color: '#b9c24a', accent: '#6a4bd6',
      look: 'Lean hooded assassin: dark charcoal leathers with buckled straps, face-mask and deep cowl, flowing short scarf, twin curved daggers, glowing green eyes.',
      blurb: 'Strikes from the shadows with stuns and poison. Starts every match in stealth.',
      hp: 14200, speed: 242,
      resource: { name: 'Energy', color: '#f2d33c', max: 100, start: 100, regen: 12 },
      auto: { kind: 'melee', range: 100, swing: 1.35, dmg: [240, 300], school: 'physical', gain: 0 },
      abilities: ['viper_strike', 'nerve_strike', 'shadowstep', 'throat_jab', 'veil', 'phantom_guard', 'flicker']
    },
    lightwarden: {
      id: 'lightwarden', name: 'Dawnkeeper', role: 'Healer', armor: 'Cloth', difficulty: 2,
      color: '#f4d77a', accent: '#ffffff',
      look: 'Serene battle-priest: white and gold vestments with a long stole, sun-disc halo mantle behind the head, ornate golden censer-mace in one hand, an open tome in the other.',
      blurb: 'Keeps the team alive with heals and shields, and can still smite. Essential in 2v2 and 3v3.',
      hp: 13600, speed: 222,
      resource: { name: 'Mana', color: '#3f8cff', max: 100, start: 100, regen: 1.1 },
      auto: null,
      abilities: ['mending_light', 'renewing_bloom', 'aegis_of_dawn', 'radiant_lash', 'purify', 'blinding_radiance', 'unshaken']
    },
    ranger: {
      id: 'ranger', name: 'Ranger', role: 'Ranged Marksman', armor: 'Mail', difficulty: 2,
      color: '#6fbf5a', accent: '#d8a657',
      look: 'Wiry wilderness archer: forest-green hooded cloak with a feathered shoulder, scaled mail tunic, leather bracers, quiver of fletched arrows, tall recurve longbow.',
      blurb: 'Relentless arrows on the move. Traps, slows and a backwards leap control the distance.',
      hp: 15400, speed: 228,
      resource: { name: 'Focus', color: '#e08a3c', max: 100, start: 100, regen: 7.5 },
      auto: { kind: 'ranged', range: 640, swing: 2.0, dmg: [360, 430], school: 'physical', gain: 0, proj: 'arrow', projSpeed: 1500 },
      abilities: ['piercing_shot', 'quick_volley', 'hobbling_shot', 'amber_trap', 'vault', 'wild_aspect', 'hunters_remedy']
    }
  };
  G.CLASSES.blightcaller = {
    id: 'blightcaller', name: 'Hexwright', role: 'Affliction Caster', armor: 'Cloth', difficulty: 3,
    color: '#8e5bd6', accent: '#9be24a',
    look: 'Gaunt occultist: tattered black and deep-purple robes with sickly green embroidery and a ragged hem, tall spiked collar, horned bone half-mask with glowing green eyes, a chained grimoire at the hip, a gnarled staff topped with a caged green soul-flame, wisps of green-violet smoke around the hands.',
    blurb: 'Rots enemies from afar with curses and brands that burn over time, then unravels them. Fragile and slow to kill, but relentless.',
    hp: 14000, speed: 222,
    resource: { name: 'Mana', color: '#3f8cff', max: 100, start: 100, regen: 2.1 },
    auto: null,
    abilities: ['withering_curse', 'cinder_brand', 'lifeleech', 'unravel', 'terrify', 'umbral_ward', 'grave_pact']
  };
  G.CLASSES.grovekeeper = {
    id: 'grovekeeper', name: 'Grovekeeper', role: 'Nature Hybrid', armor: 'Leather', difficulty: 2,
    color: '#5fae4a', accent: '#d9b25f',
    look: 'Wild forest mystic: antlered hood of woven bark and moss, a mantle of layered leaves over hide and living-wood armour, bare forearms wrapped in vines, a gnarled staff with a sprouting crown and a hanging amber lantern, drifting leaves and pollen motes.',
    blurb: 'Thorns, briars and roots from range, with mending for yourself and allies. A sturdy all-rounder that wins slowly: no burst, but hard to pin down.',
    hp: 15400, speed: 226,
    resource: { name: 'Essence', color: '#7ddc6a', max: 100, start: 100, regen: 3.2 },
    auto: null,
    abilities: ['thornlash', 'briar_swarm', 'strangleroot', 'verdant_mend', 'slumberspore', 'wildstride', 'barkhide']
  };
  G.CLASS_ORDER = ['vanguard', 'arcanist', 'shade', 'lightwarden', 'ranger', 'blightcaller', 'grovekeeper'];

  /* ---- Auras (buffs / debuffs). Referenced by abilities via fx:{t:'aura', id} ----
     kind: 'buff'|'debuff'
     cc: 'stun'|'incap'|'fear'|'root'|'silence'|null   (slow is expressed via `speed`)
     dr: diminishing-returns category ('stun'|'incap'|'root') or absent
     breakOnDamage: aura is removed when the unit takes direct damage
     magic: removable by Purify            speed: move-speed multiplier
     dmgTaken / dmgDone / healTaken: multipliers
     dot / hot: {amount, every, school}    absorb: damage shield amount
     vis: visual key for the VFX module (see CONTRACT.md)                         */
  G.AURAS = {
    deep_wound:     { name: 'Deep Wound', kind: 'debuff', dur: 6, dot: { amount: 100, every: 1, school: 'physical' }, healTaken: 0.7, vis: 'bleed', icon: 'rending_blow' },
    bull_rush_stun: { name: 'Trampled', kind: 'debuff', dur: 1.5, cc: 'stun', dr: 'stun', vis: 'stun', icon: 'bull_rush' },
    crippled:       { name: 'Crippled', kind: 'debuff', dur: 6, speed: 0.5, vis: 'slow', icon: 'crippling_sweep' },
    iron_resolve:   { name: 'Iron Resolve', kind: 'buff', dur: 8, dmgTaken: 0.55, vis: 'iron', icon: 'iron_resolve' },
    interrupted:    { name: 'Interrupted', kind: 'debuff', dur: 3, cc: 'silence', vis: 'silence', icon: 'skullcrack' },

    chilled:        { name: 'Chilled', kind: 'debuff', dur: 5, speed: 0.5, magic: true, vis: 'chill', icon: 'glacial_spike' },
    frost_shackle:  { name: 'Frost Shackle', kind: 'debuff', dur: 4, cc: 'root', dr: 'root', magic: true, vis: 'iceroot', icon: 'frost_shackle' },
    stasis_prism:   { name: 'Stasis Prism', kind: 'debuff', dur: 4, cc: 'incap', dr: 'incap', breakOnDamage: true, magic: true, vis: 'prism', icon: 'stasis_prism' },
    phase_ward:     { name: 'Phase Ward', kind: 'buff', dur: 5, absorb: 1800, magic: true, vis: 'arcaneward', icon: 'phase_step' },

    venom:          { name: 'Crippling Venom', kind: 'debuff', dur: 5, speed: 0.6, dot: { amount: 85, every: 1, school: 'nature' }, vis: 'poison', icon: 'viper_strike' },
    nerve_strike:   { name: 'Nerve Strike', kind: 'debuff', dur: 2, cc: 'stun', dr: 'stun', vis: 'stun', icon: 'nerve_strike' },
    veil:           { name: 'Veil', kind: 'buff', dur: 600, stealth: true, speed: 1.15, vis: 'stealth', icon: 'veil' },
    shadow_haste:   { name: 'Shadow Haste', kind: 'buff', dur: 2, speed: 1.3, vis: 'haste', icon: 'shadowstep' },
    phantom_guard:  { name: 'Phantom Guard', kind: 'buff', dur: 4, dmgTaken: 0.5, vis: 'phantom', icon: 'phantom_guard' },

    renewing_bloom: { name: 'Renewing Bloom', kind: 'buff', dur: 8, hot: { amount: 190, every: 1 }, magic: true, vis: 'bloom', icon: 'renewing_bloom' },
    aegis_of_dawn:  { name: 'Aegis of Dawn', kind: 'buff', dur: 12, absorb: 1400, magic: true, vis: 'aegis', icon: 'aegis_of_dawn' },
    sear:           { name: 'Sear', kind: 'debuff', dur: 4, dot: { amount: 140, every: 1, school: 'holy' }, magic: true, vis: 'sear', icon: 'radiant_lash' },
    blinded:        { name: 'Blinded', kind: 'debuff', dur: 3, cc: 'fear', dr: 'incap', breakOnDamage: true, magic: true, vis: 'blind', icon: 'blinding_radiance' },

    hobbled:        { name: 'Hobbled', kind: 'debuff', dur: 5, speed: 0.5, vis: 'slow', icon: 'hobbling_shot' },
    amber_trap:     { name: 'Encased in Amber', kind: 'debuff', dur: 3.5, cc: 'incap', dr: 'incap', breakOnDamage: true, magic: true, vis: 'amber', icon: 'amber_trap' },
    wild_aspect:    { name: 'Wild Aspect', kind: 'buff', dur: 6, dmgTaken: 0.6, speed: 1.3, vis: 'wild', icon: 'wild_aspect' },

    withering_curse: { name: 'Withering Curse', kind: 'debuff', dur: 10, dot: { amount: 170, every: 1, school: 'shadow' }, speed: 0.7, magic: true, vis: 'curse', icon: 'withering_curse' },
    cinder_brand:   { name: 'Cinder Brand', kind: 'debuff', dur: 6, dot: { amount: 218, every: 1, school: 'fel' }, magic: true, vis: 'brand', icon: 'cinder_brand' },
    terrified:      { name: 'Terrified', kind: 'debuff', dur: 3, cc: 'fear', dr: 'incap', breakChance: 0.12, magic: true, vis: 'terror', icon: 'terrify' },
    umbral_ward:    { name: 'Umbral Ward', kind: 'buff', dur: 8, absorb: 1900, magic: true, vis: 'umbral', icon: 'umbral_ward' },

    unbroken:       { name: 'Unbroken', kind: 'buff', dur: 6, hot: { amount: 210, every: 1 }, vis: 'secondwind', icon: 'unbroken' },
    hoarfrost_shell: { name: 'Hoarfrost Shell', kind: 'buff', dur: 4, cc: 'incap', immune: true, hot: { amount: 420, every: 1 }, vis: 'iceblock', icon: 'hoarfrost_shell' },
    flicker:        { name: 'Flicker', kind: 'buff', dur: 3, dodge: 'physical', vis: 'haste', icon: 'flicker' },
    unshaken:       { name: 'Unshaken', kind: 'buff', dur: 6, dmgTaken: 0.6, noInterrupt: true, vis: 'steadfast', icon: 'unshaken' },
    hunters_remedy: { name: "Hunter's Remedy", kind: 'buff', dur: 5, hot: { amount: 200, every: 1 }, vis: 'bloom', icon: 'hunters_remedy' },
    grave_pact:     { name: 'Grave Pact', kind: 'buff', dur: 8, dmgTaken: 0.8, dotLeech: 0.35, vis: 'gravepact', icon: 'grave_pact' },

    briar_swarm:    { name: 'Briar Swarm', kind: 'debuff', dur: 8, dot: { amount: 175, every: 1, school: 'nature' }, magic: true, vis: 'poison', icon: 'briar_swarm' },
    strangleroot:   { name: 'Strangleroot', kind: 'debuff', dur: 3.5, cc: 'root', dr: 'root', dot: { amount: 90, every: 1, school: 'nature' }, magic: true, vis: 'iceroot', icon: 'strangleroot' },
    verdant_mend:   { name: 'Verdant Mend', kind: 'buff', dur: 8, hot: { amount: 200, every: 1 }, magic: true, vis: 'bloom', icon: 'verdant_mend' },
    slumberspore:   { name: 'Slumberspore', kind: 'debuff', dur: 4, cc: 'incap', dr: 'incap', breakOnDamage: true, magic: true, vis: 'amber', icon: 'slumberspore' },
    wildstride:     { name: 'Wildstride', kind: 'buff', dur: 3, speed: 1.5, vis: 'haste', icon: 'wildstride' },
    barkhide:       { name: 'Barkhide', kind: 'buff', dur: 6, dmgTaken: 0.55, hot: { amount: 120, every: 1 }, vis: 'wild', icon: 'barkhide' },

    /* creature-only effects (Spoils of War) */
    dazed:          { name: 'Dazed', kind: 'debuff', dur: 3, speed: 0.6, vis: 'slow', icon: 'brute_smash' },
    ashfang_frenzy: { name: 'Ashfang Frenzy', kind: 'buff', dur: 6, dmgDone: 1.25, speed: 1.15, vis: 'wild', icon: 'raider_howl' },
    mire_rend:      { name: 'Rending Claws', kind: 'debuff', dur: 5, dot: { amount: 90, every: 1, school: 'physical' }, vis: 'bleed', icon: 'mire_pounce' },
    mire_venom:     { name: 'Mire Venom', kind: 'debuff', dur: 6, dot: { amount: 80, every: 1, school: 'nature' }, healTaken: 0.75, vis: 'poison', icon: 'venom_spit' },
    barbed:         { name: 'Barbed', kind: 'debuff', dur: 4, speed: 0.65, vis: 'slow', icon: 'barbed_arrow' },
    snared:         { name: 'Snared', kind: 'debuff', dur: 2, cc: 'root', dr: 'root', vis: 'iceroot', icon: 'snare_net' },
    staggered:      { name: 'Staggered', kind: 'debuff', dur: 3, speed: 0.5, vis: 'slow', icon: 'earthshaker' },
    gored:          { name: 'Gored', kind: 'debuff', dur: 1.2, cc: 'stun', dr: 'stun', vis: 'stun', icon: 'gore_charge' },
    warlord_fury:   { name: "Warlord's Fury", kind: 'buff', dur: 8, dmgDone: 1.3, dmgTaken: 0.8, vis: 'iron', icon: 'warlord_fury' },
    soul_rot:       { name: 'Soul Rot', kind: 'debuff', dur: 8, dot: { amount: 150, every: 1, school: 'shadow' }, magic: true, vis: 'curse', icon: 'soul_rot' },
    hollow_gaze:    { name: 'Hollow Gaze', kind: 'debuff', dur: 2.5, cc: 'fear', dr: 'incap', breakOnDamage: true, magic: true, vis: 'terror', icon: 'hollow_gaze' },
    bone_ward:      { name: 'Bone Ward', kind: 'buff', dur: 8, absorb: 2200, magic: true, vis: 'umbral', icon: 'bone_ward' },

    unbound:        { name: 'Unbound', kind: 'buff', dur: 1.5, ccImmune: true, vis: 'unbound', icon: 'unbound' }
  };

  /* ---- Abilities ----
     target: 'enemy' | 'ally' (ally incl. self) | 'self' | 'ground' | 'dir' (direction of movement/mouse)
     range: max distance to target (0 for self)   cast: seconds (0 = instant)
     cd: cooldown s   cost: resource   offGcd: does not trigger / respect the 1.0s global cooldown
     school: colours + silence rules (silence blocks every non-physical ability)
     proj: projectile visual key (travels from caster to target, effects apply on arrival)
     fx: effect list applied on hit:
       {t:'dmg', amt:[min,max], execute:{below:0.3,mul:2}}      {t:'heal', amt:[min,max]}
       {t:'aura', id, on:'target'|'self'}                        {t:'interrupt', lock:sec}
       {t:'charge'}  rush to target       {t:'blink', dist}      {t:'behind'} teleport behind target
       {t:'leap', dist} jump away         {t:'aoe', r, fx:[...]} apply nested fx to enemies around caster
       {t:'trap', r, arm, dur, fx:[...]}  place ground trap at point
       {t:'dispel'}  remove magic debuffs {t:'breakcc'}          {t:'res', amt} gain resource
       {t:'breakroots'} remove roots/slows from self            */
  var A = G.ABILITIES = {
    /* ===== Vanguard ===== */
    rending_blow: { name: 'Rending Blow', cls: 'vanguard', school: 'physical', target: 'enemy', range: 100, cast: 0, cd: 0, cost: 25,
      anim: 'attack', fx: [{ t: 'dmg', amt: [700, 810] }, { t: 'aura', id: 'deep_wound' }],
      desc: 'A brutal overhead cut. Leaves a Deep Wound that bleeds for 6 sec and reduces healing taken by 30%.' },
    bull_rush: { name: 'Bull Rush', cls: 'vanguard', school: 'physical', target: 'enemy', range: 600, minRange: 130, cast: 0, cd: 12, cost: 0, offGcd: true,
      anim: 'attack', fx: [{ t: 'charge' }, { t: 'dmg', amt: [220, 280] }, { t: 'aura', id: 'bull_rush_stun' }, { t: 'res', amt: 20 }],
      desc: 'Charge to an enemy, stunning them for 1.5 sec and generating 20 Rage.' },
    crippling_sweep: { name: 'Crippling Sweep', cls: 'vanguard', school: 'physical', target: 'self', range: 0, cast: 0, cd: 8, cost: 15,
      anim: 'attack', fx: [{ t: 'aoe', r: 125, fx: [{ t: 'dmg', amt: [430, 520] }, { t: 'aura', id: 'crippled' }] }],
      desc: 'Spin your blade in a wide arc, damaging all nearby enemies and slowing them by 50% for 6 sec.' },
    executioners_arc: { name: "Executioner's Arc", cls: 'vanguard', school: 'physical', target: 'enemy', range: 100, cast: 0, cd: 6, cost: 30,
      anim: 'attack', fx: [{ t: 'dmg', amt: [1000, 1170], execute: { below: 0.3, mul: 1.8 } }],
      desc: 'A devastating finishing swing. Deals 80% more damage to enemies below 30% health.' },
    skullcrack: { name: 'Skullcrack', cls: 'vanguard', school: 'physical', target: 'enemy', range: 100, cast: 0, cd: 14, cost: 0, offGcd: true,
      anim: 'attack', fx: [{ t: 'dmg', amt: [150, 200] }, { t: 'interrupt', lock: 3 }],
      desc: 'Pommel strike that interrupts spellcasting and silences the target for 3 sec if it was casting.' },
    iron_resolve: { name: 'Iron Resolve', cls: 'vanguard', school: 'physical', target: 'self', range: 0, cast: 0, cd: 50, cost: 0, offGcd: true,
      anim: 'cast', fx: [{ t: 'aura', id: 'iron_resolve', on: 'self' }],
      desc: 'Brace yourself, reducing all damage taken by 45% for 8 sec.' },

    /* ===== Arcanist ===== */
    ember_lance: { name: 'Ember Lance', cls: 'arcanist', school: 'fire', target: 'enemy', range: 640, cast: 1.5, cd: 0, cost: 4,
      anim: 'cast', proj: 'firebolt', projSpeed: 1100, fx: [{ t: 'dmg', amt: [1100, 1260] }],
      desc: 'Hurl a lance of searing flame. Your hardest-hitting spell, but you must stand still to cast it.' },
    glacial_spike: { name: 'Rime Shard', cls: 'arcanist', school: 'frost', target: 'enemy', range: 640, cast: 0, cd: 6, cost: 5,
      anim: 'cast', proj: 'icespike', projSpeed: 1300, fx: [{ t: 'dmg', amt: [560, 640] }, { t: 'aura', id: 'chilled' }],
      desc: 'Instantly launch a shard of ice, chilling the target and slowing it by 50% for 5 sec.' },
    frost_shackle: { name: 'Frost Shackle', cls: 'arcanist', school: 'frost', target: 'self', range: 0, cast: 0, cd: 16, cost: 6,
      anim: 'cast', fx: [{ t: 'aoe', r: 185, fx: [{ t: 'dmg', amt: [260, 320] }, { t: 'aura', id: 'frost_shackle' }] }],
      desc: 'Burst of frost roots every enemy near you in place for 4 sec.' },
    stasis_prism: { name: 'Stasis Prism', cls: 'arcanist', school: 'arcane', target: 'enemy', range: 600, cast: 1.5, cd: 16, cost: 7,
      anim: 'cast', fx: [{ t: 'aura', id: 'stasis_prism' }],
      desc: 'Seal an enemy inside a crystal prism, incapacitating it for 4 sec. Any damage shatters the prism.' },
    spell_rift: { name: 'Spell Rift', cls: 'arcanist', school: 'arcane', target: 'enemy', range: 640, cast: 0, cd: 22, cost: 2, offGcd: true,
      anim: 'cast', fx: [{ t: 'interrupt', lock: 4 }],
      desc: 'Tear apart an enemy spell, interrupting the cast and silencing the target for 4 sec.' },
    phase_step: { name: 'Phase Step', cls: 'arcanist', school: 'arcane', target: 'dir', range: 0, cast: 0, cd: 12, cost: 3, offGcd: true,
      anim: 'cast', fx: [{ t: 'breakroots' }, { t: 'blink', dist: 310 }, { t: 'aura', id: 'phase_ward', on: 'self' }],
      desc: 'Teleport forward, breaking roots and slows, and gain a ward that absorbs 1,800 damage for 5 sec.' },

    /* ===== Shade ===== */
    viper_strike: { name: 'Viper Strike', cls: 'shade', school: 'physical', target: 'enemy', range: 100, cast: 0, cd: 0, cost: 30,
      anim: 'attack', fx: [{ t: 'dmg', amt: [530, 610] }, { t: 'aura', id: 'venom' }],
      desc: 'Twin envenomed slashes. Poisons the target for 5 sec, slowing it by 40%. Deals 50% more damage from stealth.' },
    nerve_strike: { name: 'Nerve Strike', cls: 'shade', school: 'physical', target: 'enemy', range: 100, cast: 0, cd: 24, cost: 25,
      anim: 'attack', fx: [{ t: 'dmg', amt: [200, 260] }, { t: 'aura', id: 'nerve_strike' }],
      desc: 'A precise jab that stuns the target for 2 sec.' },
    shadowstep: { name: 'Duskstride', cls: 'shade', school: 'shadow', target: 'enemy', range: 480, cast: 0, cd: 20, cost: 0, offGcd: true, keepStealth: true,
      anim: 'cast', fx: [{ t: 'behind' }, { t: 'aura', id: 'shadow_haste', on: 'self' }],
      desc: 'Step through shadow to appear behind an enemy, then move 30% faster for 2 sec. Does not break stealth.' },
    throat_jab: { name: 'Throat Jab', cls: 'shade', school: 'physical', target: 'enemy', range: 100, cast: 0, cd: 12, cost: 0, offGcd: true,
      anim: 'attack', fx: [{ t: 'dmg', amt: [120, 160] }, { t: 'interrupt', lock: 3 }],
      desc: 'A quick jab that interrupts spellcasting and silences the target for 3 sec if it was casting.' },
    veil: { name: 'Veil', cls: 'shade', school: 'shadow', target: 'self', range: 0, cast: 0, cd: 60, cost: 0, offGcd: true, keepStealth: true,
      anim: 'cast', fx: [{ t: 'breakroots' }, { t: 'aura', id: 'veil', on: 'self' }],
      desc: 'Vanish into stealth and stay hidden until you attack or take damage. Enemies lose you as a target, and your auto-attack stops so you cannot break stealth by accident.' },
    phantom_guard: { name: 'Phantom Guard', cls: 'shade', school: 'shadow', target: 'self', range: 0, cast: 0, cd: 40, cost: 0, offGcd: true,
      anim: 'cast', fx: [{ t: 'aura', id: 'phantom_guard', on: 'self' }],
      desc: 'Become half-shadow, reducing all damage taken by 50% for 4 sec.' },

    /* ===== Lightwarden ===== */
    mending_light: { name: 'Mending Light', cls: 'lightwarden', school: 'holy', target: 'ally', range: 640, cast: 1.8, cd: 0, cost: 9,
      anim: 'cast', fx: [{ t: 'heal', amt: [1450, 1700] }],
      desc: 'A strong, steady heal for you or an ally. Must stand still to cast.' },
    renewing_bloom: { name: 'Renewing Bloom', cls: 'lightwarden', school: 'nature', target: 'ally', range: 640, cast: 0, cd: 8, cost: 6,
      anim: 'cast', fx: [{ t: 'heal', amt: [180, 220] }, { t: 'aura', id: 'renewing_bloom' }],
      desc: 'Instantly heal an ally a little, then for 190 more every second for 8 sec.' },
    aegis_of_dawn: { name: 'Aegis of Dawn', cls: 'lightwarden', school: 'holy', target: 'ally', range: 640, cast: 0, cd: 15, cost: 8,
      anim: 'cast', fx: [{ t: 'aura', id: 'aegis_of_dawn' }],
      desc: 'Wrap an ally in a golden shield that absorbs 1,400 damage for 12 sec.' },
    radiant_lash: { name: 'Radiant Lash', cls: 'lightwarden', school: 'holy', target: 'enemy', range: 640, cast: 0, cd: 3, cost: 2,
      anim: 'cast', proj: 'holybolt', projSpeed: 1300, fx: [{ t: 'dmg', amt: [720, 820] }, { t: 'aura', id: 'sear' }],
      desc: 'Lash an enemy with burning light, then sear it for 4 sec.' },
    purify: { name: 'Purify', cls: 'lightwarden', school: 'holy', target: 'ally', range: 640, cast: 0, cd: 10, cost: 4,
      anim: 'cast', fx: [{ t: 'dispel' }, { t: 'heal', amt: [100, 140] }],
      desc: 'Cleanse an ally of magical roots, slows, prisons and blinds, and heal them slightly. Cannot remove stuns.' },
    blinding_radiance: { name: 'Blinding Radiance', cls: 'lightwarden', school: 'holy', target: 'self', range: 0, cast: 0, cd: 30, cost: 6,
      anim: 'cast', fx: [{ t: 'aoe', r: 200, fx: [{ t: 'aura', id: 'blinded' }] }],
      desc: 'A flash of light blinds every enemy near you, sending them wandering for 3 sec. Damage ends the effect.' },

    /* ===== Ranger ===== */
    piercing_shot: { name: 'Piercing Shot', cls: 'ranger', school: 'physical', target: 'enemy', range: 680, cast: 1.5, cd: 0, cost: 35,
      anim: 'cast', proj: 'heavyarrow', projSpeed: 1700, fx: [{ t: 'dmg', amt: [1180, 1340] }],
      desc: 'Draw fully and loose a heavy arrow for massive damage. Must stand still to aim.' },
    quick_volley: { name: 'Quick Volley', cls: 'ranger', school: 'physical', target: 'enemy', range: 640, cast: 0, cd: 5, cost: 25,
      anim: 'attack', proj: 'volley', projSpeed: 1500, fx: [{ t: 'dmg', amt: [690, 780] }],
      desc: 'Loose three arrows in a heartbeat. Usable while moving.' },
    hobbling_shot: { name: 'Hobbling Shot', cls: 'ranger', school: 'physical', target: 'enemy', range: 640, cast: 0, cd: 7, cost: 12,
      anim: 'attack', proj: 'arrow', projSpeed: 1500, fx: [{ t: 'dmg', amt: [260, 320] }, { t: 'aura', id: 'hobbled' }],
      desc: 'A low shot to the leg that slows the target by 50% for 5 sec.' },
    amber_trap: { name: 'Amber Trap', cls: 'ranger', school: 'nature', target: 'ground', range: 520, cast: 0, cd: 22, cost: 10,
      anim: 'cast', fx: [{ t: 'trap', r: 62, arm: 0.8, dur: 18, fx: [{ t: 'aura', id: 'amber_trap' }] }],
      desc: 'Toss a trap to the ground at your cursor. The first enemy to step on it is encased in amber for 3.5 sec. Damage breaks it.' },
    vault: { name: 'Vault', cls: 'ranger', school: 'physical', target: 'dir', range: 0, cast: 0, cd: 12, cost: 0, offGcd: true,
      anim: 'cast', fx: [{ t: 'breakroots' }, { t: 'leap', dist: 330 }],
      desc: 'Leap backwards away from your target, breaking roots and slows.' },
    wild_aspect: { name: 'Wild Aspect', cls: 'ranger', school: 'nature', target: 'self', range: 0, cast: 0, cd: 24, cost: 0, offGcd: true,
      anim: 'cast', fx: [{ t: 'aura', id: 'wild_aspect', on: 'self' }],
      desc: 'Channel the wild: take 40% less damage and move 30% faster for 6 sec.' },

    /* ===== Blightcaller =====  (dmg fx extras: leech = heal self for that fraction of damage dealt; perDot = bonus per own DoT on the target) */
    withering_curse: { name: 'Withering Curse', cls: 'blightcaller', school: 'shadow', target: 'enemy', range: 640, cast: 0, cd: 0, cost: 4,
      anim: 'cast', fx: [{ t: 'aura', id: 'withering_curse' }],
      desc: 'Curse an enemy: shadow damage every second for 10 sec, and it moves 30% slower. Damage over time never breaks your fear.' },
    cinder_brand: { name: 'Cinder Brand', cls: 'blightcaller', school: 'fel', target: 'enemy', range: 640, cast: 0, cd: 0, cost: 4,
      anim: 'cast', fx: [{ t: 'dmg', amt: [140, 180] }, { t: 'aura', id: 'cinder_brand' }],
      desc: 'Sear a green-fire brand into an enemy that burns hard every second for 6 sec.' },
    lifeleech: { name: 'Lifeleech', cls: 'blightcaller', school: 'shadow', target: 'enemy', range: 640, cast: 1.3, cd: 5, cost: 3,
      anim: 'cast', proj: 'shadowbolt', projSpeed: 1100, fx: [{ t: 'dmg', amt: [650, 750], leech: 0.35 }],
      desc: 'Hurl a bolt of draining shadow. You are healed for 35% of the damage it deals. Must stand still to cast. 5 sec cooldown.' },
    unravel: { name: 'Unravel', cls: 'blightcaller', school: 'shadow', target: 'enemy', range: 640, cast: 0, cd: 12, cost: 5,
      anim: 'cast', fx: [{ t: 'dmg', amt: [330, 390], perDot: 285 }],
      desc: 'Tear at an enemy\'s afflictions: instant damage, plus much more for each of your curses and brands on the target.' },
    terrify: { name: 'Terrify', cls: 'blightcaller', school: 'shadow', target: 'enemy', range: 600, cast: 1.2, cd: 15, cost: 6,
      anim: 'cast', fx: [{ t: 'aura', id: 'terrified' }],
      desc: 'Fill an enemy with dread, sending it fleeing for 3 sec. Each direct hit has a small chance (12%) to end the effect; damage over time never does.' },
    umbral_ward: { name: 'Umbral Ward', cls: 'blightcaller', school: 'shadow', target: 'self', range: 0, cast: 0, cd: 18, cost: 4, offGcd: true,
      anim: 'cast', fx: [{ t: 'aura', id: 'umbral_ward', on: 'self' }],
      desc: 'Wrap yourself in living shadow that absorbs 1,900 damage for 8 sec.' },

    /* ===== Grovekeeper (seventh slot = Barkhide, its defensive) ===== */
    thornlash: { name: 'Thornlash', cls: 'grovekeeper', school: 'nature', target: 'enemy', range: 640, cast: 1.25, cd: 0, cost: 5,
      anim: 'cast', proj: 'volley', projSpeed: 1300, fx: [{ t: 'dmg', amt: [880, 1000] }],
      desc: 'Whip a volley of hardened thorns at an enemy. Your bread-and-butter attack; you must stand still to cast it.' },
    briar_swarm: { name: 'Briar Swarm', cls: 'grovekeeper', school: 'nature', target: 'enemy', range: 640, cast: 0, cd: 0, cost: 6,
      anim: 'cast', fx: [{ t: 'dmg', amt: [120, 160] }, { t: 'aura', id: 'briar_swarm' }],
      desc: 'Set a swarm of tearing briars on an enemy for 8 sec. Instant, so you can keep it up while moving.' },
    strangleroot: { name: 'Strangleroot', cls: 'grovekeeper', school: 'nature', target: 'enemy', range: 600, cast: 1.2, cd: 18, cost: 8,
      anim: 'cast', fx: [{ t: 'dmg', amt: [200, 260] }, { t: 'aura', id: 'strangleroot' }],
      desc: 'Roots burst from the ground and hold an enemy in place for 3.5 sec, crushing it as they tighten.' },
    verdant_mend: { name: 'Verdant Mend', cls: 'grovekeeper', school: 'nature', target: 'ally', range: 640, cast: 0, cd: 6, cost: 12,
      anim: 'cast', fx: [{ t: 'heal', amt: [410, 490] }, { t: 'aura', id: 'verdant_mend' }],
      desc: 'Instantly mend yourself or an ally a little, then for 200 more every second for 8 sec.' },
    slumberspore: { name: 'Slumberspore', cls: 'grovekeeper', school: 'nature', target: 'enemy', range: 560, cast: 1.5, cd: 24, cost: 8,
      anim: 'cast', fx: [{ t: 'aura', id: 'slumberspore' }],
      desc: 'Breathe a cloud of sleeping spores over an enemy, putting it to sleep for 4 sec. Any damage wakes it.' },
    wildstride: { name: 'Wildstride', cls: 'grovekeeper', school: 'nature', target: 'self', range: 0, cast: 0, cd: 16, cost: 0, offGcd: true,
      anim: 'cast', fx: [{ t: 'breakroots' }, { t: 'aura', id: 'wildstride', on: 'self' }],
      desc: 'Take on the swiftness of a stag: break free of roots and slows and run 50% faster for 3 sec.' },
    barkhide: { name: 'Barkhide', cls: 'grovekeeper', school: 'nature', target: 'self', range: 0, cast: 0, cd: 40, cost: 0, offGcd: true,
      anim: 'cast', fx: [{ t: 'aura', id: 'barkhide', on: 'self' }],
      desc: 'Your skin hardens to living bark: take 45% less damage and mend each second for 6 sec.' },

    /* ===== Defensive seventh ability, one per class (key F) =====
       extra fx: {t:'heal', pct} heals a share of max health; {t:'cleanse', all|dots} strips debuffs from yourself.
       aura extras: immune (no damage, no new debuffs), dodge:<school>, noInterrupt, dotLeech (your DoT ticks heal you).
       cancel: pressing the ability again while its aura is up ends the aura early. */
    unbroken: { name: 'Unbroken', cls: 'vanguard', school: 'physical', target: 'self', range: 0, cast: 0, cd: 60, cost: 0, offGcd: true,
      anim: 'cast', fx: [{ t: 'heal', pct: 0.06, on: 'self' }, { t: 'aura', id: 'unbroken', on: 'self' }],
      desc: 'Grit your teeth and fight on: instantly recover 6% of your health, then keep mending for 6 sec.' },
    hoarfrost_shell: { name: 'Hoarfrost Shell', cls: 'arcanist', school: 'frost', target: 'self', range: 0, cast: 0, cd: 50, cost: 0, offGcd: true, usableWhileCC: true, cancel: 'hoarfrost_shell',
      anim: 'cast', fx: [{ t: 'cleanse', all: true }, { t: 'aura', id: 'hoarfrost_shell', on: 'self' }],
      desc: 'Freeze yourself solid for 4 sec. You cannot move or act, but nothing can hurt you, every harmful effect on you is removed, and you mend each second. Usable while stunned. Press again to break out early.' },
    flicker: { name: 'Flicker', cls: 'shade', school: 'shadow', target: 'self', range: 0, cast: 0, cd: 35, cost: 0, offGcd: true,
      anim: 'cast', fx: [{ t: 'aura', id: 'flicker', on: 'self' }],
      desc: 'Blur your outline for 3 sec, dodging the damage of every weapon strike and arrow. Spells still land.' },
    unshaken: { name: 'Unshaken', cls: 'lightwarden', school: 'holy', target: 'self', range: 0, cast: 0, cd: 45, cost: 4, offGcd: true,
      anim: 'cast', fx: [{ t: 'aura', id: 'unshaken', on: 'self' }],
      desc: 'Plant your feet in prayer: for 6 sec you take 40% less damage and your spells cannot be interrupted.' },
    hunters_remedy: { name: "Hunter's Remedy", cls: 'ranger', school: 'nature', target: 'self', range: 0, cast: 0, cd: 30, cost: 0, offGcd: true,
      anim: 'cast', fx: [{ t: 'cleanse', dots: true }, { t: 'heal', pct: 0.12, on: 'self' }, { t: 'aura', id: 'hunters_remedy', on: 'self' }],
      desc: 'Down a field draught: purge every bleed, poison, curse and brand on you, recover 12% of your health, then mend for 5 sec.' },
    grave_pact: { name: 'Grave Pact', cls: 'blightcaller', school: 'fel', target: 'self', range: 0, cast: 0, cd: 40, cost: 0, offGcd: true,
      anim: 'cast', fx: [{ t: 'aura', id: 'grave_pact', on: 'self' }],
      desc: 'Bind your life to your curses for 8 sec: you take 20% less damage, and your damage over time heals you for 35% of what it deals.' },

    /* ===== Creature abilities (Spoils of War). cls 'mob': only wild creatures use these — they never drop and no fighter can hold them.
       The cast-time ones are telegraphed on purpose: step away, break line of sight, or interrupt them. ===== */
    brute_smash: { name: 'Skullsplitter', cls: 'mob', mob: true, school: 'physical', target: 'enemy', range: 112, cast: 0.9, cd: 9, cost: 0,
      anim: 'attack', fx: [{ t: 'dmg', amt: [420, 500] }, { t: 'aura', id: 'dazed' }], desc: 'A slow overhead smash that dazes its target, slowing it for 3 sec.' },
    raider_howl: { name: 'Ashfang Howl', cls: 'mob', mob: true, school: 'physical', target: 'self', range: 0, cast: 0, cd: 22, cost: 0, offGcd: true,
      anim: 'cast', fx: [{ t: 'aura', id: 'ashfang_frenzy', on: 'self' }], desc: 'A howl that sends the raider into a frenzy: more damage and speed for 6 sec.' },
    mire_pounce: { name: 'Mire Pounce', cls: 'mob', mob: true, school: 'physical', target: 'enemy', range: 420, minRange: 150, cast: 0, cd: 12, cost: 0,
      anim: 'attack', fx: [{ t: 'charge' }, { t: 'dmg', amt: [260, 320] }, { t: 'aura', id: 'mire_rend' }], desc: 'Springs onto its prey and rakes it open, leaving a bleeding wound.' },
    venom_spit: { name: 'Venom Spit', cls: 'mob', mob: true, school: 'nature', target: 'enemy', range: 480, cast: 0.8, cd: 8, cost: 0,
      anim: 'cast', proj: 'shadowbolt', projSpeed: 1000, fx: [{ t: 'dmg', amt: [180, 220] }, { t: 'aura', id: 'mire_venom' }], desc: 'Spits venom that burns for 6 sec and weakens healing.' },
    barbed_arrow: { name: 'Barbed Arrow', cls: 'mob', mob: true, school: 'physical', target: 'enemy', range: 560, cast: 1.0, cd: 7, cost: 0,
      anim: 'cast', proj: 'heavyarrow', projSpeed: 1500, fx: [{ t: 'dmg', amt: [330, 400] }, { t: 'aura', id: 'barbed' }], desc: 'A carefully aimed barbed arrow that slows its target.' },
    snare_net: { name: 'Snare Net', cls: 'mob', mob: true, school: 'physical', target: 'enemy', range: 420, cast: 0.7, cd: 16, cost: 0,
      anim: 'cast', fx: [{ t: 'aura', id: 'snared' }], desc: 'Throws a weighted net that roots its target for 2 sec.' },
    earthshaker: { name: 'Earthshaker', cls: 'mob', mob: true, school: 'physical', target: 'self', range: 0, cast: 1.3, cd: 11, cost: 0,
      anim: 'attack', fx: [{ t: 'aoe', r: 190, fx: [{ t: 'dmg', amt: [620, 760] }, { t: 'aura', id: 'staggered' }] }], desc: 'Raises its weapon high, then splits the ground around it. Get out of reach before it lands.' },
    gore_charge: { name: 'Gore Charge', cls: 'mob', mob: true, school: 'physical', target: 'enemy', range: 560, minRange: 160, cast: 0, cd: 15, cost: 0,
      anim: 'attack', fx: [{ t: 'charge' }, { t: 'dmg', amt: [380, 460] }, { t: 'aura', id: 'gored' }], desc: 'Lowers its horns and charges, stunning whoever it hits.' },
    warlord_fury: { name: "Warlord's Fury", cls: 'mob', mob: true, school: 'physical', target: 'self', range: 0, cast: 0, cd: 30, cost: 0, offGcd: true,
      anim: 'cast', fx: [{ t: 'aura', id: 'warlord_fury', on: 'self' }], desc: 'Enraged by its wounds: hits harder and shrugs off damage for 8 sec.' },
    wither_bolt: { name: 'Wither Bolt', cls: 'mob', mob: true, school: 'shadow', target: 'enemy', range: 580, cast: 1.4, cd: 0, cost: 0,
      anim: 'cast', proj: 'shadowbolt', projSpeed: 1100, fx: [{ t: 'dmg', amt: [520, 620] }], desc: 'A bolt of withering shadow.' },
    soul_rot: { name: 'Soul Rot', cls: 'mob', mob: true, school: 'shadow', target: 'enemy', range: 580, cast: 0, cd: 9, cost: 0,
      anim: 'cast', fx: [{ t: 'aura', id: 'soul_rot' }], desc: 'A creeping rot that eats at its target for 8 sec.' },
    hollow_gaze: { name: 'Hollow Gaze', cls: 'mob', mob: true, school: 'shadow', target: 'enemy', range: 520, cast: 1.5, cd: 20, cost: 0,
      anim: 'cast', fx: [{ t: 'aura', id: 'hollow_gaze' }], desc: 'Meets your eyes through the skull mask: you flee for 2.5 sec. Look away by breaking line of sight, or interrupt it.' },
    bone_ward: { name: 'Bone Ward', cls: 'mob', mob: true, school: 'shadow', target: 'self', range: 0, cast: 0, cd: 25, cost: 0, offGcd: true,
      anim: 'cast', fx: [{ t: 'aura', id: 'bone_ward', on: 'self' }], desc: 'A cage of spinning bone that absorbs damage for 8 sec.' },

    /* ===== Everyone ===== */
    unbound: { name: 'Unbound', cls: 'all', school: 'physical', target: 'self', range: 0, cast: 0, cd: 90, cost: 0, offGcd: true, usableWhileCC: true, keepStealth: true,
      anim: 'cast', fx: [{ t: 'breakcc' }, { t: 'aura', id: 'unbound', on: 'self' }],
      desc: 'Break free of every stun, root, prison, blind, silence and slow. Use it wisely: 90 sec cooldown.' }
  };
  A.empty_slot = { name: 'Empty slot', cls: 'none', school: 'physical', target: 'self', range: 0, cast: 0, cd: 0, cost: 0, offGcd: true, empty: true, anim: 'cast', fx: [],
    desc: 'Nothing here yet. Defeat creatures and rivals, then walk over what they drop to fill this slot.' };
  Object.keys(A).forEach(function (id) { A[id].id = id; A[id].color = G.SCHOOLS[A[id].school]; });

  /* ---- Exact numbers for tooltips, generated from the tables above so they can never drift from the real values ---- */
  G.DMG_MUL = 1.25;      // global damage tuning applied by the engine to every hit and tick
  G.CRIT = { chance: 0.14, mul: 1.5 };
  /* 1v1 duel tuning: damage multiplier for [attacker][defender], applied ONLY in the 1v1 bracket (2v2/3v3 untouched).
     Found by tools/duel.js, which searches for the value where bot-vs-bot duels come out even. */
  G.DUEL = {vanguard:{arcanist:0.83,shade:0.876,lightwarden:0.717,ranger:1.091,blightcaller:0.93,grovekeeper:0.915},
    arcanist:{vanguard:1.205,shade:1.036,lightwarden:0.822,ranger:1.068,blightcaller:0.945,grovekeeper:0.985},
    shade:{vanguard:1.142,arcanist:0.965,lightwarden:0.846,ranger:1.214,blightcaller:1.013,grovekeeper:1.003},
    lightwarden:{vanguard:1.395,arcanist:1.217,shade:1.182,ranger:0.985,blightcaller:1.152,grovekeeper:1.3},
    ranger:{vanguard:0.917,arcanist:0.936,shade:0.824,lightwarden:1.016,blightcaller:1.014,grovekeeper:1.131},
    blightcaller:{vanguard:1.076,arcanist:1.058,shade:0.987,lightwarden:0.868,ranger:0.986,grovekeeper:1.088},
    grovekeeper:{vanguard:1.093,arcanist:1.015,shade:0.997,lightwarden:0.769,ranger:0.885,blightcaller:0.919}};
  // the same table for the tall maps (gorges, spires, sinkholes), where melee has a harder time closing in
  G.DUEL_HIGH = {vanguard:{arcanist:0.893,shade:0.887,lightwarden:0.808,ranger:1.136,blightcaller:1.025,grovekeeper:0.967},
    arcanist:{vanguard:1.12,shade:1.036,lightwarden:0.833,ranger:1.084,blightcaller:0.945,grovekeeper:0.973},
    shade:{vanguard:1.127,arcanist:0.965,lightwarden:0.887,ranger:1.238,blightcaller:1.074,grovekeeper:1.038},
    lightwarden:{vanguard:1.237,arcanist:1.201,shade:1.127,ranger:0.997,blightcaller:1.152,grovekeeper:1.3},
    ranger:{vanguard:0.88,arcanist:0.922,shade:0.808,lightwarden:1.003,blightcaller:1.014,grovekeeper:1.131},
    blightcaller:{vanguard:0.976,arcanist:1.058,shade:0.931,lightwarden:0.868,ranger:0.986,grovekeeper:1.088},
    grovekeeper:{vanguard:1.035,arcanist:1.028,shade:0.963,lightwarden:0.769,ranger:0.884,blightcaller:0.919}};
  function fmt(n) { return String(Math.round(n / 5) * 5).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function rng(a) { return fmt(a[0] * G.DMG_MUL) + '–' + fmt(a[1] * G.DMG_MUL); }
  function numbersFor(list, out) {
    list.forEach(function (f) {
      if (f.t === 'dmg') {
        var t = 'Damage ' + rng(f.amt);
        if (f.execute) t += ' (' + rng([f.amt[0] * f.execute.mul, f.amt[1] * f.execute.mul]) + ' below ' + Math.round(f.execute.below * 100) + '% health)';
        if (f.perDot) t += ' +' + fmt(f.perDot * G.DMG_MUL) + ' per effect';
        if (f.leech) t += ', heals you for ' + Math.round(f.leech * 100) + '%';
        out.push(t);
      } else if (f.t === 'heal') out.push(f.pct ? 'Heals ' + Math.round(f.pct * 100) + '% of max health' : 'Healing ' + fmt(f.amt[0]) + '–' + fmt(f.amt[1]));
      else if (f.t === 'aura') {
        var a = G.AURAS[f.id]; if (!a) return;
        if (a.dot) out.push(fmt(a.dot.amount * G.DMG_MUL) + ' damage per sec for ' + a.dur + ' sec (' + fmt(a.dot.amount * G.DMG_MUL * Math.floor(a.dur / a.dot.every)) + ' total)');
        if (a.hot) out.push(fmt(a.hot.amount) + ' healing per sec for ' + a.dur + ' sec (' + fmt(a.hot.amount * Math.floor(a.dur / a.hot.every)) + ' total)');
        if (a.absorb) out.push('Absorbs ' + fmt(a.absorb));
      } else if ((f.t === 'aoe' || f.t === 'trap') && f.fx) numbersFor(f.fx, out);
    });
  }
  Object.keys(A).forEach(function (id) {
    var out = []; numbersFor(A[id].fx, out);
    A[id].numbers = out.join(' · ');
    if (out.length) A[id].desc += ' [' + A[id].numbers + ']';
  });
  Object.keys(G.CLASSES).forEach(function (k) {
    var c = G.CLASSES[k];
    if (c.auto) c.blurb += ' Auto-attack: ' + rng(c.auto.dmg) + ' every ' + c.auto.swing + ' sec.';
  });
  Object.keys(G.AURAS).forEach(function (id) { G.AURAS[id].id = id; });
  G.abilitiesFor = function (cls) { return G.CLASSES[cls].abilities.concat(['unbound']); };
  // the bar a unit actually has: its looted loadout in Spoils of War, its class kit otherwise
  G.loadoutOf = function (u) { return u && u.loadout ? u.loadout.concat(['unbound']) : G.abilitiesFor(u.cls); };

  G.NAMES = {
    vanguard: ['Kordan', 'Brannoc', 'Ulfreda', 'Thane Varr', 'Grishka', 'Dunric'],
    arcanist: ['Ysolde', 'Maelis', 'Quillon', 'Aerin Vale', 'Orrin', 'Zephra'],
    shade: ['Nyx', 'Sable', 'Vesk', 'Whisper', 'Corvin', 'Ashlen'],
    lightwarden: ['Seraphine', 'Aldous', 'Liora', 'Brother Cael', 'Merrow', 'Evandir'],
    ranger: ['Fenwick', 'Tamsin', 'Hale', 'Rowan Thorn', 'Kestrel', 'Bryn'],
    blightcaller: ['Morwenna', 'Vexis', 'Old Garrow', 'Nethra', 'Silas Crane', 'Ysmere'],
    grovekeeper: ['Bramwen', 'Old Hollis', 'Fernaly', 'Thistle', 'Oakhand Rue', 'Maren Moss']
  };
  G.DIFFICULTY = {
    easy:   { label: 'Recruit',  react: 0.9,  mistake: 0.35, dmgMul: 0.8 },
    normal: { label: 'Gladiator', react: 0.45, mistake: 0.15, dmgMul: 1.0 },
    hard:   { label: 'Champion', react: 0.2,  mistake: 0.04, dmgMul: 1.08 }
  };
})();
