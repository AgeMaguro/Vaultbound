/* Made-up replies in the shape Claude is asked for. Used only by the tests. */
exports.question = { question: 'Where on the tide-roads does your story begin?', options: ['A toll chapel that floods twice a day', 'The last dry inn before the causeway', 'A salvage raft moored to a steeple', 'A lighthouse whose lamp points inland'] };
exports.forge = {
  title: 'The Ninth Bell', premise: 'Twice a day the sea takes back the kingdom of Harrowmere, and twice a day the bells call it off again. Last night the ninth bell of Saltway Chapel rang on its own.', tone: 'Salt-stained and watchful, with warmth in small rooms.',
  world_rules: ['The tide obeys the bells of Saltway Chapel.', 'Magic is owed, never owned: every working leaves a debt.', 'The drowned remember their names until someone else uses them.'],
  hero: { name: 'Wren Tallow', look: 'Wiry, wind-burned, with a bell-rope scar across one palm.', background: 'Raised by the Ropewardens and dismissed for ringing a warning nobody wanted to hear.', stats: { str: 10, dex: 15, con: 13, int: 12, wis: 14, cha: 8 }, talents: ['Climbing', 'Tide lore', 'Lockwork'], items: ['Coil of tarred rope', 'Brass tide-watch', 'Heel of rye bread'], gold: 7 },
  notes: [
    { type: 'character', name: 'Bram Oake', summary: 'Toll keeper at Saltway Chapel. He taught Wren to climb and has not met her eye since the dismissal.', status: 'wary friend' },
    { type: 'character', name: 'Provost Hale', summary: 'Leader of the Ropewardens, polite in a way that ends conversations.', status: '' },
    { type: 'place', name: 'Saltway Chapel', summary: 'A toll chapel on the causeway that floods to its windowsills twice a day.', status: '' },
    { type: 'place', name: 'Harrowmere', summary: 'The drowned capital, walkable only at low tide.', status: '' },
    { type: 'faction', name: 'The Ropewardens', summary: 'The order that rings the bells and decides who may cross.', status: '' },
    { type: 'quest', name: 'Who rang the ninth bell?', summary: 'The ninth bell has no rope, and it rang anyway.', status: 'active' }],
  secrets: 'Provost Hale cut the ninth rope years ago to hide a debt to the drowned.', chapter_title: 'Low Water', place: 'Saltway Chapel', time_of_day: 'dusk', recap: 'Wren returned to Saltway Chapel the evening after the ninth bell rang.',
  story: 'The tide is four fingers below the sill when you reach Saltway Chapel, which means you have until the lamp is lit and not a breath longer.\n\nBram Oake stands in the doorway with his toll box under one arm. He looks at your boots, then at the scar on your palm, and finally at a point just past your ear.\n\n\u201cYou heard it too, then,\u201d he says. Behind him, eight ropes hang straight as plumb lines. Above the ninth hook, where there has been no rope for eleven years, something is dripping.',
  choices: [{ text: 'Climb to the ninth bell before the light goes', stat: 'dex', dc: 15, talent: 'Climbing' }, { text: 'Ask Bram what he saw last night', stat: 'none', dc: 0, talent: '' }, { text: 'Study the drip and where it leads', stat: 'wis', dc: 12, talent: 'Tide lore' }]
};
exports.turn = {
  story: 'Bram sets the toll box down as if it might wake. \u201cIt rang once,\u201d he says. \u201cThen Sister Ilse walked out onto the causeway in her nightclothes, and she had this in her hand.\u201d\n\nHe opens his fist. The key is brass, green at the teeth, and so cold it burns the scar on your palm when you take it. Out past the steps, the water has stopped falling.',
  roll: { needed: false, stat: 'str', dc: 0, talent: '', reason: '' },
  choices: [{ text: 'Follow Ilse\u2019s path along the causeway', stat: 'con', dc: 12, talent: '' }, { text: 'Try the key in the vestry door', stat: 'none', dc: 0, talent: '' }, { text: 'Press Bram on what he is leaving out', stat: 'cha', dc: 15, talent: '' }],
  place: 'Saltway Chapel', time_of_day: 'night',
  hero: { hp_change: -3, gold_change: -2, items_gained: ['Tide key'], items_lost: ['heel of rye bread'], conditions_gained: ['Numb hand'], conditions_lost: [], level_up: false },
  notes: [{ type: 'character', name: 'Bram Oake', summary: '', event: 'Gave Wren the key that Sister Ilse was carrying.', status: 'ally' }, { type: 'character', name: 'Sister Ilse', summary: 'A chapel sister who walked onto the causeway after the ninth bell rang.', event: '', status: 'missing' }],
  recap: 'Bram Oake gave Wren a freezing brass key taken from Sister Ilse, and the tide stopped falling.', secrets: '', new_chapter: '', story_over: false
};
