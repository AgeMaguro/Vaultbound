// The real app with a pretend Claude and a pretend folder dialog. Used only by app_check.js.
const { dialog, safeStorage } = require('electron'), { ClaudeClient } = require('../claude'), fx = require('../../tests/fixtures.js');
if (process.platform === 'linux') safeStorage.setUsePlainTextEncryption(true);
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [process.env.VB_PICK] });
global.sent = [];
ClaudeClient.prototype.send = async (id, key, body, send) => {
  const b = JSON.parse(body), p = b.output_config.format.schema.properties, s = JSON.stringify(p.question ? fx.question : p.title ? fx.forge : fx.turn);
  global.sent.push({ key, last: JSON.stringify(b.messages.at(-1)) });
  for (let i = 0; i < s.length; i += 90) { send('delta', s.slice(i, i + 90)); await new Promise(r => setTimeout(r, 3)); }
  send('done', { stop: 'end_turn', usage: { input_tokens: 900, output_tokens: 700 } });
};
require('../main.js');
