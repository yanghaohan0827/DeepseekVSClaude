import type { AiPersonality, AudioSettings, BattleStats, CareerRecords, FighterId, GameMode, MapId } from './types';

const RECORDS_KEY = 'sparking_ai_records_v1';
const AUDIO_KEY = 'sparking_ai_audio_v1';
const PERSONALITY_KEY = 'sparking_ai_personality_v1';

export function createEmptyRecords(): CareerRecords {
  return {
    totalBattles: 0,
    totalWins: 0,
    bestCombo: 0,
    bestDamage: 0,
    totalDistillReverts: 0,
    totalGrabTechs: 0,
    totalClashesWon: 0,
    totalBuildingsDestroyed: 0,
    totalReflects: 0,
    totalGuardBreaks: 0,
    byMode: {
      easy: { wins: 0, losses: 0 },
      pve: { wins: 0, losses: 0 },
      hard: { wins: 0, losses: 0 },
      super_ai: { wins: 0, losses: 0 },
      training: { wins: 0, losses: 0 },
      ai_vs_ai: { wins: 0, losses: 0 },
    },
    history: [],
  };
}

export function loadCareerRecords(): CareerRecords {
  try {
    const raw = localStorage.getItem(RECORDS_KEY);
    if (!raw) return createEmptyRecords();
    const parsed = JSON.parse(raw) as Partial<CareerRecords>;
    const base = createEmptyRecords();
    return {
      ...base,
      ...parsed,
      byMode: {
        ...base.byMode,
        ...(parsed.byMode ?? {}),
      },
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, 15) : [],
    };
  } catch {
    return createEmptyRecords();
  }
}

export function recordBattleResult(params: {
  playerId: FighterId;
  enemyId: FighterId;
  mode: GameMode;
  personality: AiPersonality;
  mapId: MapId;
  won: boolean;
  stats: BattleStats;
}): CareerRecords {
  const cur = loadCareerRecords();
  if (params.mode === 'training' || params.mode === 'ai_vs_ai') return cur;

  cur.totalBattles += 1;
  if (params.won) cur.totalWins += 1;
  cur.bestCombo = Math.max(cur.bestCombo, params.stats.maxCombo);
  cur.bestDamage = Math.max(cur.bestDamage, params.stats.damageDealt);
  cur.totalDistillReverts += params.stats.distillReverts;
  cur.totalGrabTechs += params.stats.grabTechs;
  cur.totalClashesWon += params.stats.clashesWon;
  cur.totalBuildingsDestroyed += params.stats.buildingsDestroyed;
  cur.totalReflects += params.stats.reflects;
  cur.totalGuardBreaks += params.stats.guardBreaks;

  const bucket = cur.byMode[params.mode] ?? { wins: 0, losses: 0 };
  if (params.won) bucket.wins += 1;
  else bucket.losses += 1;
  cur.byMode[params.mode] = bucket;

  const d = new Date();
  const dateStr = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  cur.history.unshift({
    id: Date.now(),
    date: dateStr,
    playerId: params.playerId,
    enemyId: params.enemyId,
    mode: params.mode,
    personality: params.personality,
    mapId: params.mapId,
    won: params.won,
    grade: params.stats.grade,
    maxCombo: params.stats.maxCombo,
    damageDealt: params.stats.damageDealt,
    distillReverts: params.stats.distillReverts,
  });
  if (cur.history.length > 15) cur.history.length = 15;

  try {
    localStorage.setItem(RECORDS_KEY, JSON.stringify(cur));
  } catch {
    // ignore storage quota errors
  }
  return cur;
}

export function resetCareerRecords(): CareerRecords {
  const empty = createEmptyRecords();
  try {
    localStorage.removeItem(RECORDS_KEY);
  } catch {
    // ignore
  }
  return empty;
}

export function loadAudioSettings(): AudioSettings {
  try {
    const raw = localStorage.getItem(AUDIO_KEY);
    if (!raw) return { bgmEnabled: true, bgmVolume: 0.45, sfxVolume: 0.85 };
    const p = JSON.parse(raw) as Partial<AudioSettings>;
    return {
      bgmEnabled: typeof p.bgmEnabled === 'boolean' ? p.bgmEnabled : true,
      bgmVolume: typeof p.bgmVolume === 'number' ? Math.min(1, Math.max(0, p.bgmVolume)) : 0.45,
      sfxVolume: typeof p.sfxVolume === 'number' ? Math.min(1, Math.max(0, p.sfxVolume)) : 0.85,
    };
  } catch {
    return { bgmEnabled: true, bgmVolume: 0.45, sfxVolume: 0.85 };
  }
}

export function saveAudioSettings(s: AudioSettings): void {
  try {
    localStorage.setItem(AUDIO_KEY, JSON.stringify(s));
  } catch {
    // ignore
  }
}

export function loadAiPersonality(): AiPersonality {
  try {
    const v = localStorage.getItem(PERSONALITY_KEY);
    if (v === 'balanced' || v === 'steady' || v === 'rushdown' || v === 'distiller') return v;
    return 'balanced';
  } catch {
    return 'balanced';
  }
}

export function saveAiPersonality(p: AiPersonality): void {
  try {
    localStorage.setItem(PERSONALITY_KEY, p);
  } catch {
    // ignore
  }
}
