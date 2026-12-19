const cueSources = Object.freeze({
  repeatedTruthOrDare: new URL("../../Two dares:truth in one row.mp3", import.meta.url).href,
  selectableButton: new URL("../../for all select able button.mp3", import.meta.url).href,
  cardRotate: new URL("../../Card rotate.mp3", import.meta.url).href,
  cardFlip: new URL("../../Card flip.mp3", import.meta.url).href,
  penaltyComplete: new URL("../../Penalty complete.mp3", import.meta.url).href,
  confirmComplete: new URL("../../Confrim complete.mp3", import.meta.url).href,
  gameOver: new URL("../../Game over.mp3", import.meta.url).href,
});

export function createGameSoundEffects({
  AudioConstructor = globalThis.Audio,
  onError = (error) => globalThis.console?.warn("JUDO game sound could not be played.", error),
} = {}) {
  const players = new Map();

  return {
    play(cue) {
      if (!Object.hasOwn(cueSources, cue)) {
        throw new RangeError(`Unknown JUDO game sound: ${cue}`);
      }
      const source = cueSources[cue];
      if (typeof AudioConstructor !== "function") {
        return false;
      }

      let player = players.get(cue);
      if (!player) {
        player = new AudioConstructor(source);
        player.preload = "auto";
        players.set(cue, player);
      }

      player.currentTime = 0;
      try {
        const playback = player.play();
        if (playback && typeof playback.catch === "function") {
          void playback.catch(onError);
        }
      } catch (error) {
        onError(error);
        return false;
      }
      return true;
    },
  };
}
