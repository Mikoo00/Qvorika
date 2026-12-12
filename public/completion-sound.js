// A quiet three-note chime with a short attack and a soft decay.
const notes = [
  { frequency: 523.25, delay: 0, duration: 0.21, volume: 0.08 },
  { frequency: 659.25, delay: 0.12, duration: 0.23, volume: 0.065 },
  { frequency: 783.99, delay: 0.24, duration: 0.31, volume: 0.055 }
];

export function completionSound(AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext) {
  let context;
  return {
    supported: typeof AudioContext === 'function',
    async prepare() {
      if (!AudioContext) return false;
      try {
        context ??= new AudioContext();
        if (context.state !== 'running') await context.resume();
        return context.state === 'running';
      } catch {
        return false;
      }
    },
    play() {
      if (context?.state !== 'running') return;
      try {
        const start = context.currentTime + 0.01;
        for (const { frequency, delay, duration, volume } of notes) {
          const at = start + delay;
          const tone = context.createOscillator();
          const envelope = context.createGain();
          tone.type = 'sine';
          tone.frequency.value = frequency;
          envelope.gain.setValueAtTime(0.001, at);
          envelope.gain.exponentialRampToValueAtTime(volume, at + 0.024);
          envelope.gain.exponentialRampToValueAtTime(0.001, at + duration);
          tone.connect(envelope);
          envelope.connect(context.destination);
          tone.onended = () => { tone.disconnect(); envelope.disconnect(); };
          tone.start(at);
          tone.stop(at + duration);
        }
      } catch {
        // Audio can become unavailable if the system output changes mid-test.
      }
    }
  };
}
