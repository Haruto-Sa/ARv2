import { expect, it } from 'vitest';
import * as THREE from 'three';
import { createAnimationPlayback } from './animationPlayback';

function fixture(loop = false) {
  const root = new THREE.Group();
  const first = new THREE.Object3D(); first.name = 'first';
  const second = new THREE.Object3D(); second.name = 'second';
  root.add(first, second);
  const clips = [
    new THREE.AnimationClip('long', 2, [new THREE.NumberKeyframeTrack('first.position[y]', [0, 2], [0, 10])]),
    new THREE.AnimationClip('short', 1, [new THREE.NumberKeyframeTrack('second.position[y]', [0, 1], [0, 4])]),
  ];
  return { first, second, playback: createAnimationPlayback(root, clips, loop, 1) };
}

it('seeking samples all clips, holds shorter clips and pauses playback', () => {
  const { first, second, playback } = fixture();
  playback.toggle(); playback.seek(.75); playback.update(1);
  expect(first.position.y).toBeCloseTo(7.5);
  expect(second.position.y).toBeCloseTo(4);
  expect(playback.playing).toBe(false);
  playback.seek(0); expect(first.position.y).toBe(0); expect(second.position.y).toBe(0);
  playback.dispose();
});

it('non-looping playback stops at the final pose and can replay', () => {
  const { first, playback } = fixture();
  playback.toggle(); playback.update(3);
  expect(first.position.y).toBe(10); expect(playback.playing).toBe(false);
  playback.toggle(); playback.update(.5);
  expect(first.position.y).toBeCloseTo(2.5); expect(playback.playing).toBe(true);
  playback.dispose();
});

it('looping playback wraps the complete sequence and pause holds its pose', () => {
  const { first, playback } = fixture(true);
  playback.toggle(); playback.update(2.5);
  expect(first.position.y).toBeCloseTo(2.5);
  playback.toggle(); playback.update(1);
  expect(first.position.y).toBeCloseTo(2.5);
  playback.dispose();
});

it('models without an animation do not play', () => {
  const playback = createAnimationPlayback(new THREE.Group(), [], false, 1);
  playback.toggle(); playback.seek(1); playback.update(1);
  expect(playback.available).toBe(false); expect(playback.playing).toBe(false);
  expect(playback.progress).toBe(0);
  playback.dispose();
});
