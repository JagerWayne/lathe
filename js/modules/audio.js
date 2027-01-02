// Procedural lathe audio (Web Audio API). No assets, no dependencies, no DOM UI.
// All tuning comes from config/audio.json (passed in already parsed).

export function createLatheAudio(config) {
  let ctx = null;
  let nodes = null;
  let muted = false;
  let lastClank = -Infinity;
  let last = null;

  const num = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);
  const glide = (param, value, tau = 0.05) => param.setTargetAtTime(value, ctx.currentTime, tau);

  function gain(value, dest) {
    const g = ctx.createGain();
    g.gain.value = value;
    if (dest) g.connect(dest);
    return g;
  }
  function osc(type, freq, dest) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.connect(dest);
    o.start();
    return o;
  }
  function filter(type, freq, q, dest) {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    f.connect(dest);
    return f;
  }
  function noiseSource(buffer, dest) {
    const s = ctx.createBufferSource();
    s.buffer = buffer;
    s.loop = true;
    s.connect(dest);
    s.start();
    return s;
  }
  // Paul Kellet's pink-noise filter.
  function pinkBuffer(seconds) {
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < d.length; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.0990460;
      b1 = 0.96300 * b1 + w * 0.2965164;
      b2 = 0.57000 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.18;
    }
    return buf;
  }

  function build() {
    const limiter = ctx.createDynamicsCompressor();
    limiter.connect(ctx.destination);
    const master = gain(muted ? 0 : config.masterVolume, limiter);
    const noise = pinkBuffer(config.noiseSeconds);

    // Motor hum + belt rumble
    const motorGain = gain(0, master);
    const motorLp = filter('lowpass', config.motor.filterHz, 0.8, motorGain);
    const motor = config.motor.partials.map((p) => ({
      o: osc(p.wave, config.motor.baseHz * p.ratio, gain(p.level, motorLp)),
      mult: p.ratio
    }));
    const beltGain = gain(0, master);
    const beltBp = filter('bandpass', config.belt.filterHz, config.belt.q, beltGain);
    noiseSource(noise, beltBp);

    // Cutting: noise -> bandpass -> grain tremolo -> interrupted-cut chopper -> level
    const cutGain = gain(0, master);
    const chop = gain(1, cutGain);
    const grain = gain(1, chop);
    const cutBp = filter('bandpass', 1000, 1, grain);
    noiseSource(noise, cutBp);
    const grainDepth = gain(0);
    grainDepth.connect(grain.gain);
    const grainLfo = osc('sawtooth', 30, grainDepth);
    const chopDepth = gain(0);
    chopDepth.connect(chop.gain);
    const chopLfo = osc('square', 20, chopDepth);
    const ringGain = gain(0, chop);
    const ringOsc = osc('sine', 1000, ringGain);

    // Chatter squeal: two close high partials with vibrato
    const c = config.chatter;
    const squealGain = gain(0, master);
    const squealBp = filter('bandpass', c.baseHz, c.q, squealGain);
    const squealA = osc('sawtooth', c.baseHz, squealBp);
    const squealB = osc('sawtooth', c.baseHz * c.detune, squealBp);
    const vibDepth = gain(c.vibratoDepthHz);
    vibDepth.connect(squealA.frequency);
    vibDepth.connect(squealB.frequency);
    osc('sine', c.vibratoHz, vibDepth);

    // Sandpaper: a soft hiss that swells once or so a second
    const sandGain = gain(0, master);
    const sandSwish = gain(1, sandGain);
    const sandBp = filter('bandpass', config.sanding.baseHz, config.sanding.q, sandSwish);
    noiseSource(noise, sandBp);
    const swishDepth = gain(config.sanding.swishDepth);
    swishDepth.connect(sandSwish.gain);
    osc('sine', config.sanding.swishHz, swishDepth);

    // Live cutter motor: a higher whine of its own
    const liveGain = gain(0, master);
    const liveOsc = osc('triangle', 200, liveGain);
    const liveOsc2 = osc('sawtooth', 401, gain(0.25, liveGain));

    nodes = {
      liveGain, liveOsc, liveOsc2, sandGain, sandBp,
      master, noise, motor, motorGain, motorLp, beltGain, beltBp, cutGain, cutBp,
      chop, chopDepth, chopLfo, grainDepth, grainLfo, ringGain, ringOsc,
      squealGain, squealBp, squealA, squealB
    };
  }

  function apply(p) {
    const n = nodes;
    const { motor, belt, cutting: cut, chatter } = config;
    const rpm = num(Math.abs(p.rpm), 0, 6000);
    const load = num(p.loadPct, 0, 150) / 100;
    const doc = num(p.doc_mm, 0, 10);
    const mat = Object.hasOwn(config.materials, p.materialClass)
      ? config.materials[p.materialClass] : config.materials[config.defaultMaterial];
    const spin = Math.min(1, rpm / motor.fullVolumeRpm);   // fades to silence at standstill
    const fast = Math.min(1, rpm / motor.topRpm);

    const f0 = (motor.baseHz + rpm * motor.hzPerRpm) * (1 - motor.loadSag * Math.min(1, load));
    for (const m of n.motor) glide(m.o.frequency, f0 * m.mult, 0.08);
    glide(n.motorLp.frequency, motor.filterHz + rpm * motor.filterHzPerRpm + load * motor.filterHzPerLoad);
    glide(n.motorGain.gain, spin * (motor.level + motor.levelPerSpeed * fast + motor.levelPerLoad * load), 0.08);
    glide(n.beltBp.frequency, belt.filterHz + rpm * belt.filterHzPerRpm);
    glide(n.beltGain.gain, spin * (belt.level + belt.levelPerSpeed * fast), 0.08);

    // Finer grit, higher and quieter
    const sanding = p.sandGrit >= 0 && rpm > cut.minRpm;
    const { baseHz, pitchStep, level, levelStep } = config.sanding;
    if (sanding) glide(n.sandBp.frequency, baseHz * pitchStep ** p.sandGrit);
    glide(n.sandGain.gain, sanding ? level * levelStep ** p.sandGrit * (0.5 + 0.5 * fast) : 0, 0.04);

    const liveRpm = num(p.liveRpm, 0, 6000);
    const lf = (80 + liveRpm * 0.12) * (1 - 0.1 * Math.min(1, load));
    glide(n.liveOsc.frequency, lf);
    glide(n.liveOsc2.frequency, lf * 2.01);
    glide(n.liveGain.gain, liveRpm > 0 ? (config.liveMotorLevel ?? 0.07) : 0, 0.08);
    // a running cutter cuts while the spindle stands still
    const tool = Math.max(rpm, liveRpm);

    const cutting = tool > cut.minRpm && doc > 0.001;
    const amount = cut.baseAmount + Math.sqrt(doc / cut.fullDocMm) + load * cut.amountPerLoad;
    glide(n.cutGain.gain, cutting ? mat.level * Math.min(1, amount) : 0, cutting ? 0.015 : 0.04);
    glide(n.cutBp.frequency, mat.freq * (0.75 + 0.5 * fast) * (1 - 0.15 * Math.min(1, doc / 3)));
    glide(n.cutBp.Q, mat.q);
    glide(n.grainLfo.frequency, mat.grainHz * (0.5 + fast));
    glide(n.grainDepth.gain, mat.roughness);
    glide(n.ringGain.gain, cutting ? mat.ring : 0);
    glide(n.ringOsc.frequency, mat.freq * cut.ringPitchRatio);

    // Square stock turning to round: several hits per revolution.
    const chopping = !!p.interrupted && cutting;
    glide(n.chopLfo.frequency, Math.max(2, (rpm / 60) * cut.hitsPerRev), 0.02);
    glide(n.chop.gain, chopping ? 1 - cut.interruptedDepth * 0.8 : 1, 0.02);
    glide(n.chopDepth.gain, chopping ? cut.interruptedDepth : 0, 0.02);

    const sf = chatter.baseHz + rpm * chatter.hzPerRpm + mat.squealOffsetHz;
    glide(n.squealA.frequency, sf);
    glide(n.squealB.frequency, sf * chatter.detune);
    glide(n.squealBp.frequency, sf);
    glide(n.squealGain.gain, p.chatter && rpm > cut.minRpm ? chatter.level : 0, 0.06);
  }

  return {
    /** Call from a user gesture; creates the AudioContext on first use. */
    resume() {
      try {
        if (!ctx) {
          const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
          if (!AC) return Promise.resolve(false);
          ctx = new AC();
          build();
          if (last) apply(last);
        }
        if (ctx.state === 'suspended') {
          return ctx.resume().then(() => true, () => false);
        }
        return Promise.resolve(true);
      } catch (err) {
        console.warn('Lathe audio unavailable:', err);
        ctx = null;
        nodes = null;
        return Promise.resolve(false);
      }
    },
    setMuted(b) {
      muted = !!b;
      if (nodes) glide(nodes.master.gain, muted ? 0 : config.masterVolume, 0.02);
    },
    update(params) {
      if (!params) return;
      last = { ...params };
      if (nodes) apply(last);
    },
    /** Collision impact. Repeat calls within the cooldown are ignored. */
    clank() {
      if (!nodes || muted || ctx.state !== 'running') return;
      const t = ctx.currentTime;
      if (t - lastClank < config.clank.cooldownSec) return;
      lastClank = t;

      const hit = (source, level, decay, dest) => {
        const g = gain(0, nodes.master);
        g.gain.setValueAtTime(level, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + decay);
        source.connect(dest ? dest(g) : g);
        source.onended = () => g.disconnect();
        source.start(t);
        source.stop(t + decay);
      };
      // Inharmonic partials of a struck steel part
      for (const p of config.clank.partials) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = p.hz;
        hit(o, p.level, p.decaySec);
      }
      const { level, decaySec, highpassHz } = config.clank.noise;
      const burst = ctx.createBufferSource();
      burst.buffer = nodes.noise;
      hit(burst, level, decaySec, (g) => filter('highpass', highpassHz, 0.7, g));
    }
  };
}
