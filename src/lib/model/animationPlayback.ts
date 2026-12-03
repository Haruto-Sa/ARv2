import * as THREE from 'three';

export function createAnimationPlayback(root: THREE.Object3D, clips: THREE.AnimationClip[], loop: boolean, speed: number) {
  const mixer = new THREE.AnimationMixer(root);
  const duration = Math.max(0, ...clips.map(clip => clip.duration));
  const actions = clips.map(clip => {
    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.play();
    action.paused = true;
    return action;
  });
  let time = 0;
  let playing = false;
  function sample() {
    for (const action of actions) action.time = Math.min(time, action.getClip().duration);
    mixer.update(0);
  }
  sample();
  return {
    get duration() { return duration; },
    get available() { return duration > 0; },
    get playing() { return playing; },
    get progress() { return duration > 0 ? time / duration : 0; },
    toggle() {
      if (!duration) return;
      if (!playing && time >= duration) time = 0;
      playing = !playing;
      sample();
    },
    seek(progress: number) {
      playing = false;
      time = THREE.MathUtils.clamp(progress, 0, 1) * duration;
      sample();
    },
    update(delta: number) {
      if (!playing) return;
      time += delta * speed;
      if (time >= duration) {
        if (loop) time %= duration;
        else { time = duration; playing = false; }
      }
      sample();
    },
    dispose() { mixer.stopAllAction(); mixer.uncacheRoot(root); },
  };
}
