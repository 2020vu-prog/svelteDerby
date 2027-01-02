function buildPaSsml(body) {
    return `<speak><prosody volume="+12dB">${body}</prosody></speak>`;
}

module.exports = { buildPaSsml };
