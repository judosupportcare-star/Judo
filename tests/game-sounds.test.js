import assert from "node:assert/strict";
import { test } from "node:test";
import { createGameSoundEffects } from "../src/components/game-sounds.js";

test("game sound cues use the supplied JUDO audio and restart on replay", () => {
  const players = [];
  class FakeAudio {
    constructor(source) {
      this.source = source;
      this.currentTime = 3;
      this.playCount = 0;
      players.push(this);
    }

    play() {
      this.playCount += 1;
    }
  }

  const sounds = createGameSoundEffects({ AudioConstructor: FakeAudio });
  const cues = [
    ["repeatedTruthOrDare", "Two%20dares:truth%20in%20one%20row.mp3"],
    ["selectableButton", "for%20all%20select%20able%20button.mp3"],
    ["cardRotate", "Card%20rotate.mp3"],
    ["cardFlip", "Card%20flip.mp3"],
    ["penaltyComplete", "Penalty%20complete.mp3"],
    ["confirmComplete", "Confrim%20complete.mp3"],
    ["gameOver", "Game%20over.mp3"],
  ];

  for (const [cue, fileName] of cues) {
    assert.equal(sounds.play(cue), true);
    const player = players.at(-1);
    assert.ok(player.source.endsWith(fileName));
    assert.equal(player.currentTime, 0);
    assert.equal(player.playCount, 1);
    assert.equal(sounds.play(cue), true);
    assert.equal(players.at(-1), player);
    assert.equal(player.playCount, 2);
  }
});
