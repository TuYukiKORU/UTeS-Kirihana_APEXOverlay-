function createBgmPlayer() {
  const audio = new Audio();
  audio.loop = true;
  let current = null;

  function select(track) {
    if (track === current) return false;
    current = track;
    audio.pause();
    if (track) audio.src = '/bgm/' + encodeURIComponent(track);
    else {
      audio.removeAttribute('src');
      audio.load();
    }
    return true;
  }

  return {
    select,
    play: () => current && audio.paused ? audio.play() : Promise.resolve(),
    stop: () => select(null),
  };
}
