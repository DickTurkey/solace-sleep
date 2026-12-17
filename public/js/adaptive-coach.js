/**
 * adaptive-coach.js - Smart Self-Learning Sleep Optimizer (Zero Heart-Rate Storage).
 *
 * Learns across nights strictly from non-medical sleep-outcome metrics:
 *  - timeToFallAsleepMin (how quickly you drifted off)
 *  - deepSleepMin (restorative early-night deep-sleep duration)
 *  - safetyPauses (how many times tossing/stirring paused deep-sleep pulses)
 *  - coldRescues & overheatBlocks (how your bedroom temperature behaved overnight)
 *  - optional 1-tap morning check-in ('groggy' | 'good' | 'great')
 *
 * Automatically fine-tunes bedtime soundscape, bedtime volume, exhale wave pacing,
 * deep-sleep pink noise volume and slow-wave Hz (0.85 - 1.00 Hz), evening wind-down
 * duration, morning sunrise duration, and fireplace pre-heat lead time.
 * Every automatic adjustment stores a 1-tap Undo snapshot.
 */

const TUNABLE_KEYS = [
  'onsetSoundMode',
  'onsetVolumePct',
  'onsetBreathInSec',
  'onsetBreathOutSec',
  'burstVolumePct',
  'fixedRateHz',
  'sunsetDurationMin',
  'sunriseDurationMin',
  'sunriseEndWarmthK',
  'heatLeadTimeMin',
];

const CANDIDATE_SOUNDS = [
  'biometric_rem_hum',
  'studio_hypnotic_master',
  'cello_harmonic_drone',
  'stereo_sleep_tones',
  'steady_rain',
  'pink_masking',
  'brown_masking',
];

const CANDIDATE_HZ = [0.80, 0.85, 0.93];

const SOUND_LABELS = {
  biometric_rem_hum: 'All-Night Biometric Velvet Horizon (REM-Safe)',
  studio_hypnotic_master: '60-to-50 BPM Floating Warm Chords (Weightless Style)',
  studio_file_master: 'Studio Recorded Calm Master (.m4a)',
  cello_harmonic_drone: 'Deep Cello & Monochord Drone (55 Hz / 73 Hz)',
  stereo_sleep_tones: 'Theta-to-Delta Monaural Drift + Soft Rain',
  steady_rain: 'Transient-Free Soft Night Rain',
  pink_masking: 'Filtered Warm Pink Blanket (<780 Hz)',
  brown_masking: 'Deep Brown Sub-Warmth (-6 dB/Oct)',
};

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function captureSnapshot(settings) {
  const snap = {};
  for (const k of TUNABLE_KEYS) {
    if (settings[k] !== undefined) snap[k] = settings[k];
  }
  return snap;
}

function ensureLearner(settings) {
  const raw = settings.adaptiveLearner || {};
  const learner = {
    nightsAnalyzed: Number(raw.nightsAnalyzed) || 0,
    soundScores: { ...(raw.soundScores || {}) },
    hzScores: { ...(raw.hzScores || {}) },
    historyNotes: Array.isArray(raw.historyNotes) ? [...raw.historyNotes] : [],
    lastUndoSnapshot: raw.lastUndoSnapshot ? { ...raw.lastUndoSnapshot } : null,
  };
  settings.adaptiveLearner = learner;
  return learner;
}

function pushNote(learner, text) {
  const dateLabel = new Date().toLocaleDateString([], { month: 'short', day: 'numeric' });
  learner.historyNotes.unshift({
    ts: new Date().toISOString(),
    dateLabel,
    text,
  });
  if (learner.historyNotes.length > 12) {
    learner.historyNotes.length = 12;
  }
}

