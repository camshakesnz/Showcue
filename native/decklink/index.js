'use strict';
// Loads the compiled addon; throws if it wasn't built (ShowCue treats that as "no DeckLink support").
module.exports = require('./build/Release/showcue_decklink.node');