export const AdaptiveSleepCoach = {
  /**
   * Analyzes a completed real night (skips fast previews) and gently adapts settings.
   * Mutates `settings` in place and returns `{ changed, notes }` or `null` if skipped.
   */
  analyzeAndAdapt(summary, settings) {
    if (!summary || summary.simulated) return null;
    if ((summary.totalDurationMin || 0) < 45) return null;

    const learner = ensureLearner(settings);
    const prevSnapshot = captureSnapshot(settings);
    learner.nightsAnalyzed += 1;

    const fallMin = typeof summary.timeToFallAsleepMin === 'number' ? summary.timeToFallAsleepMin : 20;
    const deepMin = typeof summary.deepSleepMin === 'number' ? summary.deepSleepMin : 0;
    const pauses = typeof summary.safetyPauses === 'number' ? summary.safetyPauses : 0;
    const coldRescues = typeof summary.coldRescues === 'number' ? summary.coldRescues : 0;
    const overheatBlocks = typeof summary.overheatBlocks === 'number' ? summary.overheatBlocks : 0;

    // 1. Score the bedtime soundscape used tonight (higher = faster, calmer sleep onset)
    const usedSound = summary.onsetSoundMode || settings.onsetSoundMode || 'studio_hypnotic_master';
    if (usedSound && usedSound !== 'off') {
      const onsetReward = clamp(100 - Math.max(0, fallMin - 10) * 2.4, 25, 100);
      const prevScore = learner.soundScores[usedSound];
      learner.soundScores[usedSound] =
        typeof prevScore === 'number' ? Math.round(prevScore * 0.65 + onsetReward * 0.35) : Math.round(onsetReward);
    }

    // 2. Score the deep-sleep slow-wave Hz used tonight (higher = more deep sleep with fewer stirs)
    const usedHz = Number(summary.fixedRateHz || settings.fixedRateHz || 0.93).toFixed(2);
    const hzReward = clamp(deepMin * 1.1 - pauses * 6, 15, 120);
    const prevHzScore = learner.hzScores[usedHz];
    learner.hzScores[usedHz] =
      typeof prevHzScore === 'number' ? Math.round(prevHzScore * 0.65 + hzReward * 0.35) : Math.round(hzReward);

    if (settings.autoAdaptEnabled === false) {
      pushNote(
        learner,
        `Logged Night #${learner.nightsAnalyzed} (${deepMin}m deep sleep, fell asleep in ${fallMin}m). Auto-adjust is paused.`
      );
      return { changed: false, notes: [learner.historyNotes[0].text] };
    }

    const changes = [];

    // 3. Adapt Falling-Asleep Sound, Volume, Exhale Wave & Pre-10:30 PM Light Wind-Down
    if (fallMin > 26) {
      const nextVol = clamp((settings.onsetVolumePct || 24) - 2, 12, 48);
      if (nextVol !== settings.onsetVolumePct) {
        settings.onsetVolumePct = nextVol;
        changes.push(`softened bedtime sound to ${nextVol}%`);
      }
      const nextOut = clamp(Number(((settings.onsetBreathOutSec || 6.0) + 0.5).toFixed(1)), 4.5, 8.0);
      if (nextOut !== settings.onsetBreathOutSec) {
        settings.onsetBreathOutSec = nextOut;
        changes.push(`lengthened calming exhale wave to ${nextOut.toFixed(1)}s`);
      }
      const nextSunset = clamp((settings.sunsetDurationMin || 150) + 10, 15, 180);
      if (nextSunset !== settings.sunsetDurationMin) {
        settings.sunsetDurationMin = nextSunset;
        changes.push(`extended pre-bedtime light dim-down to ${nextSunset} min`);
      }

      // If current soundscape has scored below 62 after trying it, rotate to best or untried calming master
      const curScore = learner.soundScores[usedSound] ?? 70;
      if (curScore < 62 && usedSound !== 'custom_track') {
        let bestSound = null;
        let bestVal = -1;
        for (const cand of CANDIDATE_SOUNDS) {
          if (cand === usedSound) continue;
          const val = learner.soundScores[cand] ?? 78; // Slight exploration bonus for untried studio soundscapes
          if (val > bestVal) {
            bestVal = val;
            bestSound = cand;
          }
        }
        if (bestSound && bestSound !== settings.onsetSoundMode) {
          settings.onsetSoundMode = bestSound;
          changes.push(`switched bedtime audio to ${SOUND_LABELS[bestSound] || bestSound}`);
        }
      }
    } else if (fallMin <= 16) {
      // Great sleep onset: boost confidence in current bedtime sound
      if (usedSound && learner.soundScores[usedSound]) {
        learner.soundScores[usedSound] = clamp(learner.soundScores[usedSound] + 5, 25, 100);
      }
    }

    // 4. Adapt Deep-Sleep Pink-Noise Volume & Slow-Wave Hz (0.85 / 0.93 / 1.00 Hz)
    if (pauses >= 3) {
      const quieterBurst = clamp((settings.burstVolumePct || 18) - 2, 10, 32);
      if (quieterBurst !== settings.burstVolumePct) {
        settings.burstVolumePct = quieterBurst;
        changes.push(`lowered deep-sleep pink pulses to ${quieterBurst}% for unbroken stillness`);
      }
    } else if (pauses === 0 && deepMin < 55 && (settings.burstVolumePct || 18) < 22) {
      const nudgedBurst = clamp((settings.burstVolumePct || 18) + 1, 10, 24);
      if (nudgedBurst !== settings.burstVolumePct) {
        settings.burstVolumePct = nudgedBurst;
        changes.push(`nudged deep-sleep pink pulses to ${nudgedBurst}%`);
      }
    }

    // Gentle slow-wave frequency optimization across first nights or when deep sleep dips
    if (settings.burstMode === 'fixed') {
      const untriedHz = CANDIDATE_HZ.find((hz) => learner.hzScores[hz.toFixed(2)] === undefined);
      if (untriedHz !== undefined && learner.nightsAnalyzed >= 2 && deepMin < 70) {
        settings.fixedRateHz = untriedHz;
        changes.push(`testing ${untriedHz.toFixed(2)} Hz slow-wave pulse spacing tonight`);
      } else if (learner.nightsAnalyzed >= 3) {
        let bestHz = Number(settings.fixedRateHz || 0.93);
        let bestHzVal = learner.hzScores[bestHz.toFixed(2)] ?? 0;
        for (const hz of CANDIDATE_HZ) {
          const score = learner.hzScores[hz.toFixed(2)];
          if (typeof score === 'number' && score > bestHzVal + 6) {
            bestHzVal = score;
            bestHz = hz;
          }
        }
        if (Math.abs(bestHz - Number(settings.fixedRateHz || 0.93)) >= 0.02) {
          settings.fixedRateHz = bestHz;
          changes.push(`locked slow-wave rhythm to your top-performing ${bestHz.toFixed(2)} Hz`);
        }
      }
    }

    // 5. Adapt Morning Pre-Wake Room Heating Lead Time based on Cold Rescues vs Warm Blocks
    if (coldRescues >= 2) {
      const warmerLead = clamp((settings.heatLeadTimeMin || 20) + 5, 5, 60);
      if (warmerLead !== settings.heatLeadTimeMin) {
        settings.heatLeadTimeMin = warmerLead;
        changes.push(`started morning fireplace heat ${warmerLead} min early after chilly late-night stirs`);
      }
    } else if (overheatBlocks >= 1) {
      const coolerLead = clamp((settings.heatLeadTimeMin || 20) - 5, 5, 60);
      if (coolerLead !== settings.heatLeadTimeMin) {
        settings.heatLeadTimeMin = coolerLead;
        changes.push(`trimmed morning pre-heat lead time to ${coolerLead} min so you stay crisp and cool`);
      }
    }

    if (changes.length > 0) {
      learner.lastUndoSnapshot = prevSnapshot;
      const summaryNote = `Night #${learner.nightsAnalyzed}: ${changes.join(', ')}.`;
      pushNote(learner, summaryNote);
      return { changed: true, notes: [summaryNote] };
    }

    const steadyNote = `Night #${learner.nightsAnalyzed}: strong rhythm (${deepMin}m deep sleep, fell asleep in ${fallMin}m). Keeping your current settings locked in.`;
    pushNote(learner, steadyNote);
    return { changed: false, notes: [steadyNote] };
  },

  /**
   * 1-Tap Morning Check-In ('groggy' | 'good' | 'great') to fine-tune sunrise & lock in winners.
   */
  applyMorningFeeling(feeling, settings) {
    const learner = ensureLearner(settings);
    const prevSnapshot = captureSnapshot(settings);
    const curSound = settings.onsetSoundMode || 'studio_hypnotic_master';
    const curHz = Number(settings.fixedRateHz || 0.93).toFixed(2);

    if (feeling === 'groggy') {
      const changes = [];
      const nextSunrise = clamp((settings.sunriseDurationMin || 15) + 5, 15, 60);
      if (nextSunrise !== settings.sunriseDurationMin) {
        settings.sunriseDurationMin = nextSunrise;
        changes.push(`lengthened ultra-slow dawn sunrise to ${nextSunrise} min`);
      }
      if ((settings.sunriseEndWarmthK || 5000) < 5000) {
        settings.sunriseEndWarmthK = 5000;
        changes.push('set wake-time sunlight to crisp 5000K');
      }
      if ((settings.sunriseMaxPct || 100) < 100) {
        settings.sunriseMaxPct = 100;
        changes.push('raised wake-time peak sunrise to 100% natural morning sunlight');
      }
      if (changes.length === 0) {
        const nextHeat = clamp((settings.heatLeadTimeMin || 20) + 5, 5, 60);
        if (nextHeat !== settings.heatLeadTimeMin) {
          settings.heatLeadTimeMin = nextHeat;
          changes.push(`moved fireplace warm-up to ${nextHeat} min before wake`);
        }
      }
      if (changes.length > 0) {
        learner.lastUndoSnapshot = prevSnapshot;
        const msg = `Morning check-in (Groggy): ${changes.join(' and ')} to clear morning sleepiness.`;
        pushNote(learner, msg);
        return { changed: true, message: msg };
      }
      const msg = 'Morning check-in (Groggy): sunrise is already at maximum 60-min 100% full-daylight ramp.';
      pushNote(learner, msg);
      return { changed: false, message: msg };
    }

    if (feeling === 'great') {
      learner.soundScores[curSound] = clamp((learner.soundScores[curSound] ?? 82) + 10, 25, 100);
      learner.hzScores[curHz] = clamp((learner.hzScores[curHz] ?? 85) + 12, 15, 120);
      const msg = `Morning check-in (Amazing): marked ${SOUND_LABELS[curSound] || curSound} and ${curHz} Hz slow-wave pulses as top-performing favorites.`;
      pushNote(learner, msg);
      return { changed: true, message: msg };
    }

    // 'good'
    learner.soundScores[curSound] = clamp((learner.soundScores[curSound] ?? 76) + 4, 25, 100);
    learner.hzScores[curHz] = clamp((learner.hzScores[curHz] ?? 78) + 4, 15, 120);
    const msg = 'Morning check-in (Good): keeping your current sound, light, and warmth balance steady.';
    pushNote(learner, msg);
    return { changed: true, message: msg };
  },

  /**
   * Restores the previous settings snapshot in 1 tap.
   */
  undoLast(settings) {
    const learner = ensureLearner(settings);
    if (!learner.lastUndoSnapshot) {
      return { restored: false, message: 'No automatic adjustment to undo yet.' };
    }
    for (const [k, v] of Object.entries(learner.lastUndoSnapshot)) {
      settings[k] = v;
    }
    learner.lastUndoSnapshot = null;
    const msg = 'Restored your previous sound, light, and heating settings.';
    pushNote(learner, msg);
    return { restored: true, message: msg };
  },
};
